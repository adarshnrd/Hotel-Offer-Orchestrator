import { buildWorkerContainer } from './di/worker.container';
import { loadDotEnvIfPresent, loadEnv } from './infrastructure/config/env';

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadEnv();
  const container = await buildWorkerContainer(config);
  const { worker, logger } = container;

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutting down Temporal worker', { signal });
    worker.shutdown();
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  logger.info('Temporal worker listening', {
    taskQueue: config.temporalTaskQueue,
    namespace: config.temporalNamespace
  });

  try {
    await worker.run();
  } finally {
    await container.dispose();
    logger.info('Temporal worker exited cleanly');
  }
}

main().catch((err: unknown) => {
  process.stderr.write(
    `Worker startup failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
  );
  process.exit(1);
});
