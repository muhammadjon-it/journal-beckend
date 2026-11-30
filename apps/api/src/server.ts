import { createServer } from 'node:http';

import { app } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { disconnectDatabase } from './database/prisma.js';
import { startNotificationJobs } from './modules/notifications/notification-jobs.js';

const httpServer = createServer(app);
let shuttingDown = false;
let stopNotificationJobs: (() => void) | undefined;

httpServer.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT }, 'Journal API is listening');
  stopNotificationJobs = startNotificationJobs();
});

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  stopNotificationJobs?.();
  logger.info({ signal }, 'Graceful shutdown started');
  const forceTimer = setTimeout(() => {
    logger.fatal('Graceful shutdown timed out');
    process.exit(1);
  }, 15_000).unref();
  await new Promise<void>((resolve, reject) =>
    httpServer.close((error) => (error ? reject(error) : resolve())),
  );
  await disconnectDatabase();
  clearTimeout(forceTimer);
  logger.info('Shutdown complete');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void shutdown(signal)
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        logger.fatal({ error }, 'Shutdown failed');
        process.exit(1);
      });
  });
}

process.on('unhandledRejection', (error) => logger.error({ error }, 'Unhandled rejection'));
process.on('uncaughtException', (error) => {
  logger.fatal({ error }, 'Uncaught exception');
  void shutdown('uncaughtException').finally(() => process.exit(1));
});
