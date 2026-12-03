import { Client } from '@temporalio/client';
import type { Express } from 'express';
import { HealthCheckService } from '../application/services/health-check.service';
import { HotelQueryService } from '../application/services/hotel-query.service';
import type { ILogger } from '../domain/ports/logger.port';
import type { AppConfig } from '../infrastructure/config/env';
import { HttpSupplierClient } from '../infrastructure/http/http-supplier.client';
import { createLogger } from '../infrastructure/logging/pino.logger';
import { createRedisClient } from '../infrastructure/redis/redis-client.factory';
import { RedisHotelCacheRepository } from '../infrastructure/redis/redis-hotel-cache.repository';
import { connectTemporalClient } from '../infrastructure/temporal/temporal-connection';
import { TemporalOfferOrchestrator } from '../infrastructure/temporal/temporal-offer.orchestrator';
import { createHttpApp } from '../interfaces/http/app';
import { HealthController } from '../interfaces/http/controllers/health.controller';
import { HotelController } from '../interfaces/http/controllers/hotel.controller';
import { MockSupplierController } from '../interfaces/http/controllers/mock-supplier.controller';
import { SUPPLIER_A_HOTELS, SUPPLIER_B_HOTELS } from '../interfaces/http/data/mock-hotels.data';

export interface ApiContainer {
  readonly app: Express;
  readonly logger: ILogger;
  dispose(): Promise<void>;
}

export async function buildApiContainer(config: AppConfig): Promise<ApiContainer> {
  const logger = createLogger({ level: config.logLevel, name: 'hotel-api' });
  const redis = createRedisClient(config.redisUrl, logger.child({ component: 'redis' }));

  const hotelCache = new RedisHotelCacheRepository(
    redis,
    config.redisCacheTtlSeconds,
    logger.child({ component: 'hotel-cache' })
  );

  const temporalConnection = await connectTemporalClient({
    address: config.temporalAddress,
    logger
  });
  const temporalClient = new Client({
    connection: temporalConnection,
    namespace: config.temporalNamespace
  });

  const orchestrator = new TemporalOfferOrchestrator({
    client: temporalClient,
    taskQueue: config.temporalTaskQueue,
    logger: logger.child({ component: 'orchestrator' })
  });

  const supplierAClient = new HttpSupplierClient({
    supplierName: 'Supplier A',
    baseUrl: config.supplierAUrl,
    timeoutMs: config.supplierTimeoutMs,
    logger: logger.child({ component: 'supplier-a-health' })
  });
  const supplierBClient = new HttpSupplierClient({
    supplierName: 'Supplier B',
    baseUrl: config.supplierBUrl,
    timeoutMs: config.supplierTimeoutMs,
    logger: logger.child({ component: 'supplier-b-health' })
  });

  const hotelQueryService = new HotelQueryService({
    orchestrator,
    hotelCache,
    logger: logger.child({ component: 'hotel-query' })
  });
  const healthCheckService = new HealthCheckService({
    supplierAClient,
    supplierBClient,
    hotelCache,
    orchestrator
  });

  const hotelController = new HotelController({
    hotelQueryService,
    enableFaultInjection: config.enableSupplierFaultInjection
  });
  const healthController = new HealthController(healthCheckService);
  const supplierAController = new MockSupplierController({
    supplierCode: 'supplierA',
    hotels: SUPPLIER_A_HOTELS,
    isHealthy: () => config.supplierAHealthy,
    enableFaultInjection: config.enableSupplierFaultInjection
  });
  const supplierBController = new MockSupplierController({
    supplierCode: 'supplierB',
    hotels: SUPPLIER_B_HOTELS,
    isHealthy: () => config.supplierBHealthy,
    enableFaultInjection: config.enableSupplierFaultInjection
  });

  const app = createHttpApp({
    hotelController,
    healthController,
    supplierAController,
    supplierBController,
    logger: logger.child({ component: 'http' }),
    isProduction: config.nodeEnv === 'production'
  });

  return {
    app,
    logger,
    async dispose(): Promise<void> {
      await temporalConnection.close().catch((err: unknown) => {
        logger.warn('Failed to close Temporal client connection cleanly', {
          error: err instanceof Error ? err.message : String(err)
        });
      });
      await redis.quit().catch(() => {
        redis.disconnect();
      });
    }
  };
}
