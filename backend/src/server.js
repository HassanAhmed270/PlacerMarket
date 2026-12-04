const { pool, searchPool } = require('./db.service');
const queue = require('./lib/queue');
const { createRedisClient } = require('./lib/redis');
const { getJwtConfig } = require('./lib/jwt');
const { getRuntimeConfig } = require('./config');
const { passwordHashPool } = require('./lib/passwordHashPool');
const { assertPaymentsAdminGate } = require('./lib/paymentsAdminGate');
const { shutdownTimeout, closeWebWithDeadline } = require('./lib/shutdown');
const healthRoutes = require('./routes/health.routes');
const { logger: defaultLogger } = require('./lib/logger');
const { sanitizeStartupDetail } = require('./lib/safeError');

function safeConfigurationMessage(error) {
  const message = error?.message;
  if (typeof message === 'string' && /^(JWT_ACCESS_SECRET|JWT_ACCESS_TTL_SECONDS|REDIS_URL|CORS_ORIGINS|PAYOUT_ENCRYPTION_(?:KEYS_JSON|ACTIVE_KEY_ID)|Configuration error: )/.test(message)) {
    return message;
  }
  return null;
}

/** FR-77: start the web process without registering or executing queue jobs. */
async function startServer({
  loadApp = () => require('./app'),
  dbPool = pool,
  queueClient = queue,
  redisFactory = createRedisClient,
  validateJwt = getJwtConfig,
  validateConfiguration = getRuntimeConfig,
  validatePaymentsGate = assertPaymentsAdminGate,
  workerStarter = (...args) => require('../worker').startWorker(...args),
  hashPool = passwordHashPool,
  logger = defaultLogger,
} = {}) {
  const shutdownTimeoutMs = shutdownTimeout(process.env);
  let redis;
  let queueStartAttempted = false;
  let workerRuntime = null;
  let stage = 'configuration';
  try {
    validateJwt();
    const runtimeConfig = validateConfiguration();
    stage = 'payments-gate';
    await validatePaymentsGate();
    stage = 'configuration';
    redis = redisFactory();
    const app = loadApp(); // CORS configuration is validated while app is loaded.

    stage = 'redis';
    await redis.start();
    stage = 'queue';
    queueStartAttempted = true;
    await queueClient.startProducer();
    if ((runtimeConfig?.workerMode || process.env.WORKER_MODE || 'separate') === 'embedded') {
      stage = 'worker';
      const embeddedQueue = queueClient.createQueueClient
        ? queueClient.createQueueClient({ connectionString: process.env.QUEUE_DATABASE_URL || process.env.DATABASE_URL_WORKER || process.env.DATABASE_URL, worker: true })
        : queueClient;
      workerRuntime = await workerStarter({
        queueClient: embeddedQueue,
        redisClient: redis,
        registerProcessHandlers: false,
        validatePaymentsGate,
      });
    }
    const port = process.env.PORT || 3000;
    stage = 'listen';
    const server = await new Promise((resolve, reject) => {
      const listener = app.listen(port, () => resolve(listener));
      listener.once('error', reject);
    });
    logger.info(`Poshaak backend listening on port ${port}`);

    let shuttingDown;
    async function shutdown(signal) {
      if (shuttingDown) return shuttingDown;
      shuttingDown = (async () => {
        logger.info(`Poshaak backend shutting down (${signal})`);
        await closeWebWithDeadline({
          server,
          queueClient,
          redis,
          hashPool,
          dbPool,
          searchPool,
          timeoutMs: shutdownTimeoutMs,
          logger,
          setReadinessUnavailable: () => healthRoutes.setShuttingDown(true),
          workerShutdown: workerRuntime?.shutdown,
        });
      })();
      return shuttingDown;
    }
    process.once('SIGINT', () => shutdown('SIGINT').catch((error) => {
      logger.error('Web shutdown failed', {
        stage: 'listen',
        errorName: error?.name || 'Error',
        errorCode: error?.code || 'none',
        detail: sanitizeStartupDetail(error),
      });
      process.exitCode = 1;
    }));
    process.once('SIGTERM', () => shutdown('SIGTERM').catch((error) => {
      logger.error('Web shutdown failed', {
        stage: 'listen',
        errorName: error?.name || 'Error',
        errorCode: error?.code || 'none',
        detail: sanitizeStartupDetail(error),
      });
      process.exitCode = 1;
    }));
    return { server, shutdown };
  } catch (error) {
    if (queueStartAttempted) await queueClient.stopProducer().catch(() => {});
    if (redis) await redis.stop().catch(() => {});
    await dbPool.end().catch(() => {});
    await searchPool.end().catch(() => {});
    const configurationMessage = safeConfigurationMessage(error);
    if (configurationMessage) logger.error(configurationMessage);
    else logger.error('Web startup failed', {
      stage,
      errorName: error?.name || 'Error',
      errorCode: error?.code || 'none',
      detail: sanitizeStartupDetail(error),
    });
    throw error;
  }
}

if (require.main === module) {
  startServer().catch(() => { process.exitCode = 1; });
}

module.exports = { startServer };
