const crypto = require('node:crypto');
const { Pool } = require('pg');
const {
  adminDeliveredRequest,
  authHeader,
  createHarness,
  createScenario,
  db,
  getBusinessDate,
  getApp,
  request,
  restoreHandoverTestEnvironment,
} = require('./delivery-handover.helpers');
const { signAccessToken } = require('../../src/lib/jwt');

const JWT_SECRET = 'delivery-handover-integration-secret';
const SETTING_KEYS = ['commission_percent', 'delivery_fee_pkr', 'payout_two_admin_threshold'];
const MAIN_SELLER_ALIAS = '=1+1';
const OTHER_SELLER_ALIAS = 'RP1 held seller';

let harness;
let businessDate;
let adminSessionId;
let previousSettings;
let scenarios;
let report;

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

async function insertStepUpGrant(userId, sessionId, action) {
  const grant = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(grant).digest('hex');
  await db.query(
    `INSERT INTO step_up_grants (token_hash, user_id, session_id, action, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '5 minutes')`,
    [tokenHash, userId, sessionId, action]
  );
  return grant;
}

async function grantConsumedAt(grant) {
  const tokenHash = crypto.createHash('sha256').update(grant).digest('hex');
  const { rows } = await db.query(
    'SELECT consumed_at FROM step_up_grants WHERE token_hash = $1',
    [tokenHash]
  );
  return rows[0].consumed_at;
}

async function saveSettings() {
  const { rows } = await db.query(
    'SELECT key, value FROM platform_settings WHERE key = ANY($1::text[])',
    [SETTING_KEYS]
  );
  previousSettings = new Map(rows.map((row) => [row.key, row.value]));
}

async function setSetting(key, value) {
  await db.query(
    `INSERT INTO platform_settings (key, value)
     VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value]
  );
}

async function setSalesTestSettings() {
  await setSetting('commission_percent', '10');
  await setSetting('delivery_fee_pkr', '300');
  await setSetting('payout_two_admin_threshold', '9999999999');
}

async function restoreSettings(client) {
  if (!previousSettings) return;
  for (const key of SETTING_KEYS) {
    if (previousSettings.has(key)) {
      await client.query(
        `INSERT INTO platform_settings (key, value)
         VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, previousSettings.get(key)]
      );
    } else {
      await client.query('DELETE FROM platform_settings WHERE key = $1', [key]);
    }
  }
}

async function prepareSellerProfiles() {
  await db.query(
    `UPDATE seller_profiles
     SET display_alias = $2, payout_method = 'bank', payout_last4 = '4321'
     WHERE user_id = $1`,
    [harness.fixture.userId, MAIN_SELLER_ALIAS]
  );
  const otherSellerId = harness.unrelatedBuyerId;
  await db.query("UPDATE users SET role = 'seller' WHERE id = $1", [otherSellerId]);
  await db.query(
    `INSERT INTO seller_profiles (user_id, id_verified, display_alias, payout_method, payout_last4)
     VALUES ($1, true, $2, 'bank', '8765')
     ON CONFLICT (user_id) DO UPDATE
       SET id_verified = true, display_alias = EXCLUDED.display_alias,
           payout_method = EXCLUDED.payout_method, payout_last4 = EXCLUDED.payout_last4`,
    [otherSellerId, OTHER_SELLER_ALIAS]
  );
  return otherSellerId;
}

async function addSucceededItemRefund(target, itemAmount) {
  await db.query(
    `INSERT INTO refunds
       (payment_id, order_id, trigger, amount, currency, status, idempotency_key,
        requested_by, approved_by, approved_at, completed_at, item_amount, delivery_fee_amount)
     VALUES ($1, $2, 'manual_admin', $3::numeric, 'PKR', 'succeeded', $4,
             $5, $6, now(), now(), $3::numeric, 0)`,
    [
      target.paymentId,
      target.orderId,
      itemAmount,
      crypto.randomUUID(),
      target.buyerId,
      harness.adminId,
    ]
  );
}

async function makeCompletedSale(sellerId = harness.fixture.userId) {
  const target = await createScenario(harness, sellerId);
  await db.query(
    `UPDATE orders
     SET status = 'handed_to_delivery', handed_over_at = now() - INTERVAL '5 minutes'
     WHERE id = $1`,
    [target.orderId]
  );
  await adminDeliveredRequest(harness, target, { note: 'Delivered for sales report fixture' }).expect(200);
  await db.query(
    `UPDATE payout_holds SET hold_started_at = now() - INTERVAL '10 days' WHERE order_id = $1`,
    [target.orderId]
  );
  await db.query(
    `UPDATE orders SET delivered_at = now() - INTERVAL '10 days' WHERE id = $1`,
    [target.orderId]
  );
  return target;
}

async function releaseSale(target) {
  const response = await request(getApp())
    .post(`/api/admin/orders/${target.orderId}/payout/release`)
    .set('Authorization', authHeader(harness.adminId))
    .send({ note: 'Sales report integration fixture' })
    .expect(200);
  return response.body.payout;
}

async function setCompletedAt(target, boundary) {
  const expressions = {
    start: `($2::date::timestamp AT TIME ZONE 'Asia/Karachi')`,
    end: `(($2::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Karachi') - INTERVAL '1 millisecond'`,
    before: `($2::date::timestamp AT TIME ZONE 'Asia/Karachi') - INTERVAL '1 millisecond'`,
    after: `(($2::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Karachi')`,
  };
  if (!expressions[boundary]) throw new TypeError('Unknown report date boundary.');
  await db.query(
    `UPDATE orders SET completed_at = ${expressions[boundary]} WHERE id = $1`,
    [target.orderId, businessDate]
  );
}

async function createReportFixtures() {
  const otherSellerId = await prepareSellerProfiles();
  const paid = await makeCompletedSale();
  const paidPayout = await releaseSale(paid);
  const paidGrant = await insertStepUpGrant(harness.adminId, adminSessionId, 'payout.record');
  await request(getApp())
    .post(`/api/admin/seller-payouts/${paidPayout.id}/paid`)
    .set('Authorization', adminAuthHeader(harness.adminId, adminSessionId))
    .send({
      method: 'bank',
      transferReference: 'RP1-PAID-REFERENCE',
      paidOn: businessDate,
      stepUpGrant: paidGrant,
    })
    .expect(200);
  await setCompletedAt(paid, 'start');

  const held = await makeCompletedSale(otherSellerId);
  await db.query('UPDATE seller_profiles SET id_verified = false WHERE user_id = $1', [otherSellerId]);
  await releaseSale(held);
  await setCompletedAt(held, 'end');
  await db.query('UPDATE seller_profiles SET id_verified = true WHERE user_id = $1', [otherSellerId]);

  const fullyRefunded = await makeCompletedSale();
  await addSucceededItemRefund(fullyRefunded, '1250.50');
  await releaseSale(fullyRefunded);

  const disputeLost = await makeCompletedSale();
  const disputePayout = await releaseSale(disputeLost);
  await db.query(
    `INSERT INTO disputes
       (order_id, raised_by, reason_text, status, resolved_by, resolution_note,
        resolution_amount_to_buyer, resolved_at, outcome)
     VALUES ($1, $2, 'Sales report dispute fixture', 'resolved_refund', $3,
             'Buyer-favor outcome fixture', 0, now(), 'buyer_favor')`,
    [disputeLost.orderId, disputeLost.buyerId, harness.adminId]
  );

  const partialRefund = await makeCompletedSale();
  await addSucceededItemRefund(partialRefund, '200.00');
  const partialPayout = await releaseSale(partialRefund);

  const cancelled = await createScenario(harness);
  await db.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [cancelled.orderId]);

  const beforeRange = await makeCompletedSale();
  await releaseSale(beforeRange);
  await setCompletedAt(beforeRange, 'before');

  const afterRange = await makeCompletedSale();
  await releaseSale(afterRange);
  await setCompletedAt(afterRange, 'after');

  return {
    paid,
    paidPayout,
    held,
    fullyRefunded,
    disputeLost,
    disputePayout,
    partialRefund,
    partialPayout,
    cancelled,
    beforeRange,
    afterRange,
    otherSellerId,
  };
}

function requestReport(filters = {}) {
  const params = new URLSearchParams(filters).toString();
  return request(getApp())
    .get(`/api/admin/reports/sales${params ? `?${params}` : ''}`)
    .set('Authorization', authHeader(harness.adminId));
}

function splitCsvRow(row) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < row.length; index += 1) {
    const char = row[index];
    if (char === '"' && row[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells;
}

beforeAll(async () => {
  harness = await createHarness();
  businessDate = await getBusinessDate();
  adminSessionId = await createAdminSession(harness.adminId);
  await saveSettings();
  await setSalesTestSettings();
  scenarios = await createReportFixtures();
  report = await requestReport({ from: businessDate, to: businessDate }).expect(200);
});

afterAll(async () => {
  await global.drainIntegrationListeners(5000);
  if (harness) {
    const cleanupPool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      await restoreSettings(cleanupPool);
      await cleanupPool.query("UPDATE users SET role = 'seller' WHERE id = $1", [harness.adminId]);
    } finally {
      await cleanupPool.end();
    }
  }
  restoreHandoverTestEnvironment();
});

describe('FR-48: Admin sales report and ready-to-pay queue', () => {
  test('reports settlement-backed totals, per-seller figures, and PKT date boundaries', () => {
    expect(report.headers['cache-control']).toBe('private, no-store');
    expect(report.body.period).toEqual({ from: businessDate, to: businessDate });
    expect(report.body.totals).toEqual({
      completedOrders: 5,
      grossItemSales: '6252.50',
      deliveryFees: '1500.00',
      commissionEarned: '355.15',
      commissionRealised: '125.05',
      refundsTotal: '1450.50',
      sellerPayoutsPaid: '1125.45',
      stillOwed: '3196.35',
    });
    expect(report.body.dataIssues).toEqual([]);
    expect(report.body.sellers).toEqual([
      {
        sellerName: MAIN_SELLER_ALIAS,
        orders: 4,
        sales: '5002.00',
        commissionEarned: '230.10',
        commissionRealised: '125.05',
        paidOut: '1125.45',
        stillOwed: '2070.90',
      },
      {
        sellerName: OTHER_SELLER_ALIAS,
        orders: 1,
        sales: '1250.50',
        commissionEarned: '125.05',
        commissionRealised: '0.00',
        paidOut: '0.00',
        stillOwed: '1125.45',
      },
    ]);
    expect(report.body.sellers[0]).not.toHaveProperty('sellerId');
    expect(report.body.sellers[0]).not.toHaveProperty('email');
    expect(report.body.sellers[0]).not.toHaveProperty('maskedLast4');
    expect(report.body.sellers[0]).not.toHaveProperty('payoutDetails');
    expect(scenarios.beforeRange).toBeDefined();
    expect(scenarios.afterRange).toBeDefined();
  });

  test('denies report access to every non-admin role', async () => {
    for (const userId of [
      harness.fixture.userId,
      harness.unrelatedBuyerId,
      harness.moderatorId,
    ]) {
      await request(getApp())
        .get('/api/admin/reports/sales')
        .set('Authorization', authHeader(userId))
        .expect(403);
    }
  });

  test('exports all seller rows with a fresh single-use step-up grant and formula-safe cells', async () => {
    await request(getApp())
      .get(`/api/admin/reports/sales/export?from=${businessDate}&to=${businessDate}`)
      .set('Authorization', adminAuthHeader(harness.adminId, adminSessionId))
      .expect(403);

    const grant = await insertStepUpGrant(harness.adminId, adminSessionId, 'payout.export');
    const response = await request(getApp())
      .get(`/api/admin/reports/sales/export?from=${businessDate}&to=${businessDate}`)
      .set('Authorization', adminAuthHeader(harness.adminId, adminSessionId))
      .set('X-Step-Up-Grant', grant)
      .expect(200);

    expect(await grantConsumedAt(grant)).toBeInstanceOf(Date);
    expect(response.headers['cache-control']).toBe('private, no-store');
    const rows = response.text.split('\r\n').map(splitCsvRow);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.length === 13)).toBe(true);
    expect(rows[1][0]).toBe('total');
    expect(rows.filter((row) => row[0] === 'seller')).toHaveLength(2);
    expect(rows.find((row) => row[0] === 'seller' && row[1] === "'=1+1")).toBeDefined();
    expect(response.text).not.toContain('payout_bank_account');
    expect(response.text).not.toContain('payout_wallet_number');

    await request(getApp())
      .get(`/api/admin/reports/sales/export?from=${businessDate}&to=${businessDate}`)
      .set('Authorization', adminAuthHeader(harness.adminId, adminSessionId))
      .set('X-Step-Up-Grant', grant)
      .expect(403);
  });

  test('lists initiated payouts oldest-first and excludes paid payouts from the queue', async () => {
    await setSetting('payout_two_admin_threshold', '1');
    await db.query(
      `UPDATE seller_payouts
       SET initiated_at = CASE id
         WHEN $1 THEN '2020-01-01T00:00:00.000Z'::timestamptz
         WHEN $2 THEN '2021-01-01T00:00:00.000Z'::timestamptz
       END
       WHERE id = ANY($3::uuid[])`,
      [scenarios.disputePayout.id, scenarios.partialPayout.id, [
        scenarios.disputePayout.id,
        scenarios.partialPayout.id,
      ]]
    );

    const response = await request(getApp())
      .get('/api/admin/seller-payouts?status=initiated&sort=oldest&limit=100&offset=0')
      .set('Authorization', authHeader(harness.adminId))
      .expect(200);
    const currentSellerPayouts = response.body.payouts.filter(
      (payout) => payout.sellerName === MAIN_SELLER_ALIAS
    );
    expect(currentSellerPayouts.map((payout) => payout.id)).toContain(scenarios.disputePayout.id);
    expect(currentSellerPayouts.map((payout) => payout.id)).toContain(scenarios.partialPayout.id);
    expect(currentSellerPayouts.map((payout) => payout.id)).not.toContain(scenarios.paidPayout.id);
    expect(response.body.payouts.every((payout) => payout.status === 'initiated')).toBe(true);
    expect(currentSellerPayouts.map((payout) => payout.id).slice(0, 2)).toEqual([
      scenarios.disputePayout.id,
      scenarios.partialPayout.id,
    ]);
    expect(currentSellerPayouts[0]).toMatchObject({
      sellerName: MAIN_SELLER_ALIAS,
      method: 'bank',
      maskedLast4: '4321',
      requiresApproval: true,
      approvedBy: null,
    });
    expect(currentSellerPayouts[0]).not.toHaveProperty('sellerPayoutDetails');

    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::text AS amount
       FROM seller_payouts WHERE status = 'initiated'`
    );
    expect(response.body.summary).toEqual(rows[0]);
  });
});
