const db = require('../../src/db.service');
const app = require('../../src/app');
const request = require('supertest');
const users = require('../../src/modules/users.service');
const deletion = require('../../src/modules/accountDeletion.service');
const { ForbiddenError, ValidationError, ConflictError } = require('../../src/lib/errors');
const { createFixture } = require('./fixtures');
const nextTestPhone = require('../helpers/testPhone');

jest.setTimeout(30000);

const PASSWORD = ['integration', 'account', 'deletion', Date.now()].join('-');
const WRONG_PASSWORD = `${PASSWORD}-wrong`;
let fixture;
let createdUserIds;
let createdReservationIds;
let createdOrderIds;

async function createAccount({ role = 'buyer', email } = {}) {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const user = await users.registerUser({
    name: `Deletion user ${suffix}`,
    phone: nextTestPhone(),
    email: email || `deletion-${suffix}@example.test`,
    password: PASSWORD,
    cityId: fixture.cityId,
  });
  if (!user) throw new Error('Integration account registration returned no user.');
  createdUserIds.push(user.id);
  if (role !== 'buyer') {
    await db.query('UPDATE users SET role = $1::user_role WHERE id = $2::uuid', [role, user.id]);
  }
  return user;
}

async function createReservationOrder(buyerId) {
  const { rows: reservationRows } = await db.query(
    `INSERT INTO reservations
       (listing_id, buyer_id, seller_id, status, item_price_snapshot,
        delivery_fee_snapshot, total_amount_snapshot, currency, recipient_name,
        recipient_phone, city_id, address_line1, expires_at, paid_at,
        commission_percent_snapshot)
     VALUES
       ($1::uuid, $2::uuid, $3::uuid, 'paid', 100, 0, 100, 'PKR',
        'Private recipient', '+15551234567', $4::uuid, 'Private street',
        now() + interval '30 minutes', now(), 5)
     RETURNING id`,
    [fixture.listingId, buyerId, fixture.userId, fixture.cityId]
  );
  const reservationId = reservationRows[0].id;
  createdReservationIds.push(reservationId);
  const { rows: orderRows } = await db.query(
    `INSERT INTO orders
       (accepted_offer_id, reservation_id, listing_id, buyer_id, seller_id,
        agreed_item_price, delivery_fee, delivery_address, payment_method_preference, status)
     VALUES (NULL, $1::uuid, $2::uuid, $3::uuid, $4::uuid, 100, 0,
             'Private order address', 'fixed_price_gateway', 'completed')
     RETURNING id`,
    [reservationId, fixture.listingId, buyerId, fixture.userId]
  );
  createdOrderIds.push(orderRows[0].id);
  return { reservationId, orderId: orderRows[0].id };
}

async function createActiveReservation(buyerId) {
  const { rows } = await db.query(
    `INSERT INTO reservations
       (listing_id, buyer_id, seller_id, status, item_price_snapshot,
        delivery_fee_snapshot, total_amount_snapshot, currency, recipient_name,
        recipient_phone, city_id, address_line1, expires_at, commission_percent_snapshot)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'active', 100, 0, 100, 'PKR',
             'Recipient', '+15551234567', $4::uuid, 'Address',
             now() + interval '30 minutes', 5)
     RETURNING id`,
    [fixture.listingId, buyerId, fixture.userId, fixture.cityId]
  );
  createdReservationIds.push(rows[0].id);
  return rows[0].id;
}

beforeEach(async () => {
  fixture = await createFixture();
  createdUserIds = [];
  createdReservationIds = [];
  createdOrderIds = [];
});

afterEach(async () => {
  if (createdOrderIds.length) {
    await db.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [createdOrderIds]);
  }
  if (createdReservationIds.length) {
    await db.query('DELETE FROM reservations WHERE id = ANY($1::uuid[])', [createdReservationIds]);
  }
  if (createdUserIds.length) {
    await db.query('DELETE FROM account_deletion_requests WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM auth_sessions WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM notifications WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM favorites WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM seller_applications WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM seller_profiles WHERE user_id = ANY($1::uuid[])', [createdUserIds]);
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
  }
  await fixture.cleanup();
});

describe('FR-88 account deletion workflow on PostgreSQL', () => {
  test('FR-88: approval anonymizes, revokes sessions, frees identifiers, and preserves transaction rows with redacted addresses', async () => {
    const account = await createAccount();
    const admin = await createAccount({ role: 'admin' });
    const unrelatedAccount = await createAccount();
    const { reservationId, orderId } = await createReservationOrder(account.id);
    await db.query(
      `INSERT INTO auth_sessions
         (id, family_id, user_id, refresh_token_hash, expires_at, absolute_expires_at)
       VALUES (gen_random_uuid(), gen_random_uuid(), $1::uuid, $2::text,
               now() + interval '1 day', now() + interval '30 days')`,
      [account.id, `deletion-session-${account.id}`]
    );
    await db.query(
      `INSERT INTO seller_applications (user_id, reason_for_selling, what_will_sell)
       VALUES ($1::uuid, 'Personal application detail', 'Personal product detail')`,
      [account.id]
    );
    await db.query(
      'INSERT INTO favorites (user_id, listing_id) VALUES ($1::uuid, $2::uuid)',
      [account.id, fixture.listingId]
    );
    await db.query(
      `INSERT INTO notifications (user_id, event_type, payload)
       VALUES ($1::uuid, 'test', '{"private":"payload"}'::jsonb)`,
      [account.id]
    );

    const result = await deletion.createDeletionRequest(account.id, {
      password: PASSWORD,
      reason: 'Please close my account',
    });
    expect(result.status).toBe('pending');
    await expect(deletion.createDeletionRequest(account.id, { password: PASSWORD }))
      .rejects.toMatchObject({ statusCode: 409 });
    const queue = await deletion.listAdminDeletionRequests('pending');
    expect(queue.requests).toEqual(expect.arrayContaining([
      expect.objectContaining({
        userId: account.id,
        userName: account.full_name,
        city: expect.any(String),
        role: 'buyer',
        blockers: [],
      }),
    ]));

    const { rows: requestRows } = await db.query(
      `SELECT id FROM account_deletion_requests
       WHERE user_id = $1::uuid AND status = 'pending'`,
      [account.id]
    );
    await expect(deletion.approveDeletionRequest(requestRows[0].id, admin.id))
      .resolves.toMatchObject({ status: 'approved' });

    const { rows: anonymized } = await db.query(
      `SELECT id, full_name, email, phone, password_hash, city_id, deleted_at, anonymized_at
       FROM users WHERE id = $1::uuid`,
      [account.id]
    );
    expect(anonymized[0]).toMatchObject({
      full_name: 'Deleted user',
      email: `deleted-${account.id}@deleted.invalid`,
      city_id: null,
    });
    expect(anonymized[0].phone).not.toBe(account.phone);
    expect(anonymized[0].password_hash).not.toBe(PASSWORD);
    expect(anonymized[0].deleted_at).toBeTruthy();
    expect(anonymized[0].anonymized_at).toBeTruthy();
    await expect(users.getAuthenticationPrincipal(account.id)).resolves.toBeNull();
    await expect(users.authenticate({ email: account.email, password: PASSWORD })).resolves.toBeNull();

    const { rows: sessionRows } = await db.query(
      'SELECT revoked_at, revoke_reason FROM auth_sessions WHERE user_id = $1::uuid',
      [account.id]
    );
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0]).toMatchObject({ revoke_reason: 'account_deleted' });
    expect(sessionRows[0].revoked_at).toBeTruthy();

    const { rows: retainedRows } = await db.query(
      `SELECT reservation.recipient_name, reservation.recipient_phone,
              reservation.city_id, reservation.address_line1,
              order_row.delivery_address
       FROM reservations reservation
       JOIN orders order_row ON order_row.reservation_id = reservation.id
       WHERE reservation.id = $1::uuid AND order_row.id = $2::uuid`,
      [reservationId, orderId]
    );
    expect(retainedRows).toEqual([{
      recipient_name: 'Deleted user',
      recipient_phone: 'deleted-address',
      city_id: null,
      address_line1: 'Address removed',
      delivery_address: 'Address removed',
    }]);
    const { rows: personalData } = await db.query(
      `SELECT
         (SELECT count(*)::int FROM favorites WHERE user_id = $1::uuid) AS favorites,
         (SELECT count(*)::int FROM notifications WHERE user_id = $1::uuid) AS notifications,
         (SELECT reason_for_selling FROM seller_applications WHERE user_id = $1::uuid LIMIT 1) AS application_reason,
         (SELECT count(*)::int FROM orders WHERE id = $2::uuid) AS orders`,
      [account.id, orderId]
    );
    expect(personalData[0]).toEqual({
      favorites: 0,
      notifications: 0,
      application_reason: null,
      orders: 1,
    });
    const { rows: unrelatedRows } = await db.query(
      'SELECT full_name, email, deleted_at FROM users WHERE id = $1::uuid',
      [unrelatedAccount.id]
    );
    expect(unrelatedRows[0]).toEqual({
      full_name: unrelatedAccount.full_name,
      email: unrelatedAccount.email,
      deleted_at: null,
    });

    const reRegistered = await users.registerUser({
      name: 'Re-registered user',
      phone: account.phone,
      email: account.email,
      password: PASSWORD,
      cityId: fixture.cityId,
    });
    expect(reRegistered).toMatchObject({ email: account.email, phone: account.phone });
    createdUserIds.push(reRegistered.id);
  });

  test('FR-88: cancellation and rejection preserve the account; wrong password and duplicate requests fail', async () => {
    const account = await createAccount();
    const admin = await createAccount({ role: 'admin' });

    await expect(deletion.createDeletionRequest(account.id, { password: WRONG_PASSWORD }))
      .rejects.toBeInstanceOf(ForbiddenError);
    const first = await deletion.createDeletionRequest(account.id, { password: PASSWORD });
    expect((await deletion.getOwnDeletionRequest(account.id)).status).toBe('pending');
    await expect(deletion.createDeletionRequest(account.id, { password: PASSWORD }))
      .rejects.toBeInstanceOf(ConflictError);
    await expect(deletion.cancelOwnDeletionRequest(account.id))
      .resolves.toMatchObject({ status: 'cancelled' });

    await deletion.createDeletionRequest(account.id, { password: PASSWORD });
    const { rows } = await db.query(
      `SELECT id FROM account_deletion_requests
       WHERE user_id = $1::uuid AND status = 'pending'`,
      [account.id]
    );
    await expect(deletion.rejectDeletionRequest(rows[0].id, admin.id, 'Request rejected'))
      .resolves.toMatchObject({ status: 'rejected', reviewNote: 'Request rejected' });
    const { rows: userRows } = await db.query(
      'SELECT deleted_at, anonymized_at FROM users WHERE id = $1::uuid',
      [account.id]
    );
    expect(userRows[0]).toEqual({ deleted_at: null, anonymized_at: null });
    expect(first.status).toBe('pending');
  });

  test('FR-88: unpaid reservations block requests and blockers appearing before review block approval', async () => {
    const account = await createAccount();
    const admin = await createAccount({ role: 'admin' });
    const firstReservation = await createActiveReservation(account.id);

    await expect(deletion.createDeletionRequest(account.id, { password: PASSWORD }))
      .rejects.toMatchObject({
        statusCode: 400,
        blockers: [expect.objectContaining({ code: 'unpaid_reservations' })],
      });

    await db.query('DELETE FROM reservations WHERE id = $1::uuid', [firstReservation]);
    createdReservationIds = createdReservationIds.filter((id) => id !== firstReservation);
    await deletion.createDeletionRequest(account.id, { password: PASSWORD });
    const { rows: pending } = await db.query(
      `SELECT id FROM account_deletion_requests
       WHERE user_id = $1::uuid AND status = 'pending'`,
      [account.id]
    );
    const { orderId } = await createReservationOrder(account.id);
    await db.query(
      `UPDATE orders SET status = 'order_placed'::order_status WHERE id = $1::uuid`,
      [orderId]
    );
    await expect(deletion.approveDeletionRequest(pending[0].id, admin.id))
      .rejects.toMatchObject({
        statusCode: 400,
        blockers: [expect.objectContaining({ code: 'open_orders' })],
      });
  });

  test('FR-88: the last Admin and Moderator accounts cannot submit deletion requests', async () => {
    const admin = await createAccount({ role: 'admin' });
    const moderator = await createAccount({ role: 'moderator' });
    const { rows: adminRows } = await db.query(
      `SELECT count(*)::int AS count FROM users
       WHERE role = 'admin'::user_role AND is_suspended = FALSE AND deleted_at IS NULL`
    );
    expect(adminRows[0].count).toBe(1);
    await expect(deletion.createDeletionRequest(admin.id, { password: PASSWORD }))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(deletion.createDeletionRequest(moderator.id, { password: PASSWORD }))
      .rejects.toBeInstanceOf(ValidationError);
  });

  test('FR-88: deletion-request endpoints reject unauthenticated callers', async () => {
    await request(app)
      .post('/api/users/me/deletion-request')
      .send({ password: PASSWORD })
      .expect(401);
    await request(app).get('/api/users/me/deletion-request').expect(401);
    await request(app).delete('/api/users/me/deletion-request').expect(401);
  });
});
