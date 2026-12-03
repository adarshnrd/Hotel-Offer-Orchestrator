import path from 'path';
import { Worker } from '@temporalio/worker';
import { createHotelActivities } from '../application/activities/hotel.activities';
import type { ILogger } from '../domain/ports/logger.port';
import type { AppConfig } from '../infrastructure/config/env';
import { HttpSupplierClient } from '../infrastructure/http/http-supplier.client';
import { createLogger } from '../infrastructure/logging/pino.logger';
import { createRedisClient } from '../infrastructure/redis/redis-client.factory';
import { RedisHotelCacheRepository } from '../infrastructure/redis/redis-hotel-cache.repository';
import { connectTemporalWorkerNative } from '../infrastructure/temporal/temporal-connection';

export interface WorkerContainer {
  readonly worker: Worker;
  readonly logger: ILogger;
  dispose(): Promise<void>;
}

export async function buildWorkerContainer(config: AppConfig): Promise<WorkerContainer> {
  const logger = createLogger({ level: config.logLevel, name: 'hotel-worker' });
  const redis = createRedisClient(config.redisUrl, logger.child({ component: 'redis' }));

  const hotelCache = new RedisHotelCacheRepository(
    redis,
    config.redisCacheTtlSeconds,
    logger.child({ component: 'hotel-cache' })
  );

  const supplierAClient = new HttpSupplierClient({
    supplierName: 'Supplier A',
    baseUrl: config.supplierAUrl,
    timeoutMs: config.supplierTimeoutMs,
    logger: logger.child({ component: 'supplier-a-client' })
  });

  const supplierBClient = new HttpSupplierClient({
    supplierName: 'Supplier B',
    baseUrl: config.supplierBUrl,
    timeoutMs: config.supplierTimeoutMs,
    logger: logger.child({ component: 'supplier-b-client' })
  });

  const activities = createHotelActivities({
    supplierAClient,
    supplierBClient,
    hotelCache,
    logger: logger.child({ component: 'activities' })
  });

  const connection = await connectTemporalWorkerNative({
    address: config.temporalAddress,
    logger
  });

  const workflowExt = path.extname(__filename) === '.ts' ? '.ts' : '.js';
  const workflowsPath = path.resolve(
    __dirname,
    `../application/workflows/hotel-offer.workflow${workflowExt}`
  );

  const worker = await Worker.create({
    connection,
    namespace: config.temporalNamespace,
    taskQueue: config.temporalTaskQueue,
    workflowsPath,
    activities
  });

  return {
    worker,
    logger,
    async dispose(): Promise<void> {
      await connection.close().catch((err: unknown) => {
        logger.warn('Failed to close Temporal worker connection cleanly', {
          error: err instanceof Error ? err.message : String(err)
        });
      });
      await redis.quit().catch(() => {
        redis.disconnect();
      });
    }
  };
}
