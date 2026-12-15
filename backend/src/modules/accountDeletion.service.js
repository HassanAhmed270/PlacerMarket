/**
 * FR-88: account deletion request, review, and anonymization orchestration.
 * The request row retains the request, reviewer, decision, and cancellation audit.
 */

const { randomBytes } = require('node:crypto');
const db = require('../db.service');
const users = require('./users.service');
const orders = require('./orders.service');
const reservations = require('./reservations.service');
const disputes = require('./disputes.service');
const returnRequests = require('./returnRequests.service');
const chargebacks = require('./chargebacks.service');
const payout = require('./payout.service');
const sellerPayouts = require('./sellerPayouts.service');
const sellerHeldFunds = require('./sellerHeldFunds.service');
const listings = require('./listings.service');
const discovery = require('./discovery.service');
const notifications = require('./notifications.service');
const { hashPassword } = require('../lib/passwordHashPool');
const { ValidationError, NotFoundError, ConflictError } = require('../lib/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_STATUSES = new Set(['pending', 'approved', 'rejected', 'cancelled', 'all']);
const BLOCKERS = Object.freeze([
  { code: 'open_orders', message: 'Orders must be completed or cancelled.', check: orders.hasOpenAccountDeletionOrder },
  { code: 'unpaid_reservations', message: 'Unpaid reservations must be resolved.', check: reservations.hasActiveAccountDeletionReservation },
  { code: 'open_disputes', message: 'Open disputes must be resolved.', check: disputes.hasOpenAccountDeletionDispute },
  { code: 'open_returns', message: 'Open return requests must be resolved.', check: returnRequests.hasOpenAccountDeletionReturnRequest },
  { code: 'open_chargebacks', message: 'Open chargebacks must be resolved.', check: chargebacks.hasOpenAccountDeletionChargeback },
  { code: 'held_payouts', message: 'Held funds and payout holds must be resolved.', check: async (client, id) =>
    (await payout.hasOpenAccountDeletionPayoutHold(client, id)) ||
    (await sellerHeldFunds.hasAccountDeletionHeldFunds(client, id)) },
  { code: 'unpaid_payouts', message: 'Initiated or failed seller payouts must be paid or resolved.', check: sellerPayouts.hasUnpaidAccountDeletionPayout },
]);

function assertUuid(value, field) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new ValidationError(`${field} must be a valid UUID.`);
  }
}

function blockersError(blockers) {
  const error = new ValidationError('Account deletion is blocked until the listed obligations are resolved.');
  error.blockers = blockers;
  return error;
}

/** FR-88: collect every exact open-obligation blocker in one caller transaction. */
async function getBlockers(client, userId) {
  const blockers = [];
  for (const blocker of BLOCKERS) {
    if (await blocker.check(client, userId)) {
      blockers.push({ code: blocker.code, message: blocker.message });
    }
  }
  return blockers;
}

function assertNonStaffAccount(user) {
  if (user.role === 'admin') {
    throw new ValidationError('Admin accounts cannot be deleted through this flow; the last remaining Admin is protected.');
  }
  if (user.role === 'moderator') {
    throw new ValidationError('Moderator accounts cannot be deleted through this flow.');
  }
}

function requestShape(row) {
  if (!row) return null;
  return {
    status: row.status,
    requestedAt: row.requestedAt ?? row.requested_at,
    reviewedAt: row.reviewedAt ?? row.reviewed_at ?? null,
    reviewNote: row.reviewNote ?? row.review_note ?? null,
  };
}

/** FR-88: create an owner-only deletion request after current-password verification. */
async function createDeletionRequest(userId, { password, reason }) {
  await users.verifyAccountDeletionPassword(userId, password);
  try {
    return await db.withTransaction(async (client) => {
      const user = await users.lockAccountDeletionUser(client, userId);
      assertNonStaffAccount(user);
      const { rows: pending } = await client.query(
        `SELECT id FROM account_deletion_requests
         WHERE user_id = $1::uuid AND status = 'pending'
         LIMIT 1 FOR UPDATE`,
        [userId]
      );
      if (pending.length) throw new ConflictError('An account deletion request is already pending.');

      const blockers = await getBlockers(client, userId);
      if (blockers.length) throw blockersError(blockers);

      const { rows } = await client.query(
        `INSERT INTO account_deletion_requests (user_id, status, reason)
         VALUES ($1::uuid, 'pending', $2::text)
         RETURNING status, requested_at AS "requestedAt", reviewed_at AS "reviewedAt",
                   review_note AS "reviewNote"`,
        [userId, reason]
      );
      return requestShape(rows[0]);
    });
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'account_deletion_requests_one_pending_per_user_idx') {
      throw new ConflictError('An account deletion request is already pending.');
    }
    throw error;
  }
}

/** FR-88: return only the authenticated user's latest request. */
async function getOwnDeletionRequest(userId) {
  const { rows } = await db.read(
    `SELECT status, requested_at AS "requestedAt", reviewed_at AS "reviewedAt",
            review_note AS "reviewNote"
     FROM account_deletion_requests
     WHERE user_id = $1::uuid
     ORDER BY requested_at DESC, id DESC
     LIMIT 1`,
    [userId]
  );
  return requestShape(rows[0]);
}

/** FR-88: cancel only the authenticated user's latest pending request. */
async function cancelOwnDeletionRequest(userId) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, status FROM account_deletion_requests
       WHERE user_id = $1::uuid
       ORDER BY requested_at DESC, id DESC
       LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (!rows[0]) throw new NotFoundError('pending account deletion request', userId);
    if (rows[0].status !== 'pending') {
      throw new ConflictError('Only a pending account deletion request can be cancelled.');
    }
    const { rows: cancelled } = await client.query(
      `UPDATE account_deletion_requests
       SET status = 'cancelled', cancelled_at = now()
       WHERE id = $1::uuid AND status = 'pending'
       RETURNING status, requested_at AS "requestedAt", reviewed_at AS "reviewedAt",
                 review_note AS "reviewNote"`,
      [rows[0].id]
    );
    return requestShape(cancelled[0]);
  });
}

/**
 * FR-88: the Admin queue is a bounded cross-module view; EXISTS subqueries keep
 * current blockers in the same round trip without reading unrelated profile data.
 */
async function listAdminDeletionRequests(status = 'pending') {
  if (!REQUEST_STATUSES.has(status)) throw new ValidationError('status is not an account-deletion request status.');
  const selectedStatus = status === 'all' ? null : status;
  const { rows } = await db.read(
    `SELECT request.id,
            request.status,
            request.user_id AS "userId",
            account.full_name AS "userName",
            city.name AS city,
            account.role,
            request.requested_at AS "requestedAt",
            request.reason,
            blocker_set.blockers
     FROM account_deletion_requests request
     JOIN users account ON account.id = request.user_id
     LEFT JOIN cities city ON city.id = account.city_id
     LEFT JOIN LATERAL (
       SELECT coalesce(
         jsonb_agg(candidate.blocker ORDER BY candidate.ordinal)
           FILTER (WHERE candidate.blocker IS NOT NULL),
         '[]'::jsonb
       ) AS blockers
       FROM (VALUES
         (1, CASE WHEN EXISTS (
           SELECT 1 FROM orders order_row
           WHERE (order_row.buyer_id = request.user_id OR order_row.seller_id = request.user_id)
             AND order_row.status NOT IN ('completed'::order_status, 'cancelled'::order_status)
         ) THEN jsonb_build_object('code', 'open_orders', 'message', 'Orders must be completed or cancelled.') END),
         (2, CASE WHEN EXISTS (
           SELECT 1 FROM reservations reservation
           WHERE (reservation.buyer_id = request.user_id OR reservation.seller_id = request.user_id)
             AND reservation.status = 'active' AND reservation.paid_at IS NULL
         ) THEN jsonb_build_object('code', 'unpaid_reservations', 'message', 'Unpaid reservations must be resolved.') END),
         (3, CASE WHEN EXISTS (
           SELECT 1 FROM disputes dispute JOIN orders order_row ON order_row.id = dispute.order_id
           WHERE (order_row.buyer_id = request.user_id OR order_row.seller_id = request.user_id)
             AND dispute.status IN ('open', 'seller_responded')
         ) THEN jsonb_build_object('code', 'open_disputes', 'message', 'Open disputes must be resolved.') END),
         (4, CASE WHEN EXISTS (
           SELECT 1 FROM return_requests return_request JOIN orders order_row ON order_row.id = return_request.order_id
           WHERE (order_row.buyer_id = request.user_id OR order_row.seller_id = request.user_id)
             AND return_request.status IN ('requested', 'seller_responded')
         ) THEN jsonb_build_object('code', 'open_returns', 'message', 'Open return requests must be resolved.') END),
         (5, CASE WHEN EXISTS (
           SELECT 1 FROM chargebacks chargeback JOIN orders order_row ON order_row.id = chargeback.order_id
           WHERE (order_row.buyer_id = request.user_id OR order_row.seller_id = request.user_id)
             AND chargeback.status = 'open'
         ) THEN jsonb_build_object('code', 'open_chargebacks', 'message', 'Open chargebacks must be resolved.') END),
         (6, CASE WHEN EXISTS (
           SELECT 1 FROM payout_holds hold JOIN orders order_row ON order_row.id = hold.order_id
           WHERE order_row.seller_id = request.user_id AND hold.state IN ('held', 'paused_for_dispute')
         ) OR EXISTS (
           SELECT 1 FROM seller_held_funds held WHERE held.seller_id = request.user_id AND held.state = 'held'
         ) THEN jsonb_build_object('code', 'held_payouts', 'message', 'Held funds and payout holds must be resolved.') END),
         (7, CASE WHEN EXISTS (
           SELECT 1 FROM seller_payouts payout
           WHERE payout.seller_id = request.user_id AND payout.status <> 'paid'
         ) THEN jsonb_build_object('code', 'unpaid_payouts', 'message', 'Initiated or failed seller payouts must be paid or resolved.') END)
       ) AS candidate(ordinal, blocker)
     ) blocker_set ON TRUE
     WHERE ($1::text IS NULL OR request.status = $1::text)
     ORDER BY request.requested_at ASC, request.id ASC
     LIMIT 100`,
    [selectedStatus]
  );
  return { requests: rows };
}

async function lockPendingRequest(client, requestId) {
  assertUuid(requestId, 'requestId');
  const { rows } = await client.query(
    `SELECT id, user_id, status FROM account_deletion_requests
     WHERE id = $1::uuid FOR UPDATE`,
    [requestId]
  );
  if (!rows[0]) throw new NotFoundError('account deletion request', requestId);
  if (rows[0].status !== 'pending') throw new ConflictError('This account deletion request is no longer pending.');
  return rows[0];
}

/** FR-88: anonymize only after a same-transaction blocker recheck. */
async function approveDeletionRequest(requestId, adminId) {
  assertUuid(requestId, 'requestId');
  const passwordHash = await hashPassword(randomBytes(64).toString('base64url'));
  return db.withTransaction(async (client) => {
    const request = await lockPendingRequest(client, requestId);
    const user = await users.lockAccountDeletionUser(client, request.user_id);
    assertNonStaffAccount(user);
    if (user.role === 'admin') {
      const { rows: admins } = await client.query(
        `SELECT count(*)::int AS count FROM users
         WHERE role = 'admin'::user_role AND is_suspended = FALSE AND deleted_at IS NULL`
      );
      if (admins[0].count <= 1) {
        throw new ValidationError('The last remaining Admin account cannot be deleted.');
      }
    }
    const blockers = await getBlockers(client, user.id);
    if (blockers.length) throw blockersError(blockers);

    let phone;
    do {
      const { rows } = await client.query(
        `SELECT 'd' || lpad(nextval('account_deletion_phone_placeholder_seq')::text, 19, '0') AS phone`
      );
      phone = rows[0].phone;
    } while ((await client.query('SELECT 1 FROM users WHERE phone = $1::varchar LIMIT 1', [phone])).rows.length);

    await users.anonymizeAccountUser(client, user.id, { phone, passwordHash });
    await reservations.redactBuyerReservationAddressesForAccountDeletion(client, user.id);
    await orders.redactBuyerOrderAddressesForAccountDeletion(client, user.id);
    await discovery.deleteUserFavoritesForAccountDeletion(client, user.id);
    await notifications.deleteUserNotificationsForAccountDeletion(client, user.id);
    await listings.archiveAccountSellerListings(client, user.id);

    const { rows } = await client.query(
      `UPDATE account_deletion_requests
       SET status = 'approved', reviewed_by = $2::uuid, reviewed_at = now()
       WHERE id = $1::uuid AND status = 'pending'
       RETURNING id, status, reviewed_at AS "reviewedAt", review_note AS "reviewNote"`,
      [request.id, adminId]
    );
    return rows[0];
  });
}

/** FR-88: reject with a required reviewer note; the user's account remains active. */
async function rejectDeletionRequest(requestId, adminId, reviewNote) {
  assertUuid(requestId, 'requestId');
  const note = typeof reviewNote === 'string' ? reviewNote.trim() : '';
  if (!note || note.length > 500) throw new ValidationError('A rejection reviewNote between 1 and 500 characters is required.');
  return db.withTransaction(async (client) => {
    const request = await lockPendingRequest(client, requestId);
    const { rows } = await client.query(
      `UPDATE account_deletion_requests
       SET status = 'rejected', review_note = $2::text,
           reviewed_by = $3::uuid, reviewed_at = now()
       WHERE id = $1::uuid AND status = 'pending'
       RETURNING id, status, reviewed_at AS "reviewedAt", review_note AS "reviewNote"`,
      [request.id, note, adminId]
    );
    return rows[0];
  });
}

module.exports = {
  createDeletionRequest,
  getOwnDeletionRequest,
  cancelOwnDeletionRequest,
  listAdminDeletionRequests,
  approveDeletionRequest,
  rejectDeletionRequest,
  getBlockers,
};
