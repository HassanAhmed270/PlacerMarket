const crypto = require('crypto');
const sharp = require('sharp');
const { createClient } = require('redis');
const originalProofTestEnvironment = {
  NODE_ENV: process.env.NODE_ENV,
  MEDIA_STORAGE_ADAPTER: process.env.MEDIA_STORAGE_ADAPTER,
  ALLOW_FAKE_ADAPTERS: process.env.ALLOW_FAKE_ADAPTERS,
  PAYOUT_ENCRYPTION_KEYS_JSON: process.env.PAYOUT_ENCRYPTION_KEYS_JSON,
  PAYOUT_ENCRYPTION_ACTIVE_KEY_ID: process.env.PAYOUT_ENCRYPTION_ACTIVE_KEY_ID,
  STAFF_TOTP_ENCRYPTION_SECRET: process.env.STAFF_TOTP_ENCRYPTION_SECRET,
};
process.env.NODE_ENV = 'test';
process.env.MEDIA_STORAGE_ADAPTER = 'fake';
process.env.ALLOW_FAKE_ADAPTERS = 'true';
process.env.PAYOUT_ENCRYPTION_KEYS_JSON = JSON.stringify({
  integration: Buffer.alloc(32, 37).toString('base64'),
});
process.env.PAYOUT_ENCRYPTION_ACTIVE_KEY_ID = 'integration';
process.env.STAFF_TOTP_ENCRYPTION_SECRET = 'integration-payout-reveal-totp-encryption-key';
const {
  adminDeliveredRequest,
  authHeader,
  cleanupHarness,
  cleanupScenario,
  createHarness,
  createScenario,
  db,
  getBusinessDate,
  getApp,
  request,
  restoreHandoverTestEnvironment,
} = require('./delivery-handover.helpers');
const nextTestPhone = require('../helpers/testPhone');
const { signAccessToken } = require('../../src/lib/jwt');
const { getSharedRedisClient, setSharedRedisClient } = require('../../src/lib/redis');
const { decryptEmailPayload } = require('../../src/lib/emailQueuePayload');
const queue = require('../../src/lib/queue');
const events = require('../../src/lib/events');
const eventBus = require('../../src/lib/eventBus');
const notifications = require('../../src/modules/notifications.service');
const settlement = require('../../src/modules/settlement.service');
const media = require('../../src/modules/media.service');
const { encryptPayoutDetails } = require('../../src/lib/payoutEncryption');
const {
  decryptStaffTotpSecret,
  encryptStaffTotpSecret,
  generateTotpCode,
  generateTotpSecret,
} = require('../../src/lib/totp');

const JWT_SECRET = 'delivery-handover-integration-secret';

let harness;
let scenario;
let businessDate;
const dateBoundaryScenarios = [];
const proofKeys = new Set();
let createdAdminTotpCredential = false;
let redisClient;

const TEST_TIME_ZONES = Object.freeze([
  'America/Los_Angeles',
  'UTC',
  'Asia/Karachi',
]);

function adminAuthHeader(adminId, sessionId) {
  return `Bearer ${signAccessToken(adminId, { secret: JWT_SECRET, sessionId })}`;
}

async function createAdminSession(adminId) {
  const sessionId = crypto.randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (id, family_id, user_id, refresh_token_hash, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '1 hour', now() + interval '1 day')`,
    [sessionId, crypto.randomUUID(), adminId, crypto.createHash('sha256').update(crypto.randomUUID()).digest('hex')]
  );
  return sessionId;
}

async function withDatabaseTimeZone(timeZone, callback) {
  const originalWithTransaction = db.withTransaction;
  db.withTransaction = (transactionCallback) => originalWithTransaction(async (client) => {
    const { rows } = await client.query('SHOW TIME ZONE');
    const previousTimeZone = Object.values(rows[0])[0];
    await client.query(`SET TIME ZONE '${timeZone}'`);
    try {
      const { rows: timeZoneRows } = await client.query('SHOW TIME ZONE');
      expect(Object.values(timeZoneRows[0])[0]).toBe(timeZone);
      return await transactionCallback(client);
    } finally {
      const safePreviousTimeZone = String(previousTimeZone).replace(/'/g, "''");
      await client.query(`SET TIME ZONE '${safePreviousTimeZone}'`);
      const { rows: restoredRows } = await client.query('SHOW TIME ZONE');
      expect(Object.values(restoredRows[0])[0]).toBe(previousTimeZone);
    }
  });
  try {
    return await callback();
  } finally {
    db.withTransaction = originalWithTransaction;
  }
}

function offsetDate(date, offsetDays) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + offsetDays);
  return result.toISOString().slice(0, 10);
}

async function insertStepUpGrant(userId, sessionId, action = 'payout.record') {
  const grant = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO step_up_grants (token_hash, user_id, session_id, action, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '5 minutes')`,
    [crypto.createHash('sha256').update(grant).digest('hex'), userId, sessionId, action]
  );
  return grant;
}

async function deliverScenario(target) {
  await db.query(
    `UPDATE orders
     SET status = 'handed_to_delivery', handed_over_at = now() - INTERVAL '5 minutes'
     WHERE id = $1`,
    [target.orderId]
  );
  await adminDeliveredRequest(harness, target, { note: 'Delivered for payout integration test' }).expect(200);
}

async function elapsePayoutWindows(target) {
  await db.query(
    `UPDATE payout_holds
     SET hold_started_at = now() - INTERVAL '10 days'
     WHERE order_id = $1`,
    [target.orderId]
  );
  await db.query(
    `UPDATE orders SET delivered_at = now() - INTERVAL '10 days' WHERE id = $1`,
    [target.orderId]
  );
}

function releasePayout(orderId, adminId, body = { note: 'Manual release' }) {
  return request(getApp())
    .post(`/api/admin/orders/${orderId}/payout/release`)
    .set('Authorization', authHeader(adminId))
    .send(body);
}

async function setTestPayoutDetails(sellerId, { needsUpdate = false, details = true } = {}) {
  const envelope = details
    ? encryptPayoutDetails({
        accountTitle: 'Test Seller',
        bankName: 'Test Bank',
        iban: 'PK38TEST0000000000000001',
      }, sellerId)
    : null;
  await db.query(
    `UPDATE seller_profiles
        SET payout_method = 'bank',
            payout_last4 = '0001',
            payout_details_encrypted = $2::jsonb,
            payout_needs_update = $3,
            payout_bank_account = NULL,
            payout_wallet_number = NULL
      WHERE user_id = $1`,
    [sellerId, envelope ? JSON.stringify(envelope) : null, needsUpdate]
  );
}

async function createApprovedTestSeller() {
  const { rows } = await db.query(
    `INSERT INTO users (full_name, phone, password_hash, city_id, role)
     VALUES ($1, $2, 'fixture-hash', $3, 'seller')
     RETURNING id`,
    [`Test Seller ${crypto.randomUUID()}`, nextTestPhone(), harness.fixture.cityId]
  );
  const sellerId = rows[0].id;
  harness.extraUserIds.push(sellerId);
  await db.query(
    `INSERT INTO seller_profiles (user_id, is_approved, approved_at, id_verified)
     VALUES ($1, true, now(), true)`,
    [sellerId]
  );
  return sellerId;
}

async function createPaidPayout(target, transferReference = 'TEST-ORDER3-0001') {
  const released = await releasePayout(target.orderId, harness.adminId, {
    note: 'Test payout proof flow',
  }).expect(200);
  const sessionId = await createAdminSession(harness.adminId);
  const grant = await insertStepUpGrant(harness.adminId, sessionId, 'payout.record');
  await request(getApp())
    .post(`/api/admin/seller-payouts/${released.body.payout.id}/paid`)
    .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
    .send({
      method: 'bank',
      transferReference,
      paidOn: businessDate,
      stepUpGrant: grant,
    })
    .expect(200);
  return released.body.payout.id;
}

async function validProofImageWithExif() {
  return sharp({
    create: {
      width: 48,
      height: 48,
      channels: 3,
      background: { r: 20, g: 100, b: 80 },
    },
  }).jpeg().withMetadata({
    exif: { IFD0: { Artist: 'Test Seller' } },
  }).toBuffer();
}

beforeAll(async () => {
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!redisUrl) throw new Error('TEST_REDIS_URL is required for seller payout limiter integration tests.');
  const parsedRedisUrl = new URL(redisUrl);
  if (!['redis:', 'rediss:'].includes(parsedRedisUrl.protocol) || !parsedRedisUrl.hostname) {
    throw new Error('TEST_REDIS_URL must be a valid Redis URL.');
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(parsedRedisUrl.hostname) &&
      process.env.TEST_REDIS_ALLOW_REMOTE !== '1') {
    throw new Error('TEST_REDIS_URL must target localhost unless TEST_REDIS_ALLOW_REMOTE=1 is explicit.');
  }
  redisClient = createClient({ url: redisUrl });
  await redisClient.connect();
  setSharedRedisClient(redisClient);

  harness = await createHarness();
  businessDate = await getBusinessDate();
});

beforeEach(async () => {
  scenario = await createScenario(harness);
  await deliverScenario(scenario);
  await elapsePayoutWindows(scenario);
});

afterEach(async () => {
  await global.drainIntegrationListeners(5000);
  if (createdAdminTotpCredential) {
    await db.query('DELETE FROM staff_totp_credentials WHERE user_id = $1', [harness.adminId]);
    createdAdminTotpCredential = false;
  }
  const targets = [...dateBoundaryScenarios, ...(scenario ? [scenario] : [])];
  for (const target of targets) {
    const { rows } = await db.query(
      'SELECT proof_key FROM seller_payouts WHERE order_id = $1 AND proof_key IS NOT NULL',
      [target.orderId]
    );
    for (const row of rows) proofKeys.add(row.proof_key);
  }
  for (const key of proofKeys) await media.deletePayoutProof(key);
  proofKeys.clear();
  for (const target of dateBoundaryScenarios.splice(0)) {
    await cleanupScenario(harness, target);
  }
  if (scenario) {
    await cleanupScenario(harness, scenario);
  }
});

afterAll(async () => {
  try {
    await cleanupHarness(harness);
  } finally {
    if (redisClient?.isOpen) await redisClient.quit();
    restoreHandoverTestEnvironment();
    for (const [key, value] of Object.entries(originalProofTestEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

describe('seller payouts lifecycle integration', () => {
  test.each(TEST_TIME_ZONES)(
    'FR-48: paid-date bounds use the Asia/Karachi calendar in %s database sessions',
    async (timeZone) => {
      const targets = [scenario];
      for (let index = 1; index < 3; index += 1) {
        const target = await createScenario(harness);
        dateBoundaryScenarios.push(target);
        await deliverScenario(target);
        await elapsePayoutWindows(target);
        targets.push(target);
      }

      const sessionId = await createAdminSession(harness.adminId);
      for (const [index, paidOn] of [
        offsetDate(businessDate, -1),
        businessDate,
        offsetDate(businessDate, -90),
      ].entries()) {
        const target = targets[index];
        const payoutResponse = await releasePayout(target.orderId, harness.adminId, {
          note: `Karachi date-boundary payout ${timeZone} ${index}`,
        }).expect(200);
        const grant = await insertStepUpGrant(harness.adminId, sessionId, 'payout.record');
        const paidRequest = (date, transferReference) => request(getApp())
          .post(`/api/admin/seller-payouts/${payoutResponse.body.payout.id}/paid`)
          .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
          .send({ method: 'bank', transferReference, paidOn: date, stepUpGrant: grant });

        if (index === 0) {
          for (const rejectedDate of [
            offsetDate(businessDate, 1),
            offsetDate(businessDate, -91),
          ]) {
            const response = await withDatabaseTimeZone(timeZone, () =>
              paidRequest(rejectedDate, `REJECT-${timeZone}-${rejectedDate}`)
            );
            expect(response.status).toBe(400);
          }
        }

        const response = await withDatabaseTimeZone(timeZone, () =>
          paidRequest(paidOn, `ACCEPT-${timeZone}-${index}`)
        );
        expect(response.status).toBe(200);
        expect(response.body.paidOn).toBe(paidOn);
      }
    }
  );

  test('FR-48, FR-65: release creates one initiated payout for the settlement net and writes no ledger entry', async () => {
    const res = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for payout test',
    }).expect(200);

    expect(res.body.status).toBe('completed');
    expect(res.body.payout).toMatchObject({
      id: expect.any(String),
      status: 'initiated',
      attempt: 1,
      amount: expect.any(String),
      sellerNetAmount: expect.any(String),
      commissionAmount: expect.any(String),
      currency: 'PKR',
    });
    expect(Number(res.body.payout.amount)).toBeGreaterThan(0);

    const { rows: ledgerRows } = await db.query(
      'SELECT id, entry_type FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerRows).toHaveLength(0);

    const { rows: payoutRows } = await db.query(
      'SELECT id, order_id, seller_id, attempt, status, amount::text, currency, initiated_by FROM seller_payouts WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(payoutRows).toHaveLength(1);
    expect(payoutRows[0]).toEqual({
      id: res.body.payout.id,
      order_id: scenario.orderId,
      seller_id: scenario.sellerId,
      attempt: 1,
      status: 'initiated',
      amount: res.body.payout.amount,
      currency: 'PKR',
      initiated_by: harness.adminId,
    });
  });

  test('FR-48: a net of zero creates no payout', async () => {
    const { rows: paymentRows } = await db.query(
      'SELECT id, currency FROM payments WHERE order_id = $1',
      [scenario.orderId]
    );
    const payment = paymentRows[0];
    const { rows: resRows } = await db.query(
      'SELECT item_price_snapshot FROM reservations WHERE id = $1',
      [scenario.reservationId]
    );
    const itemPrice = resRows[0].item_price_snapshot;

    await db.query(
      `INSERT INTO refunds (payment_id, order_id, trigger, amount, currency, status, idempotency_key)
       VALUES ($1, $2, 'system_cancel', $3::numeric, $4, 'succeeded', $5)`,
      [payment.id, scenario.orderId, itemPrice, payment.currency, `refund:${scenario.orderId}:zero-net-test`]
    );

    const res = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release zero net payout',
    }).expect(200);

    expect(res.body.payout.id).toBeUndefined();
    expect(res.body.payout.sellerNetAmount).toBe('0.00');

    const { rows: payoutRows } = await db.query(
      'SELECT * FROM seller_payouts WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(payoutRows).toHaveLength(0);

    const { rows: ledgerRows } = await db.query(
      'SELECT * FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerRows).toHaveLength(0);
  });

  test('FR-48, FR-49: marking paid records method, reference and date, writes exactly one negative seller_payout_manual entry and one audit event', async () => {
    const releaseRes = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for mark paid test',
    }).expect(200);
    const payoutId = releaseRes.body.payout.id;

    const sessionId = await createAdminSession(harness.adminId);
    const grant = await insertStepUpGrant(harness.adminId, sessionId, 'payout.record');

    const paidOnDate = businessDate;
    const paidRes = await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .send({
        method: 'bank',
        transferReference: 'TRF-BANK-12345',
        paidOn: paidOnDate,
        note: 'Settled via Meezan Bank transfer',
        stepUpGrant: grant,
      })
      .expect(200);

    expect(paidRes.body).toMatchObject({
      id: payoutId,
      orderId: scenario.orderId,
      sellerId: scenario.sellerId,
      attempt: 1,
      status: 'paid',
      method: 'bank',
      transferReference: 'TRF-BANK-12345',
      paidOn: paidOnDate,
      paidBy: harness.adminId,
    });
    expect(paidRes.body.paidAt).toBeTruthy();

    const { rows: ledgerRows } = await db.query(
      'SELECT order_id, currency, amount::text, entry_type, idempotency_key FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0]).toEqual({
      order_id: scenario.orderId,
      currency: 'PKR',
      amount: `-${releaseRes.body.payout.amount}`,
      entry_type: 'seller_payout_manual',
      idempotency_key: `seller_payout_manual:${scenario.orderId}`,
    });

    const { rows: auditRows } = await db.query(
      'SELECT actor_id, action, order_id, reason, metadata FROM money_audit_events WHERE order_id = $1 AND action = $2',
      [scenario.orderId, 'seller_payout_paid']
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actor_id: harness.adminId,
      action: 'seller_payout_paid',
      order_id: scenario.orderId,
      reason: 'Settled via Meezan Bank transfer',
      metadata: {
        payoutId,
        attempt: 1,
        amount: releaseRes.body.payout.amount,
        currency: 'PKR',
        method: 'bank',
        transferReference: 'TRF-BANK-12345',
        paidOn: paidOnDate,
      },
    });
  });

  test('FR-48: ten parallel paid requests produce one 200 and one ledger entry; paid versus failed races have exactly one winner', async () => {
    // Part A: ten parallel paid requests
    const releaseRes1 = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for parallel paid test',
    }).expect(200);
    const payoutId1 = releaseRes1.body.payout.id;

    const parallelPaidCalls = await Promise.all(
      Array.from({ length: 10 }, async (_, index) => {
        const sid = await createAdminSession(harness.adminId);
        const g = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
        return request(getApp())
          .post(`/api/admin/seller-payouts/${payoutId1}/paid`)
          .set('Authorization', adminAuthHeader(harness.adminId, sid))
          .send({
            method: 'jazzcash',
            transferReference: `JC-REF-${index}`,
            paidOn: businessDate,
            stepUpGrant: g,
          });
      })
    );

    const paidSuccesses = parallelPaidCalls.filter((r) => r.status === 200);
    const paidConflicts = parallelPaidCalls.filter((r) => r.status === 409);
    expect(paidSuccesses).toHaveLength(1);
    expect(paidConflicts).toHaveLength(9);

    const { rows: ledgerRows1 } = await db.query(
      'SELECT * FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerRows1).toHaveLength(1);

    // Part B: paid vs failed race
    const target = await createScenario(harness);
    try {
      await deliverScenario(target);
      await elapsePayoutWindows(target);

      const releaseRes2 = await releasePayout(target.orderId, harness.adminId, {
        note: 'Release for race test',
      }).expect(200);
      const payoutId2 = releaseRes2.body.payout.id;

      const sidPaid = await createAdminSession(harness.adminId);
      const gPaid = await insertStepUpGrant(harness.adminId, sidPaid, 'payout.record');
      const sidFailed = await createAdminSession(harness.adminId);
      const gFailed = await insertStepUpGrant(harness.adminId, sidFailed, 'payout.record');

      const [paidRaceRes, failedRaceRes] = await Promise.all([
        request(getApp())
          .post(`/api/admin/seller-payouts/${payoutId2}/paid`)
          .set('Authorization', adminAuthHeader(harness.adminId, sidPaid))
          .send({
            method: 'easypaisa',
            transferReference: 'EP-RACE-REF',
            paidOn: businessDate,
            stepUpGrant: gPaid,
          }),
        request(getApp())
          .post(`/api/admin/seller-payouts/${payoutId2}/failed`)
          .set('Authorization', adminAuthHeader(harness.adminId, sidFailed))
          .send({
            reason: 'Account frozen during race',
            stepUpGrant: gFailed,
          }),
      ]);

      const statuses = [paidRaceRes.status, failedRaceRes.status].sort();
      expect(statuses).toEqual([200, 409]);

      const { rows: payoutRows2 } = await db.query(
        'SELECT status FROM seller_payouts WHERE id = $1',
        [payoutId2]
      );
      if (paidRaceRes.status === 200) {
        expect(payoutRows2[0].status).toBe('paid');
        const { rows: ledger2 } = await db.query(
          'SELECT * FROM ledger_entries WHERE order_id = $1',
          [target.orderId]
        );
        expect(ledger2).toHaveLength(1);
      } else {
        expect(payoutRows2[0].status).toBe('failed');
        const { rows: ledger2 } = await db.query(
          'SELECT * FROM ledger_entries WHERE order_id = $1',
          [target.orderId]
        );
        expect(ledger2).toHaveLength(0);
      }
    } finally {
      await cleanupScenario(harness, target);
    }
  });

  test('FR-48: validation rejects bad method, short reference, future or older-than-90-day date, empty failure reason, with nothing written', async () => {
    const releaseRes = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for validation test',
    }).expect(200);
    const payoutId = releaseRes.body.payout.id;

    const sid = await createAdminSession(harness.adminId);
    const g1 = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
    const g2 = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
    const g3 = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
    const g4 = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
    const g5 = await insertStepUpGrant(harness.adminId, sid, 'payout.record');

    // Bad method
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'crypto',
        transferReference: 'VALID-REF-123',
        paidOn: businessDate,
        stepUpGrant: g1,
      })
      .expect(400);

    // Short reference
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'bank',
        transferReference: 'ab',
        paidOn: businessDate,
        stepUpGrant: g2,
      })
      .expect(400);

    // Future date
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'bank',
        transferReference: 'VALID-REF-123',
        paidOn: '2030-01-01',
        stepUpGrant: g3,
      })
      .expect(400);

    // Older than 90 days date
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'bank',
        transferReference: 'VALID-REF-123',
        paidOn: '2020-01-01',
        stepUpGrant: g4,
      })
      .expect(400);

    // Empty failure reason
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/failed`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        reason: '   ',
        stepUpGrant: g5,
      })
      .expect(400);

    // Verify nothing written
    const { rows: payoutRows } = await db.query(
      'SELECT status, method, transfer_reference, paid_at, failure_reason FROM seller_payouts WHERE id = $1',
      [payoutId]
    );
    expect(payoutRows[0]).toEqual({
      status: 'initiated',
      method: null,
      transfer_reference: null,
      paid_at: null,
      failure_reason: null,
    });

    const { rows: ledgerRows } = await db.query(
      'SELECT * FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerRows).toHaveLength(0);

    const { rows: auditRows } = await db.query(
      'SELECT * FROM money_audit_events WHERE order_id = $1 AND action IN ($2, $3)',
      [scenario.orderId, 'seller_payout_paid', 'seller_payout_failed']
    );
    expect(auditRows).toHaveLength(0);
  });

  test('FR-48: failed creates no ledger entry, retry creates attempt 2 only after failed, and a paid payout cannot be failed or retried', async () => {
    const releaseRes = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for lifecycle test',
    }).expect(200);
    const payoutId1 = releaseRes.body.payout.id;

    const sid1 = await createAdminSession(harness.adminId);
    const gFail = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');

    // Attempt 1: mark failed
    const failRes = await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId1}/failed`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({
        reason: 'Seller bank title does not match verified name.',
        stepUpGrant: gFail,
      })
      .expect(200);

    expect(failRes.body).toMatchObject({
      id: payoutId1,
      status: 'failed',
      failureReason: 'Seller bank title does not match verified name.',
      failedBy: harness.adminId,
    });

    const { rows: ledgerAfterFail } = await db.query(
      'SELECT * FROM ledger_entries WHERE order_id = $1',
      [scenario.orderId]
    );
    expect(ledgerAfterFail).toHaveLength(0);

    // Cannot fail an already failed payout
    const gFailAgain = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId1}/failed`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({
        reason: 'Trying to fail again',
        stepUpGrant: gFailAgain,
      })
      .expect(409);

    // Retry payout creates attempt 2
    const gRetry = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    const retryRes = await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId1}/retry`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({ stepUpGrant: gRetry })
      .expect(200);

    expect(retryRes.body).toMatchObject({
      orderId: scenario.orderId,
      sellerId: scenario.sellerId,
      attempt: 2,
      status: 'initiated',
      amount: releaseRes.body.payout.amount,
      currency: 'PKR',
      initiatedBy: harness.adminId,
    });
    const payoutId2 = retryRes.body.id;
    expect(payoutId2).not.toBe(payoutId1);

    // While attempt 2 is initiated, retrying attempt 1 is rejected (sibling active)
    const gRetrySibling = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId1}/retry`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({ stepUpGrant: gRetrySibling })
      .expect(409);

    // Mark attempt 2 as paid
    const gPaid = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId2}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({
        method: 'easypaisa',
        transferReference: 'EP-RETRY-PAID-1',
        paidOn: businessDate,
        stepUpGrant: gPaid,
      })
      .expect(200);

    // A paid payout cannot be failed or retried
    const gFailPaid = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId2}/failed`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({
        reason: 'Should not fail paid payout',
        stepUpGrant: gFailPaid,
      })
      .expect(409);

    const gRetryPaid = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId2}/retry`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({ stepUpGrant: gRetryPaid })
      .expect(409);
  });

  test('FR-65, SEC-35: Seller, Buyer, Moderator and anonymous callers cannot read or change payouts (403/401)', async () => {
    const releaseRes = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for auth checks',
    }).expect(200);
    const payoutId = releaseRes.body.payout.id;

    const callerTokens = [
      { role: 'seller', token: authHeader(scenario.sellerId), expected: 403 },
      { role: 'buyer', token: authHeader(scenario.buyerId), expected: 403 },
      { role: 'moderator', token: authHeader(harness.moderatorId), expected: 403 },
      { role: 'anonymous', token: null, expected: 401 },
    ];

    for (const { token, expected } of callerTokens) {
      const getList = request(getApp()).get('/api/admin/seller-payouts');
      if (token) getList.set('Authorization', token);
      await getList.expect(expected);

      const getDetail = request(getApp()).get(`/api/admin/seller-payouts/${payoutId}`);
      if (token) getDetail.set('Authorization', token);
      await getDetail.expect(expected);

      const postPaid = request(getApp())
        .post(`/api/admin/seller-payouts/${payoutId}/paid`)
        .send({ method: 'bank', transferReference: 'REF-123', paidOn: '2026-11-10' });
      if (token) postPaid.set('Authorization', token);
      await postPaid.expect(expected);

      const postFailed = request(getApp())
        .post(`/api/admin/seller-payouts/${payoutId}/failed`)
        .send({ reason: 'Unauthorized caller test' });
      if (token) postFailed.set('Authorization', token);
      await postFailed.expect(expected);

      const postRetry = request(getApp())
        .post(`/api/admin/seller-payouts/${payoutId}/retry`)
        .send({});
      if (token) postRetry.set('Authorization', token);
      await postRetry.expect(expected);
    }
  });

  test('FR-48: the step-up grant is required and a limiter 429 happens before the grant is consumed', async () => {
    const releaseRes = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for step-up test',
    }).expect(200);
    const payoutId = releaseRes.body.payout.id;

    const sid = await createAdminSession(harness.adminId);

    // Missing grant
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'bank',
        transferReference: 'REF-NO-GRANT',
        paidOn: businessDate,
      })
      .expect(403);

    // Wrong action grant
    const wrongActionGrant = await insertStepUpGrant(harness.adminId, sid, 'refund.decide');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid))
      .send({
        method: 'bank',
        transferReference: 'REF-WRONG-GRANT',
        paidOn: businessDate,
        stepUpGrant: wrongActionGrant,
      })
      .expect(403);

    // Limiter 429 happens before grant is consumed
    const validGrant = await insertStepUpGrant(harness.adminId, sid, 'payout.record');
    const digest = crypto.createHash('sha256').update(validGrant).digest('hex');

    const originalClient = getSharedRedisClient();
    try {
      // Mock redis rate limiter eval to return exceeded quota (e.g. [10000, 10000])
      setSharedRedisClient({
        isOpen: true,
        eval: async () => [9999, 9999],
      });

      const limiterRes = await request(getApp())
        .post(`/api/admin/seller-payouts/${payoutId}/paid`)
        .set('Authorization', adminAuthHeader(harness.adminId, sid))
        .send({
          method: 'bank',
          transferReference: 'REF-LIMITER',
          paidOn: businessDate,
          stepUpGrant: validGrant,
        });

      expect(limiterRes.status).toBe(429);

      // Verify the grant was NOT consumed
      const { rows: grantRows } = await db.query(
        'SELECT consumed_at FROM step_up_grants WHERE token_hash = $1',
        [digest]
      );
      expect(grantRows[0].consumed_at).toBeNull();
    } finally {
      setSharedRedisClient(originalClient);
    }
  });

  test('FR-51, FR-48: paid and failed notify the seller once each, with no Admin identity or failure reason in the text', async () => {
    // 1. Test Paid notification
    const releaseRes1 = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Release for paid notif test',
    }).expect(200);
    const payoutId1 = releaseRes1.body.payout.id;

    const sid1 = await createAdminSession(harness.adminId);
    const gPaid = await insertStepUpGrant(harness.adminId, sid1, 'payout.record');

    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId1}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, sid1))
      .send({
        method: 'bank',
        transferReference: 'PAYOUT-NOTIF-REF',
        paidOn: businessDate,
        stepUpGrant: gPaid,
      })
      .expect(200);

    await global.drainIntegrationListeners(5000);

    // Process notification job
    const { rows: paidJobs } = await db.query(
      `SELECT id, data FROM pgboss.job
       WHERE name = $1 AND data->>'eventName' = $2 AND data->'payload'->>'payoutId' = $3`,
      [queue.QUEUES.NOTIFICATIONS, events.PAYOUT_PAID, payoutId1]
    );
    expect(paidJobs).toHaveLength(1);

    const transactionDb = {
      executeSql: (text, values = []) => transactionDb.client.query(text, values),
    };
    await db.withTransaction(async (client) => {
      transactionDb.client = client;
      await notifications.processNotificationJob(paidJobs[0].data, transactionDb);
    });
    // Processing again is duplicate-safe (once each)
    await db.withTransaction(async (client) => {
      transactionDb.client = client;
      await notifications.processNotificationJob(paidJobs[0].data, transactionDb);
    });

    const { rows: notifPaidRows } = await db.query(
      `SELECT event_type, payload FROM notifications
       WHERE user_id = $1 AND dedupe_key = $2`,
      [scenario.sellerId, `payout_paid:${payoutId1}`]
    );
    expect(notifPaidRows).toHaveLength(1);
    const paidMessage = notifPaidRows[0].payload.message;
    expect(paidMessage).toContain('bank');
    expect(paidMessage).toContain('PAYOUT-NOTIF-REF');
    expect(paidMessage).toContain(releaseRes1.body.payout.amount);
    expect(paidMessage).not.toContain(harness.adminId);

    // Check throttled email in queue
    const { rows: emailJobsPaid } = await db.query(
      `SELECT data FROM pgboss.job
       WHERE name = $1 AND singleton_key = $2`,
      [queue.QUEUES.EMAIL, `payout-email:${payoutId1}`]
    );
    if (emailJobsPaid.length > 0) {
      const decrypted = decryptEmailPayload(
        emailJobsPaid[0].data.encryptedPayload,
        process.env.EMAIL_QUEUE_ENCRYPTION_SECRET
      );
      expect(decrypted.text).toContain('bank');
      expect(decrypted.text).toContain('PAYOUT-NOTIF-REF');
      expect(decrypted.text).toContain(releaseRes1.body.payout.amount);
      expect(decrypted.text).not.toContain(harness.adminId);
    }

    // 2. Test Failed notification
    const target = await createScenario(harness);
    try {
      await deliverScenario(target);
      await elapsePayoutWindows(target);

      const releaseRes2 = await releasePayout(target.orderId, harness.adminId, {
        note: 'Release for failed notif test',
      }).expect(200);
      const payoutId2 = releaseRes2.body.payout.id;

      const sid2 = await createAdminSession(harness.adminId);
      const gFailed = await insertStepUpGrant(harness.adminId, sid2, 'payout.record');

      const failureSecretReason = 'Confidential bank rejection error code SEC-ERR-999';
      await request(getApp())
        .post(`/api/admin/seller-payouts/${payoutId2}/failed`)
        .set('Authorization', adminAuthHeader(harness.adminId, sid2))
        .send({
          reason: failureSecretReason,
          stepUpGrant: gFailed,
        })
        .expect(200);

      await global.drainIntegrationListeners(5000);

      const { rows: failedJobs } = await db.query(
        `SELECT id, data FROM pgboss.job
         WHERE name = $1 AND data->>'eventName' = $2 AND data->'payload'->>'payoutId' = $3`,
        [queue.QUEUES.NOTIFICATIONS, events.PAYOUT_FAILED, payoutId2]
      );
      expect(failedJobs).toHaveLength(1);

      await db.withTransaction(async (client) => {
        transactionDb.client = client;
        await notifications.processNotificationJob(failedJobs[0].data, transactionDb);
      });
      // Processing again is duplicate-safe
      await db.withTransaction(async (client) => {
        transactionDb.client = client;
        await notifications.processNotificationJob(failedJobs[0].data, transactionDb);
      });

      const { rows: notifFailedRows } = await db.query(
        `SELECT event_type, payload FROM notifications
         WHERE user_id = $1 AND dedupe_key = $2`,
        [target.sellerId, `payout_failed:${payoutId2}`]
      );
      expect(notifFailedRows).toHaveLength(1);
      const failedMessage = notifFailedRows[0].payload.message;
      expect(failedMessage).not.toContain(failureSecretReason);
      expect(failedMessage).not.toContain('SEC-ERR-999');
      expect(failedMessage).not.toContain(harness.adminId);

      const { rows: emailJobsFailed } = await db.query(
        `SELECT data FROM pgboss.job
         WHERE name = $1 AND singleton_key = $2`,
        [queue.QUEUES.EMAIL, `payout-email:${payoutId2}`]
      );
      if (emailJobsFailed.length > 0) {
        const decryptedFailed = decryptEmailPayload(
          emailJobsFailed[0].data.encryptedPayload,
          process.env.EMAIL_QUEUE_ENCRYPTION_SECRET
        );
        expect(decryptedFailed.text).not.toContain(failureSecretReason);
        expect(decryptedFailed.text).not.toContain(harness.adminId);
      }
    } finally {
      await cleanupScenario(harness, target);
    }
  });

  test('FR-48: Admin payout detail reveal is order-bound, step-up protected, one-use, and audited without details', async () => {
    await setTestPayoutDetails(scenario.sellerId);
    const sessionId = await createAdminSession(harness.adminId);
    const { rows: existingCredential } = await db.query(
      'SELECT user_id, encrypted_secret, nonce, auth_tag FROM staff_totp_credentials WHERE user_id = $1',
      [harness.adminId]
    );
    let secret;
    if (existingCredential.length === 0) {
      secret = generateTotpSecret();
      const encrypted = encryptStaffTotpSecret(secret);
      await db.query(
        `INSERT INTO staff_totp_credentials
           (user_id, encrypted_secret, nonce, auth_tag, key_version, enabled_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [harness.adminId, encrypted.encryptedSecret, encrypted.nonce, encrypted.authTag, encrypted.keyVersion]
      );
      createdAdminTotpCredential = true;
    } else {
      secret = decryptStaffTotpSecret(existingCredential[0]);
    }
    const reveal = (sellerId, stepUpGrant) => request(getApp())
      .post('/api/admin/seller-payouts/reveal-details')
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .send({ sellerId, orderId: scenario.orderId, ...(stepUpGrant ? { stepUpGrant } : {}) });

    await reveal(scenario.sellerId).expect(403);
    const unrelatedSellerId = await createApprovedTestSeller();
    const stepUp = await request(getApp())
      .post('/api/users/auth/step-up')
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .send({ action: 'payout.reveal', code: generateTotpCode(secret) })
      .expect(200);
    await reveal(unrelatedSellerId, stepUp.body.grant).expect(404);

    const revealed = await reveal(scenario.sellerId, stepUp.body.grant).expect(200);
    expect(revealed.headers['cache-control']).toContain('private');
    expect(revealed.headers['cache-control']).toContain('no-store');
    expect(revealed.body).toMatchObject({
      sellerId: scenario.sellerId,
      orderId: scenario.orderId,
      method: 'bank',
      accountTitle: 'Test Seller',
      bankName: 'Test Bank',
      accountType: 'IBAN',
      accountValue: 'PK38TEST0000000000000001',
    });
    await reveal(scenario.sellerId, stepUp.body.grant).expect(403);

    const { rows: revealAudits } = await db.query(
      `SELECT actor_id, action, order_id, metadata
         FROM money_audit_events
        WHERE order_id = $1 AND action = 'seller_payout_details_revealed'`,
      [scenario.orderId]
    );
    expect(revealAudits).toHaveLength(1);
    expect(revealAudits[0].actor_id).toBe(harness.adminId);
    expect(revealAudits[0].metadata.sellerId).toBe(scenario.sellerId);
    expect(JSON.stringify(revealAudits[0].metadata)).not.toContain('PK38TEST');
    expect(JSON.stringify(revealAudits[0].metadata)).not.toContain('Test Bank');
  });

  test('FR-66: approved-seller identity verification requires one-use step-up and writes a data-free audit', async () => {
    await db.query(
      `UPDATE seller_profiles
          SET id_verified = false, verified_by = NULL, verified_at = NULL, verification_note = NULL
        WHERE user_id = $1`,
      [scenario.sellerId]
    );
    const sessionId = await createAdminSession(harness.adminId);
    const moderatorSessionId = await createAdminSession(harness.moderatorId);
    const { rows: existingCredential } = await db.query(
      'SELECT user_id, encrypted_secret, nonce, auth_tag FROM staff_totp_credentials WHERE user_id = $1',
      [harness.adminId]
    );
    let secret;
    if (existingCredential.length === 0) {
      secret = generateTotpSecret();
      const encrypted = encryptStaffTotpSecret(secret);
      await db.query(
        `INSERT INTO staff_totp_credentials
           (user_id, encrypted_secret, nonce, auth_tag, key_version, enabled_at)
         VALUES ($1, $2, $3, $4, $5, now())`,
        [harness.adminId, encrypted.encryptedSecret, encrypted.nonce, encrypted.authTag, encrypted.keyVersion]
      );
      createdAdminTotpCredential = true;
    } else {
      secret = decryptStaffTotpSecret(existingCredential[0]);
    }

    const stepUp = await request(getApp())
      .post('/api/users/auth/step-up')
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .send({ action: 'identity.verify', code: generateTotpCode(secret) })
      .expect(200);
    const verify = (sellerId, grant = stepUp.body.grant) => request(getApp())
      .post(`/api/admin/sellers/${sellerId}/verify-identity`)
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .send({ note: 'Checked seller identity in person', stepUpGrant: grant });

    await request(getApp())
      .post(`/api/admin/sellers/${scenario.sellerId}/verify-identity`)
      .set('Authorization', adminAuthHeader(harness.moderatorId, moderatorSessionId))
      .send({ note: 'Checked seller identity in person', stepUpGrant: stepUp.body.grant })
      .expect(403);
    await db.query(
      `UPDATE seller_applications
          SET status = 'approved', reviewed_at = now()
        WHERE user_id = $1`,
      [scenario.sellerId]
    );
    await verify(scenario.sellerId, 'A'.repeat(43)).expect(403);
    const { rows: unconsumedGrant } = await db.query(
      `SELECT consumed_at FROM step_up_grants
        WHERE token_hash = $1`,
      [crypto.createHash('sha256').update(stepUp.body.grant).digest('hex')]
    );
    expect(unconsumedGrant[0].consumed_at).toBeNull();

    const verified = await verify(scenario.sellerId).expect(200);
    expect(verified.body).toMatchObject({
      user_id: scenario.sellerId,
      id_verified: true,
      verified_by: harness.adminId,
    });
    expect(verified.body.verified_at).toBeTruthy();

    await verify(scenario.sellerId).expect(409);
    const replaySellerId = await createApprovedTestSeller();
    await db.query(
      'UPDATE seller_profiles SET id_verified = false WHERE user_id = $1',
      [replaySellerId]
    );
    const replayGrant = await insertStepUpGrant(harness.adminId, sessionId, 'identity.verify');
    await verify(replaySellerId, replayGrant).expect(409);

    await request(getApp())
      .get('/api/admin/seller-applications?status=approved')
      .set('Authorization', adminAuthHeader(harness.adminId, sessionId))
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual(expect.arrayContaining([
          expect.objectContaining({
            user_id: scenario.sellerId,
            idVerified: true,
            verifiedAt: expect.any(String),
            verifiedBy: expect.any(String),
          }),
        ]));
      });

    const { rows: auditRows } = await db.query(
      `SELECT actor_id, action, reason, metadata
         FROM money_audit_events
        WHERE actor_id = $1 AND action = 'seller_identity_verified'
          AND metadata->>'sellerId' = $2`,
      [harness.adminId, scenario.sellerId]
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      actor_id: harness.adminId,
      action: 'seller_identity_verified',
      reason: null,
      metadata: { sellerId: scenario.sellerId },
    });
    expect(JSON.stringify(auditRows[0])).not.toContain('Checked seller identity');
    expect(JSON.stringify(auditRows[0])).not.toMatch(/CNIC|PK38TEST|Test Bank/i);

  });

  test('FR-48: payout proof accepts one paid image, strips metadata, and is private to its seller', async () => {
    const released = await releasePayout(scenario.orderId, harness.adminId, {
      note: 'Proof upload test',
    }).expect(200);
    const payoutId = released.body.payout.id;
    const adminAuthorization = authHeader(harness.adminId);
    const upload = (id, bytes) => request(getApp())
      .post(`/api/admin/seller-payouts/${id}/proof`)
      .set('Authorization', adminAuthorization)
      .set('Content-Type', 'application/octet-stream')
      .send(bytes);
    const png = await sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 20, g: 100, b: 80 } },
    }).png().toBuffer();

    await upload(payoutId, Buffer.alloc(24, 7)).expect(400);
    await upload(payoutId, Buffer.alloc(5 * 1024 * 1024 + 1, 7)).expect(413);
    await upload(payoutId, png).expect(409);

    const paidSessionId = await createAdminSession(harness.adminId);
    const paidGrant = await insertStepUpGrant(harness.adminId, paidSessionId, 'payout.record');
    await request(getApp())
      .post(`/api/admin/seller-payouts/${payoutId}/paid`)
      .set('Authorization', adminAuthHeader(harness.adminId, paidSessionId))
      .send({
        method: 'bank',
        transferReference: 'TEST-ORDER3-0001',
        paidOn: businessDate,
        stepUpGrant: paidGrant,
      })
      .expect(200);

    const jpegWithExif = await validProofImageWithExif();
    expect((await sharp(jpegWithExif).metadata()).exif).toBeDefined();
    const uploaded = await upload(payoutId, jpegWithExif).expect(201);
    expect(uploaded.body).toMatchObject({ payoutId, hasProof: true });
    await upload(payoutId, jpegWithExif).expect(409);

    const { rows: proofRows } = await db.query(
      `SELECT proof_key, proof_content_type, proof_uploaded_by, proof_uploaded_at
         FROM seller_payouts WHERE id = $1`,
      [payoutId]
    );
    expect(proofRows[0]).toMatchObject({
      proof_content_type: 'image/webp',
      proof_uploaded_by: harness.adminId,
    });
    expect(proofRows[0].proof_uploaded_at).toBeTruthy();
    proofKeys.add(proofRows[0].proof_key);
    const storedProof = await media.getPayoutProof(proofRows[0].proof_key);
    const storedMetadata = await sharp(storedProof).metadata();
    expect(storedMetadata.format).toBe('webp');
    expect(storedMetadata.exif).toBeUndefined();

    await expect(db.query(
      'UPDATE seller_payouts SET proof_key = NULL WHERE id = $1',
      [payoutId]
    )).rejects.toThrow(/immutable/i);
    await expect(db.query(
      'DELETE FROM seller_payouts WHERE id = $1',
      [payoutId]
    )).rejects.toThrow(/immutable/i);

    const { rows: proofAudits } = await db.query(
      `SELECT actor_id, action, order_id, metadata
         FROM money_audit_events
        WHERE order_id = $1 AND action = 'seller_payout_proof_added'`,
      [scenario.orderId]
    );
    expect(proofAudits).toHaveLength(1);
    expect(proofAudits[0].actor_id).toBe(harness.adminId);
    expect(JSON.stringify(proofAudits[0].metadata)).not.toContain(proofRows[0].proof_key);

    const ownHistory = await request(getApp())
      .get('/api/users/me/payouts')
      .set('Authorization', authHeader(scenario.sellerId))
      .expect(200);
    expect(ownHistory.body.payouts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        payoutId,
        orderId: scenario.orderId,
        amount: expect.any(String),
        currency: 'PKR',
        method: 'bank',
        transferReference: 'TEST-ORDER3-0001',
        paidOn: businessDate,
        hasProof: true,
      }),
    ]));

    const ownProof = await request(getApp())
      .get(`/api/users/me/payouts/${payoutId}/proof`)
      .set('Authorization', authHeader(scenario.sellerId))
      .expect(200);
    expect(ownProof.headers['cache-control']).toContain('no-store');
    expect(ownProof.headers['x-content-type-options']).toBe('nosniff');
    expect(ownProof.headers['content-disposition']).toContain('inline');
    expect(ownProof.headers['content-type']).toContain('image/webp');
    expect(Buffer.isBuffer(ownProof.body)).toBe(true);
    await request(getApp()).get(`/api/users/me/payouts/${payoutId}/proof`).expect(401);
    await request(getApp())
      .get(`/api/users/me/payouts/${payoutId}/proof`)
      .set('Authorization', authHeader(scenario.buyerId))
      .expect(403);

    const sellerBId = await createApprovedTestSeller();
    const scenarioB = await createScenario(harness, sellerBId);
    dateBoundaryScenarios.push(scenarioB);
    await deliverScenario(scenarioB);
    await elapsePayoutWindows(scenarioB);
    const payoutBId = await createPaidPayout(scenarioB, 'TEST-ORDER3-0002');
    const proofB = await upload(payoutBId, png).expect(201);
    expect(proofB.body.hasProof).toBe(true);
    const { rows: proofBRows } = await db.query(
      'SELECT proof_key FROM seller_payouts WHERE id = $1',
      [payoutBId]
    );
    proofKeys.add(proofBRows[0].proof_key);
    await request(getApp())
      .get(`/api/users/me/payouts/${payoutBId}/proof`)
      .set('Authorization', authHeader(scenario.sellerId))
      .expect(404);
    expect(ownHistory.body.payouts.some((item) => item.payoutId === payoutBId)).toBe(false);
  });
});
