const crypto = require('node:crypto');
const { createClient } = require('redis');
const { getSharedRedisClient, setSharedRedisClient } = require('../../src/lib/redis');
const originalRedisClient = getSharedRedisClient();
const {
  authHeader,
  cleanupHarness,
  createHarness,
  db,
  getApp,
  request,
  restoreHandoverTestEnvironment,
} = require('./delivery-handover.helpers');
const { signAccessToken } = require('../../src/lib/jwt');
const queue = require('../../src/lib/queue');
const events = require('../../src/lib/events');
const notifications = require('../../src/modules/notifications.service');
const { decryptEmailPayload } = require('../../src/lib/emailQueuePayload');
const nextTestPhone = require('../helpers/testPhone');

const JWT_SECRET = 'delivery-handover-integration-secret';
const EMAIL_SECRET = 'admin-messages-integration-email-encryption-secret';
let harness;
let outsiderId;
let adminSessionId;
let threadId;
let burstThreadId;
let messageId;
let announcementIds = [];
let originalEmailSecret;
let redisClient;

function accountHash(userId) {
  return crypto.createHmac('sha256', JWT_SECRET).update(`user:${userId}`).digest('hex');
}

function accountLimiterKeys(userId) {
  const hash = accountHash(userId);
  return [
    `pm:rl:{teamInbox}:account:${hash}:tenMinutes`,
    `pm:rl:{message}:account:${hash}:minute`,
    `pm:rl:{message}:account:${hash}:hour`,
    `pm:rl:{marketingOptIn}:account:${hash}:hour`,
    `pm:rl:{adminOps}:account:${hash}`,
  ];
}

function adminAuthorization(sessionId) {
  return `Bearer ${signAccessToken(harness.adminId, {
    secret: JWT_SECRET,
    sessionId,
  })}`;
}

async function createAdminSession() {
  const sessionId = crypto.randomUUID();
  await db.query(
    `INSERT INTO auth_sessions (id, family_id, user_id, refresh_token_hash, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '1 hour', now() + interval '1 day')`,
    [
      sessionId,
      crypto.randomUUID(),
      harness.adminId,
      crypto.createHash('sha256').update(crypto.randomUUID()).digest('hex'),
    ]
  );
  return sessionId;
}

async function insertBroadcastGrant() {
  const grant = crypto.randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO step_up_grants (token_hash, user_id, session_id, action, expires_at)
     VALUES ($1, $2, $3, 'message.broadcast', now() + interval '5 minutes')`,
    [
      crypto.createHash('sha256').update(grant).digest('hex'),
      harness.adminId,
      adminSessionId,
    ]
  );
  return grant;
}

async function cleanupMessages() {
  const ids = [threadId, burstThreadId].filter(Boolean);
  const announcements = announcementIds;
  await db.query(
    `DELETE FROM pgboss.job
     WHERE data->'payload'->>'threadId' = ANY($1::text[])
        OR data->'payload'->>'announcementId' = ANY($2::text[])`,
    [ids, announcements]
  );
  if (threadId && messageId) {
    const emailJobId = queue.deterministicJobId(
      queue.QUEUES.EMAIL,
      `admin-message-email:${threadId}:${messageId}`
    );
    await db.query('DELETE FROM pgboss.job WHERE id = $1 AND name = $2', [
      emailJobId,
      queue.QUEUES.EMAIL,
    ]);
  }
  await db.query(
    `DELETE FROM admin_message_threads
     WHERE id = ANY($1::uuid[]) OR admin_id = $2 OR user_id = $3`,
    [ids, harness.adminId, harness.fixture.userId]
  );
  await db.query('DELETE FROM admin_announcements WHERE admin_id = $1', [harness.adminId]);
  await db.query('DELETE FROM step_up_grants WHERE user_id = $1', [harness.adminId]);
  if (adminSessionId) await db.query('DELETE FROM auth_sessions WHERE id = $1', [adminSessionId]);
}

describe('FR-28 Admin direct messages and announcements', () => {
  beforeAll(async () => {
    const redisUrl = process.env.TEST_REDIS_URL;
    if (!redisUrl) throw new Error('TEST_REDIS_URL is required for Admin message limiter integration tests.');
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
    outsiderId = await db.query(
      `INSERT INTO users (full_name, phone, password_hash, city_id, role)
       VALUES ($1, $2, 'fixture-hash', $3, 'buyer') RETURNING id`,
      [`Admin message outsider ${crypto.randomUUID()}`, nextTestPhone(), harness.fixture.cityId]
    ).then(({ rows }) => rows[0].id);
    harness.extraUserIds.push(outsiderId);
    await db.query(
      `UPDATE users SET email = $2, marketing_opt_in = false WHERE id = $1`,
      [harness.fixture.userId, `message-seller-${harness.fixture.suffix}@example.test`]
    );
    await db.query(
      `UPDATE users SET email = $2, marketing_opt_in = true WHERE id = $1`,
      [harness.unrelatedBuyerId, `message-buyer-${harness.fixture.suffix}@example.test`]
    );
    await db.query("UPDATE users SET email = $2 WHERE id = $1", [
      harness.adminId,
      `message-admin-${harness.fixture.suffix}@example.test`,
    ]);
    adminSessionId = await createAdminSession();
    originalEmailSecret = process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
    process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = EMAIL_SECRET;
  });

  afterAll(async () => {
    try {
      if (harness) {
        await cleanupMessages();
        await cleanupHarness(harness);
      }
    } finally {
      if (redisClient?.isOpen) {
        if (harness) {
          await redisClient.del([
            ...accountLimiterKeys(harness.adminId),
            ...accountLimiterKeys(harness.fixture.userId),
            ...accountLimiterKeys(harness.unrelatedBuyerId),
            ...accountLimiterKeys(outsiderId),
          ]);
        }
        await redisClient.quit();
      }
      setSharedRedisClient(originalRedisClient);
      if (originalEmailSecret === undefined) delete process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
      else process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = originalEmailSecret;
      restoreHandoverTestEnvironment();
    }
  });

  test('FR-28: direct threads are private, support replies both ways, unread state updates, and only generic email is queued', async () => {
    const app = getApp();
    const adminToken = adminAuthorization(adminSessionId);
    const body = '<b>literal text</b>\nhttps://example.test/support';
    const search = await request(app)
      .post('/api/admin/messages/recipients/search')
      .set('Authorization', adminToken)
      .send({ query: harness.fixture.suffix });
    expect(search.status).toBe(200);
    expect(search.body.some((recipient) => recipient.userId === harness.fixture.userId)).toBe(true);
    expect(JSON.stringify(search.body)).not.toContain(`message-seller-${harness.fixture.suffix}@example.test`);

    const sent = await request(app)
      .post('/api/admin/messages/direct')
      .set('Authorization', adminToken)
      .send({
        recipientId: harness.fixture.userId,
        category: 'service',
        subject: 'Order support',
        body,
      });
    expect(sent.status).toBe(201);
    expect(sent.headers['cache-control']).toContain('no-store');
    threadId = sent.body.id;
    messageId = sent.body.message.id;
    expect(sent.body.message.body).toBe(body);

    const pendingEmailCheck = await db.query(
      `SELECT id FROM pgboss.job
       WHERE name = $1 AND data->>'eventName' = $2
         AND data->'payload'->>'threadId' = $3`,
      [queue.QUEUES.NOTIFICATIONS, events.ADMIN_MESSAGE_EMAIL_CHECK, threadId]
    );
    expect(pendingEmailCheck.rows).toHaveLength(1);

    await db.query('UPDATE admin_messages SET created_at = now() - interval \'16 minutes\' WHERE id = $1', [messageId]);
    await db.withTransaction(async (client) => {
      const transactionDb = {
        ...client,
        executeSql: (text, values) => client.query(text, values),
      };
      await notifications.processNotificationJob({
        eventName: events.ADMIN_MESSAGE_EMAIL_CHECK,
        payload: { threadId, messageId },
      }, transactionDb);
    });
    const emailJobId = queue.deterministicJobId(
      queue.QUEUES.EMAIL,
      `admin-message-email:${threadId}:${messageId}`
    );
    const { rows: emailJobs } = await db.query(
      'SELECT data FROM pgboss.job WHERE id = $1 AND name = $2',
      [emailJobId, queue.QUEUES.EMAIL]
    );
    expect(emailJobs).toHaveLength(1);
    const email = decryptEmailPayload(emailJobs[0].data.encryptedPayload, EMAIL_SECRET);
    expect(email.subject).toBe('You have a new message from Poshaak');
    expect(email.text).toContain(`/inbox/team/${threadId}`);
    expect(email.text).not.toContain(body);

    const recipientToken = authHeader(harness.fixture.userId);
    const inbox = await request(app).get('/api/team-messages/inbox').set('Authorization', recipientToken);
    expect(inbox.status).toBe(200);
    expect(inbox.body.unreadCount).toBe(1);
    expect(inbox.body.threads[0].lastMessageBody).toBe(body);
    expect(JSON.stringify(inbox.body)).not.toContain(`message-seller-${harness.fixture.suffix}@example.test`);

    const privateRead = await request(app)
      .get(`/api/team-messages/threads/${threadId}`)
      .set('Authorization', authHeader(outsiderId));
    expect(privateRead.status).toBe(404);
    const opened = await request(app)
      .get(`/api/team-messages/threads/${threadId}`)
      .set('Authorization', recipientToken);
    expect(opened.status).toBe(200);
    expect(opened.body.messages[0].body).toBe(body);
    const readInbox = await request(app).get('/api/team-messages/inbox').set('Authorization', recipientToken);
    expect(readInbox.body.unreadCount).toBe(0);

    const userReply = await request(app)
      .post(`/api/team-messages/threads/${threadId}/replies`)
      .set('Authorization', recipientToken)
      .send({ body: 'I need support with this order.' });
    expect(userReply.status).toBe(201);
    const unreadAdminInbox = await request(app)
      .get('/api/admin/messages')
      .set('Authorization', adminToken);
    expect(unreadAdminInbox.body.threads.find((item) => item.id === threadId).unreadCount).toBe(1);
    const adminRead = await request(app)
      .get(`/api/admin/messages/threads/${threadId}`)
      .set('Authorization', adminToken);
    expect(adminRead.status).toBe(200);
    expect(adminRead.body.messages.some((item) => item.body === 'I need support with this order.')).toBe(true);
    const adminReply = await request(app)
      .post(`/api/admin/messages/threads/${threadId}/replies`)
      .set('Authorization', adminToken)
      .send({ body: 'We will review the order.' });
    expect(adminReply.status).toBe(201);
    const readAdminInbox = await request(app)
      .get('/api/admin/messages')
      .set('Authorization', adminToken);
    expect(readAdminInbox.body.threads.find((item) => item.id === threadId).unreadCount).toBe(0);
    const audit = await db.query(
      `SELECT metadata FROM money_audit_events
       WHERE action = 'admin_message_sent' AND metadata->>'threadId' = $1`,
      [threadId]
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(audit.rows.map((row) => row.metadata))).not.toContain(body);
  });

  test('FR-28: service and promotion announcements snapshot the right audience and consume step-up once without email', async () => {
    const app = getApp();
    const adminToken = adminAuthorization(adminSessionId);
    const optedOut = await request(app)
      .patch('/api/users/me/marketing-opt-in')
      .set('Authorization', authHeader(harness.unrelatedBuyerId))
      .send({ marketingOptIn: false });
    expect(optedOut.status).toBe(200);
    expect(optedOut.body.marketingOptIn).toBe(false);
    const optedIn = await request(app)
      .patch('/api/users/me/marketing-opt-in')
      .set('Authorization', authHeader(harness.unrelatedBuyerId))
      .send({ marketingOptIn: true });
    expect(optedIn.body.marketingOptIn).toBe(true);
    const emailCountBefore = await db.query(
      'SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1',
      [queue.QUEUES.EMAIL]
    );

    const promotionGrant = await insertBroadcastGrant();
    const promotion = {
      audience: 'all_users',
      category: 'promotion',
      subject: 'Opt-in promotion',
      body: '<em>plain text offer</em>',
      stepUpGrant: promotionGrant,
    };
    const preview = await request(app)
      .get('/api/admin/messages/announcement-count')
      .query({ audience: promotion.audience, category: promotion.category })
      .set('Authorization', adminToken);
    expect(preview.status).toBe(200);
    const promotionSent = await request(app)
      .post('/api/admin/messages/announcements')
      .set('Authorization', adminToken)
      .send(promotion);
    expect(promotionSent.status).toBe(201);
    expect(promotionSent.body.recipientCount).toBe(preview.body.recipientCount);
    announcementIds.push(promotionSent.body.announcementId);
    const promotionRecipients = await db.query(
      'SELECT user_id FROM admin_announcement_recipients WHERE announcement_id = $1',
      [promotionSent.body.announcementId]
    );
    expect(promotionRecipients.rows.map((row) => row.user_id)).toContain(harness.unrelatedBuyerId);
    expect(promotionRecipients.rows.map((row) => row.user_id)).not.toContain(harness.fixture.userId);
    expect(promotionRecipients.rows.map((row) => row.user_id)).not.toContain(harness.adminId);
    const supportThread = await request(app)
      .post(`/api/team-messages/announcements/${promotionSent.body.announcementId}/support-thread`)
      .set('Authorization', authHeader(harness.unrelatedBuyerId))
      .send({});
    expect(supportThread.status).toBe(201);
    const assignedThread = await request(app)
      .get(`/api/admin/messages/threads/${supportThread.body.threadId}`)
      .set('Authorization', adminAuthorization(adminSessionId));
    expect(assignedThread.status).toBe(200);
    expect(assignedThread.body.thread.adminId).toBe(harness.adminId);

    const replayed = await request(app)
      .post('/api/admin/messages/announcements')
      .set('Authorization', adminToken)
      .send(promotion);
    expect(replayed.status).toBe(403);

    const serviceGrant = await insertBroadcastGrant();
    const service = await request(app)
      .post('/api/admin/messages/announcements')
      .set('Authorization', adminToken)
      .send({
        audience: 'all_users',
        category: 'service',
        subject: 'Service notice',
        body: 'A platform service notice.',
        stepUpGrant: serviceGrant,
      });
    expect(service.status).toBe(201);
    announcementIds.push(service.body.announcementId);
    const serviceRecipients = await db.query(
      'SELECT user_id FROM admin_announcement_recipients WHERE announcement_id = $1',
      [service.body.announcementId]
    );
    expect(serviceRecipients.rows.map((row) => row.user_id)).toContain(harness.fixture.userId);
    expect(serviceRecipients.rows.map((row) => row.user_id)).toContain(harness.unrelatedBuyerId);
    expect(service.body.recipientCount).toBe(serviceRecipients.rows.length);

    const inbox = await request(app)
      .get('/api/team-messages/inbox')
      .set('Authorization', authHeader(harness.fixture.userId));
    expect(inbox.body.announcements.some((item) =>
      item.id === service.body.announcementId && item.body === 'A platform service notice.'
    )).toBe(true);
    expect(inbox.body.announcements.some((item) => item.id === promotionSent.body.announcementId)).toBe(false);

    const emailCountAfter = await db.query(
      'SELECT count(*)::int AS count FROM pgboss.job WHERE name = $1',
      [queue.QUEUES.EMAIL]
    );
    expect(emailCountAfter.rows[0].count).toBe(emailCountBefore.rows[0].count);
    const audit = await db.query(
      `SELECT metadata FROM money_audit_events
       WHERE action = 'admin_message_sent'
         AND metadata->>'announcementId' = ANY($1::text[])`,
      [announcementIds]
    );
    expect(audit.rows).toHaveLength(2);
    expect(JSON.stringify(audit.rows.map((row) => row.metadata))).not.toContain('plain text offer');
  });

  test('FR-28: every non-admin role is denied access to Admin message routes', async () => {
    const app = getApp();
    for (const userId of [harness.fixture.userId, harness.unrelatedBuyerId, harness.moderatorId]) {
      const response = await request(app)
        .get('/api/admin/messages')
        .set('Authorization', authHeader(userId));
      expect(response.status).toBe(403);
    }
  });

  test('FR-28: inbox reads have a separate quota and the eleventh reply is rate limited', async () => {
    const app = getApp();
    const adminToken = adminAuthorization(adminSessionId);
    const sent = await request(app)
      .post('/api/admin/messages/direct')
      .set('Authorization', adminToken)
      .send({
        recipientId: outsiderId,
        category: 'service',
        subject: 'Rate limit test',
        body: 'A test message.',
      });
    expect(sent.status).toBe(201);
    burstThreadId = sent.body.id;

    const recipientToken = authHeader(outsiderId);
    for (let index = 0; index < 15; index += 1) {
      const inbox = await request(app)
        .get('/api/team-messages/inbox')
        .set('Authorization', recipientToken);
      expect(inbox.status).toBe(200);
    }

    for (let index = 0; index < 10; index += 1) {
      await request(app)
        .post(`/api/team-messages/threads/${burstThreadId}/replies`)
        .set('Authorization', recipientToken)
        .send({ body: `Reply ${index + 1}` })
        .expect(201);
    }
    await request(app)
      .post(`/api/team-messages/threads/${burstThreadId}/replies`)
      .set('Authorization', recipientToken)
      .send({ body: 'Reply 11' })
      .expect(429);
  }, 30000);
});
