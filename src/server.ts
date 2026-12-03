import { buildApiContainer } from './di/api.container';
import { loadDotEnvIfPresent, loadEnv } from './infrastructure/config/env';

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadEnv();
  const container = await buildApiContainer(config);
  const { app, logger } = container;

  const server = app.listen(config.port, () => {
    logger.info('Hotel Offer Orchestrator API listening', {
      port: config.port,
      env: config.nodeEnv
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutting down HTTP server', { signal });
    server.close((closeErr) => {
      if (closeErr !== undefined) {
        logger.error('Error closing HTTP server', { error: closeErr.message });
      }
      container
        .dispose()
        .then(() => {
          logger.info('API shutdown complete');
          process.exit(closeErr !== undefined ? 1 : 0);
        })
        .catch(() => {
          process.exit(1);
        });
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  process.stderr.write(
    `API startup failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
  );
  process.exit(1);
});
