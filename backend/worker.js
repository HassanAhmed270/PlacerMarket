/** FR-77: the separate worker process consumes durable PostgreSQL jobs. */

const { urlFor } = require('./src/lib/databaseConnection');
if (process.env.DATABASE_URL_WORKER) {
  process.env.DATABASE_URL = urlFor('worker', process.env);
}
const { createQueueClient, startProducer, stopProducer, QUEUES, WORKER_CONCURRENCY, withQueueFailureCounter } = require('./src/lib/queue');
const { createRedisClient } = require('./src/lib/redis');
const notifications = require('./src/modules/notifications.service');
// FR-45, FR-69: register the order-exception owner for refund-worker transactions.
require('./src/modules/delivery.service');
const { createEmailSender } = require('./src/lib/adapters/emailSender');
const { decryptEmailPayload } = require('./src/lib/emailQueuePayload');
const { createDevEmailOutboxSender } = require('./src/lib/adapters/devEmailOutbox');
const { keyProviderFromEnv } = require('./src/lib/keyProvider');
const media = require('./src/modules/media.service');
const listings = require('./src/modules/listings.service');
const listingSearch = require('./src/modules/listingSearch.service');
const pageSnapshots = require('./src/modules/pageSnapshots.service');
const escrowPayments = require('./src/modules/escrowPayments.service');
const sellerHeldFunds = require('./src/modules/sellerHeldFunds.service');
const disputes = require('./src/modules/disputes.service');
const reviews = require('./src/modules/reviews.service');
const sellerPayouts = require('./src/modules/sellerPayouts.service');
const { createCdnPurger } = require('./src/lib/adapters/cdnPurger');
const { assertPaymentsAdminGate } = require('./src/lib/paymentsAdminGate');
const settlementConsistency = require('./src/modules/settlementConsistency.service');
const { shutdownTimeout, closeWorkerWithDeadline } = require('./src/lib/shutdown');
const { logger } = require('./src/lib/logger');
const { sanitizeStartupDetail } = require('./src/lib/safeError');

function startWorkerHeartbeat(workerLogger = logger) {
  const timer = setInterval(() => workerLogger.info('worker heartbeat'), 60000);
  timer.unref?.();
  return () => clearInterval(timer);
}

async function registerMoneyMaintenanceSchedules(boss) {
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '* * * * *',
    { task: 'reservation-expiry' },
    { key: 'reservation-expiry', singletonKey: 'money-maintenance:reservation-expiry' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '*/5 * * * *',
    { task: 'handover-timeout' },
    { key: 'handover-timeout', singletonKey: 'money-maintenance:handover-timeout' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '*/10 * * * *',
    { task: 'reconciliation' },
    { key: 'reconciliation', singletonKey: 'money-maintenance:reconciliation' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '*/10 * * * *',
    { task: 'settlement-consistency' },
    { key: 'settlement-consistency', singletonKey: 'money-maintenance:settlement-consistency' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '0 * * * *',
    { task: 'held-funds-reminders' },
    { key: 'held-funds-reminders', singletonKey: 'money-maintenance:held-funds-reminders' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '0 * * * *',
    { task: 'dispute-sla-reminders' },
    { key: 'dispute-sla-reminders', singletonKey: 'money-maintenance:dispute-sla-reminders' }
  );
  await boss.schedule(
    QUEUES.MONEY_MAINTENANCE,
    '*/10 * * * *',
    { task: 'review-reveal-expired' },
    { key: 'review-reveal-expired', singletonKey: 'review-maintenance:reveal-expired' }
  );
}

async function processMoneyMaintenanceJob(job) {
  if (job.data?.task === 'reservation-expiry') {
    return listings.expireDueReservations();
  }
  if (job.data?.task === 'handover-timeout') {
    return escrowPayments.sweepUnhandedOverOrders();
  }
  if (job.data?.task === 'reconciliation') {
    return escrowPayments.reconcileMoneyState();
  }
  if (job.data?.task === 'settlement-consistency') {
    return settlementConsistency.runSettlementConsistencyCheck();
  }
  if (job.data?.task === 'held-funds-reminders') {
    return sellerHeldFunds.processReminders();
  }
  if (job.data?.task === 'dispute-sla-reminders') {
    return disputes.processDisputeSlaReminders({
      getBusinessDate: sellerPayouts.getBusinessDate,
    });
  }
  if (job.data?.task === 'review-reveal-expired') {
    return reviews.revealEligibleReviews({
      getBusinessDate: sellerPayouts.getBusinessDate,
    });
  }
  throw new Error('Unsupported money maintenance task.');
}

async function startWorker({
  emailSender,
  cdnPurger,
  logger: workerLogger = logger,
  validatePaymentsGate = assertPaymentsAdminGate,
  queueClient,
  redisClient,
  registerProcessHandlers = true,
} = {}) {
  const shutdownTimeoutMs = shutdownTimeout(process.env);
  let stage = 'configuration';
  stage = 'payments-gate';
  await validatePaymentsGate();
  stage = 'configuration';
  if (process.env.NODE_ENV === 'production') keyProviderFromEnv(process.env);
  const selectedCdnPurger = cdnPurger || createCdnPurger({
    adapter: process.env.CDN_PURGE_ADAPTER || (process.env.NODE_ENV === 'production' ? undefined : 'fake'),
    adapterModule: process.env.CDN_PURGE_ADAPTER_MODULE,
    allowFake: process.env.NODE_ENV !== 'production',
    production: process.env.NODE_ENV === 'production',
  });
  const selectedEmailSender = emailSender || (process.env.DEV_FAKES === '1' && process.env.NODE_ENV !== 'production'
    ? createDevEmailOutboxSender()
    : process.env.EMAIL_SENDER_ADAPTER
      ? createEmailSender({
      adapter: process.env.EMAIL_SENDER_ADAPTER,
      allowFake: process.env.ALLOW_FAKE_ADAPTERS === 'true' || process.env.DEV_FAKES === '1',
      production: process.env.NODE_ENV === 'production',
    })
      : null);
  const redis = redisClient || createRedisClient();
  const databaseUrl = process.env.QUEUE_DATABASE_URL || process.env.DATABASE_URL_WORKER || process.env.DATABASE_URL;
  const queue = queueClient || createQueueClient({ connectionString: databaseUrl, worker: true });
  const ownsConnections = !queueClient && !redisClient;
  try {
    if (ownsConnections) {
      stage = 'redis';
      await redis.start();
      stage = 'queue';
      await queue.start();
      await startProducer();
    } else {
      stage = 'queue';
      await queue.start();
    }
    stage = 'worker';
    await queue.boss.work(
      QUEUES.NOTIFICATIONS,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.NOTIFICATIONS], transactional: true },
      withQueueFailureCounter(async ([job], transactionDb) => notifications.processNotificationJob(job.data, transactionDb))
    );
    await queue.boss.work(
      QUEUES.EMAIL,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.EMAIL], transactional: false },
      withQueueFailureCounter(async ([job]) => {
        if (!selectedEmailSender) throw new Error('No email sender is configured for queued email delivery.');
        const message = decryptEmailPayload(job.data?.encryptedPayload);
        await selectedEmailSender.send({ ...message, queueMessageId: job.id });
      })
    );
    await pageSnapshots.enqueueFullSnapshotRebuild();
    await queue.boss.work(
      QUEUES.MEDIA,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.MEDIA], transactional: false },
      withQueueFailureCounter(async ([job]) => {
        if (Array.isArray(job.data?.cleanupKeys)) {
          return media.cleanupListingObjects(job.data.cleanupKeys);
        }
        return media.processListingImage(job.data?.listingImageId);
      })
    );
    await queue.boss.work(
      QUEUES.LISTING_SEARCH,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.LISTING_SEARCH], transactional: false },
      withQueueFailureCounter(async ([job]) => listingSearch.processListingSearchJob(job.data))
    );
    await queue.boss.work(
      QUEUES.PAGE_SNAPSHOTS,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.PAGE_SNAPSHOTS], transactional: false },
      withQueueFailureCounter(async ([job]) => {
        const result = await pageSnapshots.processSnapshotJob(job.data);
        if (result.outcome === 'regenerated' && result.paths.length) {
          await selectedCdnPurger.purge(result.paths);
        }
      })
    );
    await queue.boss.work(
      QUEUES.PAYMENT_WEBHOOKS,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.PAYMENT_WEBHOOKS], transactional: false },
      withQueueFailureCounter(async ([job]) => escrowPayments.processPaymentWebhookJob({
        webhookInboxId: job.data?.webhookInboxId,
      }))
    );
    await queue.boss.work(
      QUEUES.REFUNDS,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.REFUNDS], transactional: false },
      withQueueFailureCounter(async ([job]) => escrowPayments.processRefundJob({ refundId: job.data?.refundId }))
    );
    await queue.boss.work(
      QUEUES.MONEY_MAINTENANCE,
      { batchSize: 1, localConcurrency: WORKER_CONCURRENCY[QUEUES.MONEY_MAINTENANCE], transactional: false },
      withQueueFailureCounter(async ([job]) => processMoneyMaintenanceJob(job))
    );
    await registerMoneyMaintenanceSchedules(queue.boss);
    workerLogger.info('Poshaak worker started');
    const stopHeartbeat = startWorkerHeartbeat(workerLogger);

    let shuttingDown;
    async function shutdown(signal) {
      if (shuttingDown) return shuttingDown;
      shuttingDown = (async () => {
        stopHeartbeat();
        workerLogger.info(`Poshaak worker shutting down (${signal})`);
        if (!ownsConnections) {
          await queue.stop();
          return;
        }
        const db = require('./src/db.service');
        await closeWorkerWithDeadline({
          queue,
          stopProducer,
          redis,
          db,
          timeoutMs: shutdownTimeoutMs,
          logger: workerLogger,
        });
      })();
      return shuttingDown;
    }
    if (registerProcessHandlers) {
      process.once('SIGINT', () => shutdown('SIGINT').catch((error) => {
        workerLogger.error('Worker shutdown failed', {
          stage: 'worker',
          errorName: error?.name || 'Error',
          errorCode: error?.code || 'none',
          detail: sanitizeStartupDetail(error),
        });
        process.exitCode = 1;
      }));
      process.once('SIGTERM', () => shutdown('SIGTERM').catch((error) => {
        workerLogger.error('Worker shutdown failed', {
          stage: 'worker',
          errorName: error?.name || 'Error',
          errorCode: error?.code || 'none',
          detail: sanitizeStartupDetail(error),
        });
        process.exitCode = 1;
      }));
    }
    return { queue, shutdown };
  } catch (error) {
    await queue.stop().catch(() => {});
    await stopProducer().catch(() => {});
    await redis.stop().catch(() => {});
    try { error.startupStage = stage; } catch (_) {}
    throw error;
  }
}

if (require.main === module) {
  startWorker().catch((error) => {
    if (/^Configuration error: PAYMENTS_ENABLED=/.test(error?.message || '')) {
      logger.error(error.message);
    } else if (process.env.NODE_ENV === 'production' && /^PAYOUT_ENCRYPTION_(?:KEYS_JSON|ACTIVE_KEY_ID)/.test(error?.message || '')) {
      logger.error(error.message);
    } else logger.error('Worker startup failed', {
      stage: error?.startupStage || 'worker',
      errorName: error?.name || 'Error',
      errorCode: error?.code || 'none',
      detail: sanitizeStartupDetail(error),
    });
    process.exitCode = 1;
  });
}

module.exports = { startWorker, registerMoneyMaintenanceSchedules, processMoneyMaintenanceJob, startWorkerHeartbeat };
