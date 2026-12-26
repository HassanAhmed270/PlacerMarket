jest.mock('../../src/db.service', () => ({ query: jest.fn() }));
jest.mock('../../src/lib/queue', () => ({
  QUEUES: { NOTIFICATIONS: 'notifications', EMAIL: 'email' },
  enqueue: jest.fn().mockResolvedValue('job-id'),
}));

const db = require('../../src/db.service');
const queue = require('../../src/lib/queue');
const eventBus = require('../../src/lib/eventBus');
const events = require('../../src/lib/events');
const notifications = require('../../src/modules/notifications.service');
const { decryptEmailPayload } = require('../../src/lib/emailQueuePayload');

describe('FR-77d: notification event listeners enqueue durable jobs', () => {
  beforeEach(() => {
    queue.enqueue.mockClear();
    db.query.mockReset();
  });

  test('FR-77d: a listing status event enqueues instead of writing notification rows inline', async () => {
    const payload = { listingId: 'listing-42', status: 'published' };
    eventBus.emit(events.LISTING_STATUS_CHANGED, payload);
    await new Promise((resolve) => setImmediate(resolve));

    expect(queue.enqueue).toHaveBeenCalledWith('notifications', {
      eventName: events.LISTING_STATUS_CHANGED,
      payload,
    }, {
      idempotencyKey: `${events.LISTING_STATUS_CHANGED}:listing:listing-42:published`,
      orderingKey: 'listing:listing-42',
    });
    expect(db.query).not.toHaveBeenCalled();
  });

  test('FR-79g: notification enqueue failures emit production JSON with UTC time', async () => {
    const previous = {
      nodeEnv: process.env.NODE_ENV,
      logLevel: process.env.LOG_LEVEL,
    };
    const stderr = jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env.NODE_ENV = 'production';
    process.env.LOG_LEVEL = 'info';
    queue.enqueue.mockRejectedValueOnce(Object.assign(new Error('private details'), { code: 'QUEUE_DOWN' }));
    try {
      eventBus.emit(events.LISTING_STATUS_CHANGED, { listingId: 'listing-42', status: 'published' });
      await new Promise((resolve) => setImmediate(resolve));
      const entries = stderr.mock.calls.map(([line]) => JSON.parse(line));
      expect(entries).toEqual([
        expect.objectContaining({
          level: 'error',
          msg: 'Notification job enqueue failed',
          time: expect.stringMatching(/T.*Z$/),
          code: 'QUEUE_DOWN',
        }),
      ]);
      expect(JSON.stringify(entries)).not.toContain('private details');
    } finally {
      stderr.mockRestore();
      if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous.nodeEnv;
      if (previous.logLevel === undefined) delete process.env.LOG_LEVEL;
      else process.env.LOG_LEVEL = previous.logLevel;
    }
  });

  test('FR-43c: evidence notification jobs are idempotent and identify only the submitting party', async () => {
    const payload = {
      disputeId: 'dispute-1',
      orderId: 'order-1',
      evidenceId: 'evidence-1',
      submittedBy: 'buyer',
    };
    eventBus.emit(events.DISPUTE_EVIDENCE_ADDED, payload);
    await new Promise((resolve) => setImmediate(resolve));

    expect(queue.enqueue).toHaveBeenCalledWith('notifications', {
      eventName: events.DISPUTE_EVIDENCE_ADDED,
      payload,
    }, {
      idempotencyKey: 'dispute-evidence:evidence-1',
      orderingKey: 'dispute:dispute-1',
    });
    expect(JSON.stringify(payload)).not.toContain('buyer-id');
  });

  test('FR-56: dispute SLA notifications enqueue once per dispute with a singleton key', async () => {
    const transaction = { query: jest.fn() };
    const payload = { disputeId: 'dispute-1', orderId: 'order-1' };

    await eventBus.emitAsync(events.DISPUTE_SLA_BREACHED, payload, { transaction });

    expect(queue.enqueue).toHaveBeenCalledWith('notifications', {
      eventName: events.DISPUTE_SLA_BREACHED,
      payload,
    }, {
      idempotencyKey: 'dispute-sla-breach:dispute-1',
      orderingKey: 'dispute:dispute-1',
      transaction,
    });
  });

  test('FR-56: a dispute SLA job creates a deduplicated Admin-only reminder', async () => {
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'admin-1' }] })
      .mockResolvedValueOnce({ rows: [] }) };

    await notifications.processNotificationJob({
      eventName: events.DISPUTE_SLA_BREACHED,
      payload: { disputeId: 'dispute-1', orderId: 'order-1' },
    }, transactionDb);

    expect(transactionDb.executeSql.mock.calls[0][0]).toContain("role = 'admin'");
    expect(transactionDb.executeSql.mock.calls[1][1][0]).toBe('admin-1');
    expect(transactionDb.executeSql.mock.calls[1][1][3]).toBe('dispute_sla_breached:dispute-1');
    expect(JSON.parse(transactionDb.executeSql.mock.calls[1][1][2])).toEqual({
      disputeId: 'dispute-1',
      orderId: 'order-1',
      message: 'A dispute has exceeded its review SLA.',
      href: '/admin/disputes?status=open&ageBucket=needs_attention',
    });
  });

  test('FR-43c: evidence notification goes only to the other order party with generic content', async () => {
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{ buyer_id: 'buyer-1', seller_id: 'seller-1' }] })
      .mockResolvedValueOnce({ rows: [] }) };
    const payload = {
      disputeId: 'dispute-1',
      orderId: 'order-1',
      evidenceId: 'evidence-1',
      submittedBy: 'buyer',
    };

    await notifications.processNotificationJob({
      eventName: events.DISPUTE_EVIDENCE_ADDED,
      payload,
    }, transactionDb);

    const notification = JSON.parse(transactionDb.executeSql.mock.calls[1][1][1]);
    expect(transactionDb.executeSql.mock.calls[1][1][0]).toBe('seller-1');
    expect(notification).toEqual({
      orderId: 'order-1',
      message: 'New evidence was added to the dispute.',
      href: '/orders/order-1',
    });
    expect(JSON.stringify(notification)).not.toContain('buyer-1');
  });

  test('FR-77a: mapped business events enqueue using the caller transaction', async () => {
    const transaction = { query: jest.fn() };
    const payload = { listingId: 'listing-42', status: 'published' };

    await eventBus.emitAsync(events.LISTING_STATUS_CHANGED, payload, { transaction });

    expect(queue.enqueue).toHaveBeenCalledWith('notifications', {
      eventName: events.LISTING_STATUS_CHANGED,
      payload,
    }, expect.objectContaining({
      idempotencyKey: `${events.LISTING_STATUS_CHANGED}:listing:listing-42:published`,
      orderingKey: 'listing:listing-42',
      transaction,
    }));
  });

  test('FR-77a: transactional notification enqueue failures propagate to roll back the state change', async () => {
    const transaction = { query: jest.fn() };
    queue.enqueue.mockRejectedValueOnce(new Error('queue unavailable'));

    await expect(eventBus.emitAsync(
      events.LISTING_STATUS_CHANGED,
      { listingId: 'listing-42', status: 'published' },
      { transaction }
    )).rejects.toThrow('queue unavailable');
  });

  test('FR-51 and FR-77d: worker notification writes share the job transaction', async () => {
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{ seller_id: 'seller-1' }] })
      .mockResolvedValueOnce({ rows: [] }) };
    const payload = { listingId: 'listing-42', status: 'rejected', reason: 'Missing photos' };

    await notifications.processNotificationJob({ eventName: events.LISTING_STATUS_CHANGED, payload }, transactionDb);

    expect(transactionDb.executeSql).toHaveBeenNthCalledWith(1,
      'SELECT seller_id FROM listings WHERE id = $1', ['listing-42']);
    expect(transactionDb.executeSql).toHaveBeenNthCalledWith(2,
      'INSERT INTO notifications (user_id, event_type, payload) VALUES ($1, $2, $3)',
      ['seller-1', 'listing_status', JSON.stringify(payload)]);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('FR-51 and FR-77d: unsupported notification job types fail for queue retry handling', async () => {
    await expect(notifications.processNotificationJob({ eventName: 'unknown', payload: {} }, { executeSql: jest.fn() }))
      .rejects.toThrow('Unsupported notification job payload');
  });

  test('SEC-12: message notifications are idempotent and schedule a separate 15-minute email check', async () => {
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{ buyer_id: 'buyer', seller_id: 'seller' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-1', sender_id: 'buyer' }] })
      .mockResolvedValueOnce({ rows: [] }) };

    await notifications.processNotificationJob({
      eventName: events.MESSAGE_SENT,
      payload: { conversationId: 'conversation-1', messageId: 'message-1' },
    }, transactionDb);

    expect(transactionDb.executeSql).toHaveBeenNthCalledWith(3,
      expect.stringContaining('ON CONFLICT (user_id, dedupe_key)'),
      ['seller', JSON.stringify({ conversationId: 'conversation-1' }), 'message:message-1']);
    expect(queue.enqueue).toHaveBeenCalledWith('notifications', {
      eventName: 'conversation.message_email_check',
      payload: { conversationId: 'conversation-1', messageId: 'message-1' },
    }, {
      idempotencyKey: 'message-email-check:message-1',
      orderingKey: 'conversation-email:conversation-1',
      transaction: transactionDb,
      startAfter: '15 minutes',
    });
  });

  test('FR-28: direct Admin messages enqueue a generic unread email with an inbox link', async () => {
    const previousSecret = process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
    process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = 'test-email-queue-encryption-secret-material';
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{
        message_id: 'message-1',
        thread_id: 'thread-1',
        email: 'buyer@example.test',
      }] })
      .mockResolvedValueOnce({ rows: [{ thread_id: 'thread-1' }] }) };
    try {
      await notifications.processNotificationJob({
        eventName: events.ADMIN_MESSAGE_EMAIL_CHECK,
        payload: { threadId: 'thread-1', messageId: 'message-1' },
      }, transactionDb);

      expect(queue.enqueue).toHaveBeenCalledWith('email', expect.objectContaining({
        encryptedPayload: expect.any(Object),
      }), expect.objectContaining({
        idempotencyKey: 'admin-message-email:thread-1:message-1',
        orderingKey: 'admin-message-email-delivery:thread-1',
        transaction: transactionDb,
      }));
      const { encryptedPayload } = queue.enqueue.mock.calls[0][1];
      const email = decryptEmailPayload(encryptedPayload, process.env.EMAIL_QUEUE_ENCRYPTION_SECRET);
      expect(email).toEqual({
        to: 'buyer@example.test',
        subject: 'You have a new message from Poshaak',
        text: expect.stringContaining('/inbox/team/thread-1'),
      });
      expect(email.text).not.toContain('message body');
    } finally {
      if (previousSecret === undefined) delete process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
      else process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = previousSecret;
    }
  });

  test('SEC-12: an unread message queues one generic email with no message text', async () => {
    const previousEmailKey = process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
    process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = 'test-email-queue-key-material-over-32-bytes';
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{
        conversation_id: 'conversation-1', message_id: 'message-1', email: 'buyer@example.test',
      }] })
      .mockResolvedValueOnce({ rows: [{ conversation_id: 'conversation-1' }] }) };

    try {
      await notifications.processNotificationJob({
        eventName: 'conversation.message_email_check',
        payload: { conversationId: 'conversation-1', messageId: 'message-1' },
      }, transactionDb);

      const [queueName, job, options] = queue.enqueue.mock.calls[0];
      expect(queueName).toBe('email');
      const email = decryptEmailPayload(job.encryptedPayload, process.env.EMAIL_QUEUE_ENCRYPTION_SECRET);
      expect(email).toEqual({
        to: 'buyer@example.test',
        subject: 'You have an unread Poshaak message',
        text: 'You have an unread message on Poshaak. Sign in to view your conversation.',
      });
      expect(JSON.stringify(email)).not.toContain('message-1');
      expect(options).toEqual(expect.objectContaining({
        idempotencyKey: 'conversation-unread:conversation-1:message-1',
        orderingKey: 'conversation-email-delivery:conversation-1',
        transaction: transactionDb,
      }));
    } finally {
      if (previousEmailKey === undefined) delete process.env.EMAIL_QUEUE_ENCRYPTION_SECRET;
      else process.env.EMAIL_QUEUE_ENCRYPTION_SECRET = previousEmailKey;
    }
  });

  test('SEC-12: the per-conversation throttle suppresses another email job', async () => {
    const transactionDb = { executeSql: jest.fn()
      .mockResolvedValueOnce({ rows: [{
        conversation_id: 'conversation-1', message_id: 'message-2', email: 'buyer@example.test',
      }] })
      .mockResolvedValueOnce({ rows: [] }) };
    await notifications.processNotificationJob({
      eventName: 'conversation.message_email_check',
      payload: { conversationId: 'conversation-1', messageId: 'message-2' },
    }, transactionDb);
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  test('SEC-12: marking read is constrained by notification owner', async () => {
    db.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await expect(notifications.markRead('notification-1', 'user-1')).resolves.toBe(false);
    expect(db.query).toHaveBeenCalledWith(
      'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = $2',
      ['notification-1', 'user-1']);
  });
});
