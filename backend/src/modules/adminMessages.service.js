/**
 * FR-28: Admin/team messaging and announcements.
 * Owns: admin_message_threads, admin_messages, admin_announcements,
 * admin_announcement_recipients, admin_message_email_throttles.
 */

const db = require('../db.service');
const users = require('./users.service');
const orders = require('./orders.service');
const moneyAudit = require('./moneyAudit.service');
const queue = require('../lib/queue');
const events = require('../lib/events');
const { ValidationError, ForbiddenError, NotFoundError } = require('../lib/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AUDIENCES = new Set(['all_sellers', 'all_buyers', 'all_users']);
const CATEGORIES = new Set(['service', 'promotion']);
const MESSAGE_LENGTH = 2000;
const SUBJECT_LENGTH = 120;
const PAGE_SIZE = 100;

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new ValidationError(`${label} must be a valid UUID.`);
  }
}

function textValue(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > maxLength) {
    throw new ValidationError(`${label} must contain 1 to ${maxLength} characters.`);
  }
  return value.trim();
}

function assertCategory(category) {
  if (!CATEGORIES.has(category)) throw new ValidationError('category must be service or promotion.');
}

function assertAudience(audience) {
  if (!AUDIENCES.has(audience)) {
    throw new ValidationError('audience must be all_sellers, all_buyers, or all_users.');
  }
}

function optionalOrderId(orderId) {
  if (orderId === undefined || orderId === null || orderId === '') return null;
  assertUuid(orderId, 'orderId');
  return orderId;
}

function auditMetadata({ type, category, recipientCount, recipientUserId, audience, messageId, threadId, announcementId }) {
  return {
    type,
    category,
    recipientCount,
    ...(recipientUserId ? { recipientUserId } : {}),
    ...(audience ? { audience } : {}),
    ...(messageId ? { messageId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(announcementId ? { announcementId } : {}),
  };
}

async function auditDirectMessage(client, { actorId, recipientUserId, category, messageId, threadId, orderId }) {
  await moneyAudit.recordMoneyAuditEvent(client, {
    actorId,
    action: 'admin_message_sent',
    orderId,
    metadata: auditMetadata({
      type: 'direct',
      category,
      recipientCount: 1,
      recipientUserId,
      messageId,
      threadId,
    }),
  });
}

async function queueDirectEmailCheck(client, threadId, messageId) {
  await queue.enqueue(queue.QUEUES.NOTIFICATIONS, {
    eventName: events.ADMIN_MESSAGE_EMAIL_CHECK,
    payload: { threadId, messageId },
  }, {
    idempotencyKey: `admin-message-email-check:${messageId}`,
    orderingKey: `admin-message-email:${threadId}`,
    transaction: client,
    startAfter: '15 minutes',
  });
}

function audienceRoleClause() {
  return `(
    ($1 = 'all_users' AND u.role IN ('buyer', 'seller'))
    OR ($1 = 'all_sellers' AND u.role = 'seller')
    OR ($1 = 'all_buyers' AND u.role = 'buyer')
  )`;
}

/** FR-28: search active buyer/seller recipients without returning contact details. */
async function searchRecipients(query) {
  return users.searchAdminMessageRecipients(query);
}

/** FR-28: count eligible recipients before the Admin confirms a broadcast. */
async function getAnnouncementRecipientCount(audience, category) {
  assertAudience(audience);
  assertCategory(category);
  // cross-module read: users (owned by users.service.js), to count eligible broadcast recipients.
  const { rows } = await db.query(
    `SELECT count(*)::int AS count
     FROM users u
     WHERE ${audienceRoleClause()}
       AND u.is_suspended = false AND u.deleted_at IS NULL
       AND ($2::text = 'service' OR u.marketing_opt_in = true)`,
    [audience, category]
  );
  return { audience, category, recipientCount: rows[0].count };
}

/** FR-28: start one Admin-to-user thread and persist its first plain-text message. */
async function sendDirectMessage(adminId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('A direct-message object is required.');
  }
  assertUuid(input.recipientId, 'recipientId');
  assertCategory(input.category);
  const subject = textValue(input.subject, 'subject', SUBJECT_LENGTH);
  const body = textValue(input.body, 'body', MESSAGE_LENGTH);
  const orderId = optionalOrderId(input.orderId);

  return db.withTransaction(async (client) => {
    const recipient = await users.getAdminMessageRecipient(client, input.recipientId);
    if (!recipient) throw new NotFoundError('active messaging recipient', input.recipientId);
    if (input.category === 'promotion' && !recipient.marketing_opt_in) {
      throw new ForbiddenError('This user has not opted in to promotional messages.');
    }
    if (orderId && !await orders.getAdminContactContext(client, orderId, recipient.id)) {
      throw new ForbiddenError('The referenced order does not belong to this user.');
    }

    const { rows: threadRows } = await client.query(
      `INSERT INTO admin_message_threads (user_id, admin_id, category, order_id, subject)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, admin_id, category, order_id, subject, created_at, updated_at`,
      [recipient.id, adminId, input.category, orderId, subject]
    );
    const thread = threadRows[0];
    const { rows: messageRows } = await client.query(
      `INSERT INTO admin_messages (thread_id, sender_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, thread_id, sender_id, body, read_at, created_at`,
      [thread.id, adminId, body]
    );
    await client.query(
      'UPDATE admin_message_threads SET updated_at = now() WHERE id = $1',
      [thread.id]
    );
    await auditDirectMessage(client, {
      actorId: adminId,
      recipientUserId: recipient.id,
      category: input.category,
      messageId: messageRows[0].id,
      threadId: thread.id,
      orderId,
    });
    await queueDirectEmailCheck(client, thread.id, messageRows[0].id);
    return { ...thread, message: messageRows[0] };
  });
}

/** FR-28: send a plain-text reply in a direct Admin support thread. */
async function sendThreadReply(threadId, senderId, body, isAdmin) {
  assertUuid(threadId, 'threadId');
  const normalizedBody = textValue(body, 'body', MESSAGE_LENGTH);

  return db.withTransaction(async (client) => {
    const { rows: threadRows } = await client.query(
      `SELECT id, user_id, admin_id, category, order_id
       FROM admin_message_threads
       WHERE id = $1 AND ($3::boolean OR user_id = $2)
       FOR UPDATE`,
      [threadId, senderId, isAdmin]
    );
    const thread = threadRows[0];
    if (!thread) throw new NotFoundError('direct message thread', threadId);

    let recipientUserId;
    if (isAdmin) {
      const recipient = await users.getAdminMessageRecipient(client, thread.user_id);
      if (!recipient) throw new NotFoundError('active messaging recipient', thread.user_id);
      if (thread.category === 'promotion' && !recipient.marketing_opt_in) {
        throw new ForbiddenError('This user has not opted in to promotional messages.');
      }
      recipientUserId = recipient.id;
    } else {
      const assignedAdmin = await users.getActiveAdminMessageParticipant(client, thread.admin_id);
      if (!assignedAdmin) throw new ForbiddenError('The assigned support Admin is unavailable.');
      recipientUserId = assignedAdmin.id;
    }

    const { rows: messageRows } = await client.query(
      `INSERT INTO admin_messages (thread_id, sender_id, body)
       VALUES ($1, $2, $3)
       RETURNING id, thread_id, sender_id, body, read_at, created_at`,
      [thread.id, senderId, normalizedBody]
    );
    await client.query(
      `UPDATE admin_message_threads
       SET updated_at = now(), archived_at = NULL, archived_by = NULL
       WHERE id = $1`,
      [thread.id]
    );
    await auditDirectMessage(client, {
      actorId: senderId,
      recipientUserId,
      category: thread.category,
      messageId: messageRows[0].id,
      threadId: thread.id,
      orderId: thread.order_id,
    });
    await queueDirectEmailCheck(client, thread.id, messageRows[0].id);
    return messageRows[0];
  });
}

/** FR-28: create an in-app-only announcement for the selected group. */
async function sendAnnouncement(adminId, sessionId, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('An announcement object is required.');
  }
  assertAudience(input.audience);
  assertCategory(input.category);
  const subject = textValue(input.subject, 'subject', SUBJECT_LENGTH);
  const body = textValue(input.body, 'body', MESSAGE_LENGTH);
  if (typeof input.stepUpGrant !== 'string') {
    throw new ForbiddenError('A fresh message.broadcast step-up grant is required.', 'step_up_required');
  }

  return db.withTransaction(async (client) => {
    const { rows: announcementRows } = await client.query(
      `INSERT INTO admin_announcements (admin_id, audience, category, subject, body)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [adminId, input.audience, input.category, subject, body]
    );
    const announcementId = announcementRows[0].id;
    // cross-module read: users (owned by users.service.js), to snapshot the eligible broadcast recipients.
    const recipients = await client.query(
      `INSERT INTO admin_announcement_recipients (announcement_id, user_id)
       SELECT $2, u.id FROM users u
       WHERE ${audienceRoleClause()}
         AND u.is_suspended = false AND u.deleted_at IS NULL
         AND ($3::text = 'service' OR u.marketing_opt_in = true)`,
      [input.audience, announcementId, input.category]
    );
    if (recipients.rowCount === 0) {
      throw new ValidationError('There are no eligible recipients for this announcement.');
    }

    await users.consumeStepUpGrantWithClient(
      client, adminId, sessionId, 'message.broadcast', input.stepUpGrant
    );
    await client.query(
      'UPDATE admin_announcements SET recipient_count = $2 WHERE id = $1',
      [announcementId, recipients.rowCount]
    );
    await moneyAudit.recordMoneyAuditEvent(client, {
      actorId: adminId,
      action: 'admin_message_sent',
      metadata: auditMetadata({
        type: 'announcement',
        category: input.category,
        recipientCount: recipients.rowCount,
        audience: input.audience,
        announcementId,
      }),
    });
    return {
      announcementId,
      audience: input.audience,
      category: input.category,
      subject,
      recipientCount: recipients.rowCount,
    };
  });
}

/** FR-28: list the authenticated user's direct threads and announcement cards. */
async function getTeamInbox(userId) {
  const [threadResult, announcementResult, unreadResult] = await Promise.all([
    db.query(
      `SELECT t.id, t.subject, t.category, t.order_id AS "orderId",
              t.admin_id AS "adminId", t.created_at AS "createdAt",
              t.updated_at AS "updatedAt", last_message.body AS "lastMessageBody",
              last_message.created_at AS "lastMessageAt",
              unread.unread_count AS "unreadCount"
       FROM admin_message_threads t
       LEFT JOIN LATERAL (
         SELECT m.body, m.created_at
         FROM admin_messages m
         WHERE m.thread_id = t.id
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1
       ) last_message ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS unread_count
         FROM admin_messages m
         WHERE m.thread_id = t.id AND m.sender_id <> $1 AND m.read_at IS NULL
       ) unread ON true
       WHERE t.user_id = $1
       ORDER BY t.updated_at DESC, t.id DESC
       LIMIT $2`,
      [userId, PAGE_SIZE]
    ),
    db.query(
      `SELECT a.id, a.audience, a.category, a.subject, a.body,
              a.recipient_count AS "recipientCount", a.created_at AS "createdAt",
              r.read_at AS "readAt"
       FROM admin_announcement_recipients r
       JOIN admin_announcements a ON a.id = r.announcement_id
       WHERE r.user_id = $1
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $2`,
      [userId, PAGE_SIZE]
    ),
    db.query(
      `SELECT
         (SELECT count(*)::int
          FROM admin_messages m
          JOIN admin_message_threads t ON t.id = m.thread_id
          WHERE t.user_id = $1 AND m.sender_id <> $1 AND m.read_at IS NULL)
         + (SELECT count(*)::int
            FROM admin_announcement_recipients r
            WHERE r.user_id = $1 AND r.read_at IS NULL) AS count`,
      [userId]
    ),
  ]);
  return {
    threads: threadResult.rows,
    announcements: announcementResult.rows,
    unreadCount: unreadResult.rows[0].count,
  };
}

/** FR-28: read a direct thread only for its recipient and mark incoming messages read. */
async function getTeamThread(threadId, userId) {
  assertUuid(threadId, 'threadId');
  return db.withTransaction(async (client) => {
    const { rows: threadRows } = await client.query(
      `SELECT id, user_id AS "userId", admin_id AS "adminId", category,
              order_id AS "orderId", subject, created_at AS "createdAt"
       FROM admin_message_threads
       WHERE id = $1 AND user_id = $2`,
      [threadId, userId]
    );
    const thread = threadRows[0];
    if (!thread) throw new NotFoundError('direct message thread', threadId);
    await client.query(
      `UPDATE admin_messages SET read_at = now()
       WHERE thread_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
      [threadId, userId]
    );
    // cross-module read: users (owned by users.service.js), to label Admin-authored thread messages.
    const { rows: messages } = await client.query(
      `SELECT m.id, m.sender_id AS "senderId", sender.role AS "senderRole",
              m.body, m.created_at AS "createdAt", m.read_at AS "readAt"
       FROM admin_messages m
       JOIN users sender ON sender.id = m.sender_id
       WHERE m.thread_id = $1
       ORDER BY m.created_at, m.id`,
      [threadId]
    );
    return { thread, messages };
  });
}

/** FR-28: let only the announcement's snapshotted recipient mark its card read. */
async function markAnnouncementRead(announcementId, userId) {
  assertUuid(announcementId, 'announcementId');
  const { rowCount } = await db.query(
    `UPDATE admin_announcement_recipients
     SET read_at = COALESCE(read_at, now())
     WHERE announcement_id = $1 AND user_id = $2`,
    [announcementId, userId]
  );
  if (!rowCount) throw new NotFoundError('announcement', announcementId);
  return { read: true };
}

/** FR-28: create or reuse the recipient's direct support thread with the announcement's Admin. */
async function openAnnouncementSupportThread(announcementId, userId) {
  assertUuid(announcementId, 'announcementId');
  return db.withTransaction(async (client) => {
    const user = await users.getAdminMessageRecipient(client, userId);
    if (!user) throw new NotFoundError('active messaging recipient', userId);
    const { rows: announcementRows } = await client.query(
      `SELECT a.id, a.admin_id, a.subject
       FROM admin_announcements a
       JOIN admin_announcement_recipients r ON r.announcement_id = a.id
       WHERE a.id = $1 AND r.user_id = $2
       FOR SHARE OF a`,
      [announcementId, userId]
    );
    const announcement = announcementRows[0];
    if (!announcement) throw new NotFoundError('announcement', announcementId);
    const admin = await users.getActiveAdminMessageParticipant(client, announcement.admin_id);
    if (!admin) throw new ForbiddenError('The assigned support Admin is unavailable.');
    const subject = Array.from(`Support: ${announcement.subject}`).slice(0, SUBJECT_LENGTH).join('');
    const { rows: inserted } = await client.query(
      `INSERT INTO admin_message_threads
         (user_id, admin_id, category, support_announcement_id, subject)
       VALUES ($1, $2, 'service', $3, $4)
       ON CONFLICT (support_announcement_id, user_id)
         WHERE support_announcement_id IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [userId, admin.id, announcement.id, subject]
    );
    if (inserted[0]) return { threadId: inserted[0].id };
    const { rows: existing } = await client.query(
      `SELECT id AS "threadId" FROM admin_message_threads
       WHERE support_announcement_id = $1 AND user_id = $2`,
      [announcement.id, userId]
    );
    if (!existing[0]) throw new NotFoundError('support thread', announcement.id);
    return existing[0];
  });
}

/** FR-28: list Admin threads and announcements without including recipient contact details. */
async function getAdminInbox({ includeArchived = false } = {}) {
  const [threadResult, announcementResult] = await Promise.all([
    db.query(
      `SELECT t.id, t.user_id AS "userId",
              CASE WHEN u.role = 'seller' THEN COALESCE(NULLIF(btrim(sp.display_alias), ''), u.full_name)
                   ELSE u.full_name END AS "recipientName",
              u.role AS "recipientRole", t.admin_id AS "adminId", t.category,
              t.order_id AS "orderId", t.subject, t.archived_at AS "archivedAt",
              t.created_at AS "createdAt", t.updated_at AS "updatedAt",
              last_message.body AS "lastMessageBody",
              last_message.created_at AS "lastMessageAt",
              unread.unread_count AS "unreadCount"
       FROM admin_message_threads t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN seller_profiles sp ON sp.user_id = u.id
       LEFT JOIN LATERAL (
         SELECT m.body, m.created_at
         FROM admin_messages m
         WHERE m.thread_id = t.id
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 1
       ) last_message ON true
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS unread_count
         FROM admin_messages m
         WHERE m.thread_id = t.id AND m.sender_id = t.user_id AND m.read_at IS NULL
       ) unread ON true
       WHERE ($1::boolean OR t.archived_at IS NULL)
       ORDER BY t.updated_at DESC, t.id DESC
       LIMIT $2`,
      [includeArchived, PAGE_SIZE]
    ),
    db.query(
      `SELECT id, admin_id AS "adminId", audience, category, subject,
              recipient_count AS "recipientCount", created_at AS "createdAt"
       FROM admin_announcements
       ORDER BY created_at DESC, id DESC
       LIMIT $1`,
      [PAGE_SIZE]
    ),
  ]);
  return { threads: threadResult.rows, announcements: announcementResult.rows };
}

/** FR-28: read an Admin thread and mark messages from the other participant read. */
async function getAdminThread(threadId, adminId) {
  assertUuid(threadId, 'threadId');
  return db.withTransaction(async (client) => {
    const { rows: threadRows } = await client.query(
      `SELECT id, user_id AS "userId", admin_id AS "adminId", category,
              order_id AS "orderId", subject, archived_at AS "archivedAt",
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM admin_message_threads WHERE id = $1`,
      [threadId]
    );
    const thread = threadRows[0];
    if (!thread) throw new NotFoundError('direct message thread', threadId);
    const recipient = await users.getAdminMessageRecipient(client, thread.userId);
    thread.recipientName = recipient?.display_name || 'Account unavailable';
    thread.recipientRole = recipient?.role || null;
    await client.query(
      `UPDATE admin_messages SET read_at = now()
       WHERE thread_id = $1 AND sender_id = $2 AND read_at IS NULL`,
      [threadId, thread.userId]
    );
    // cross-module read: users (owned by users.service.js), to label the thread's message senders.
    const { rows: messages } = await client.query(
      `SELECT m.id, m.sender_id AS "senderId", sender.role AS "senderRole",
              m.body, m.created_at AS "createdAt", m.read_at AS "readAt"
       FROM admin_messages m
       JOIN users sender ON sender.id = m.sender_id
       WHERE m.thread_id = $1
       ORDER BY m.created_at, m.id`,
      [threadId]
    );
    return { thread, messages };
  });
}

/** FR-28: view one immutable Admin announcement. */
async function getAdminAnnouncement(announcementId) {
  assertUuid(announcementId, 'announcementId');
  const { rows } = await db.query(
    `SELECT id, admin_id AS "adminId", audience, category, subject, body,
            recipient_count AS "recipientCount", created_at AS "createdAt"
     FROM admin_announcements WHERE id = $1`,
    [announcementId]
  );
  if (!rows[0]) throw new NotFoundError('announcement', announcementId);
  return rows[0];
}

/** FR-28: archive an Admin direct thread without deleting its history. */
async function archiveAdminThread(threadId, adminId) {
  assertUuid(threadId, 'threadId');
  const { rows } = await db.query(
    `UPDATE admin_message_threads
     SET archived_at = COALESCE(archived_at, now()), archived_by = COALESCE(archived_by, $2)
     WHERE id = $1
     RETURNING id, archived_at AS "archivedAt"`,
    [threadId, adminId]
  );
  if (!rows[0]) throw new NotFoundError('direct message thread', threadId);
  return rows[0];
}

module.exports = {
  searchRecipients,
  getAnnouncementRecipientCount,
  sendDirectMessage,
  sendThreadReply,
  sendAnnouncement,
  getTeamInbox,
  getTeamThread,
  markAnnouncementRead,
  openAnnouncementSupportThread,
  getAdminInbox,
  getAdminThread,
  getAdminAnnouncement,
  archiveAdminThread,
};
