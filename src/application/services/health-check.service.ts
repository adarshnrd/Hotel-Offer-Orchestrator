import type { HealthReport } from '../../domain/models/hotel';
import type { IHotelCacheRepository } from '../../domain/ports/hotel-cache.port';
import type { IOfferOrchestrator } from '../../domain/ports/offer-orchestrator.port';
import type { ISupplierClient } from '../../domain/ports/supplier-client.port';

export interface HealthCheckServiceDeps {
  readonly supplierAClient: ISupplierClient;
  readonly supplierBClient: ISupplierClient;
  readonly hotelCache: IHotelCacheRepository;
  readonly orchestrator: IOfferOrchestrator;
}

export interface HealthCheckResult {
  readonly statusCode: 200 | 503;
  readonly report: HealthReport;
}

export class HealthCheckService {
  constructor(private readonly deps: HealthCheckServiceDeps) {}

  public async check(): Promise<HealthCheckResult> {
    const [supplierA, supplierB, redis, temporal] = await Promise.all([
      this.deps.supplierAClient.checkHealth(),
      this.deps.supplierBClient.checkHealth(),
      this.deps.hotelCache.ping(),
      this.deps.orchestrator.checkTemporalHealth()
    ]);

    const bothSuppliersDown = supplierA.status === 'down' && supplierB.status === 'down';
    const coreDown = redis.status === 'down' || temporal.status === 'down';

    let status: HealthReport['status'] = 'ok';
    let statusCode: 200 | 503 = 200;

    if (coreDown || bothSuppliersDown) {
      status = 'down';
      statusCode = 503;
    } else if (supplierA.status === 'down' || supplierB.status === 'down') {
      status = 'degraded';
      statusCode = 200;
    }

    return {
      statusCode,
      report: {
        status,
        timestamp: new Date().toISOString(),
        dependencies: {
          supplierA,
          supplierB,
          redis,
          temporal
        }
      }
    };
  }
}
