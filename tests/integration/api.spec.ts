import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { HealthCheckService } from '../../src/application/services/health-check.service';
import { HotelQueryService } from '../../src/application/services/hotel-query.service';
import { UpstreamUnavailableError } from '../../src/domain/errors/app-error';
import type { BestHotelOffer, DependencyHealth, PriceRangeFilter } from '../../src/domain/models/hotel';
import type { IHotelCacheRepository } from '../../src/domain/ports/hotel-cache.port';
import type { ILogger } from '../../src/domain/ports/logger.port';
import type { IOfferOrchestrator } from '../../src/domain/ports/offer-orchestrator.port';
import type { ISupplierClient } from '../../src/domain/ports/supplier-client.port';
import { createHttpApp } from '../../src/interfaces/http/app';
import { HealthController } from '../../src/interfaces/http/controllers/health.controller';
import { HotelController } from '../../src/interfaces/http/controllers/hotel.controller';
import { MockSupplierController } from '../../src/interfaces/http/controllers/mock-supplier.controller';
import { SUPPLIER_A_HOTELS, SUPPLIER_B_HOTELS } from '../../src/interfaces/http/data/mock-hotels.data';

function createSilentLogger(): ILogger {
  const logger: ILogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger
  };
  return logger;
}

function buildApiTestContext(overrides?: {
  offers?: readonly BestHotelOffer[];
  supplierAHealth?: DependencyHealth;
  supplierBHealth?: DependencyHealth;
  redisHealth?: DependencyHealth;
  temporalHealth?: DependencyHealth;
  orchestratorError?: Error;
}) {
  const logger = createSilentLogger();
  const store = new Map<string, readonly BestHotelOffer[]>();

  const defaultOffers: readonly BestHotelOffer[] = overrides?.offers ?? [
    { name: 'Budget Inn', price: 3200, supplier: 'Supplier A', commissionPct: 15 },
    { name: 'Metro Stay', price: 4100, supplier: 'Supplier B', commissionPct: 16 },
    { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
    { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 }
  ];

  const hotelCache: IHotelCacheRepository = {
    async saveCityOffers(city, offers) {
      store.set(city.trim().toLowerCase(), offers);
    },
    async findByPriceRange(city, filter: PriceRangeFilter) {
      const items = store.get(city.trim().toLowerCase());
      if (items === undefined) {
        return null;
      }
      const min = filter.minPrice ?? Number.NEGATIVE_INFINITY;
      const max = filter.maxPrice ?? Number.POSITIVE_INFINITY;
      return items.filter((item) => item.price >= min && item.price <= max);
    },
    async ping() {
      return overrides?.redisHealth ?? { status: 'up', latencyMs: 1 };
    }
  };

  const aggregateSpy = vi.fn(async (city: string) => {
    if (overrides?.orchestratorError !== undefined) {
      throw overrides.orchestratorError;
    }
    const normalized = city.trim().toLowerCase();
    const result = normalized === 'atlantis' ? [] : defaultOffers;
    await hotelCache.saveCityOffers(normalized, result);
    return result;
  });

  const orchestrator: IOfferOrchestrator = {
    aggregateOffers: aggregateSpy,
    async checkTemporalHealth() {
      return overrides?.temporalHealth ?? { status: 'up', latencyMs: 2 };
    }
  };

  const supplierAClient: ISupplierClient = {
    supplierName: 'Supplier A',
    async fetchHotels() {
      return [];
    },
    async checkHealth() {
      return overrides?.supplierAHealth ?? { status: 'up', latencyMs: 2 };
    }
  };

  const supplierBClient: ISupplierClient = {
    supplierName: 'Supplier B',
    async fetchHotels() {
      return [];
    },
    async checkHealth() {
      return overrides?.supplierBHealth ?? { status: 'up', latencyMs: 2 };
    }
  };

  const app = createHttpApp({
    hotelController: new HotelController({
      hotelQueryService: new HotelQueryService({ orchestrator, hotelCache, logger }),
      enableFaultInjection: true
    }),
    healthController: new HealthController(
      new HealthCheckService({ supplierAClient, supplierBClient, hotelCache, orchestrator })
    ),
    supplierAController: new MockSupplierController({
      supplierCode: 'supplierA',
      hotels: SUPPLIER_A_HOTELS,
      isHealthy: () => true,
      enableFaultInjection: true
    }),
    supplierBController: new MockSupplierController({
      supplierCode: 'supplierB',
      hotels: SUPPLIER_B_HOTELS,
      isHealthy: () => true,
      enableFaultInjection: true
    }),
    logger,
    isProduction: false
  });

  return { app, aggregateSpy, hotelCache };
}

describe('Express API Integration', () => {
  it('GET /api/hotels?city=delhi invokes orchestrator and returns exact offer contract', async () => {
    const { app, aggregateSpy } = buildApiTestContext();

    const res = await request(app).get('/api/hotels?city=delhi');

    expect(res.status).toBe(200);
    expect(aggregateSpy).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual([
      { name: 'Budget Inn', price: 3200, supplier: 'Supplier A', commissionPct: 15 },
      { name: 'Metro Stay', price: 4100, supplier: 'Supplier B', commissionPct: 16 },
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 }
    ]);
  });

  it('GET /api/hotels with price range warms cache on cold miss and hits cache on subsequent calls', async () => {
    const { app, aggregateSpy } = buildApiTestContext();

    const firstRes = await request(app).get('/api/hotels?city=delhi&minPrice=5000&maxPrice=6000');
    expect(firstRes.status).toBe(200);
    expect(aggregateSpy).toHaveBeenCalledTimes(1);
    expect(firstRes.body).toEqual([
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 }
    ]);

    const secondRes = await request(app).get('/api/hotels?city=delhi&minPrice=0&maxPrice=4000');
    expect(secondRes.status).toBe(200);
    expect(aggregateSpy).toHaveBeenCalledTimes(1);
    expect(secondRes.body).toEqual([
      { name: 'Budget Inn', price: 3200, supplier: 'Supplier A', commissionPct: 15 }
    ]);
  });

  it('GET /api/hotels forwards x-simulate-down header when fault injection is enabled', async () => {
    const { app, aggregateSpy } = buildApiTestContext();

    const res = await request(app)
      .get('/api/hotels?city=delhi')
      .set('x-simulate-down', 'supplierB');

    expect(res.status).toBe(200);
    expect(aggregateSpy).toHaveBeenCalledWith('delhi', { simulateDown: 'supplierB' });
  });

  it('returns 400 ValidationError for invalid query parameters', async () => {
    const { app } = buildApiTestContext();

    expect((await request(app).get('/api/hotels')).status).toBe(400);
    expect((await request(app).get('/api/hotels?city=%20%20')).status).toBe(400);
    expect((await request(app).get('/api/hotels?city=delhi&minPrice=-10')).status).toBe(400);
    expect((await request(app).get('/api/hotels?city=delhi&minPrice=abc')).status).toBe(400);
    expect(
      (await request(app).get('/api/hotels?city=delhi&minPrice=7000&maxPrice=5000')).status
    ).toBe(400);
    expect(
      (await request(app).get('/api/hotels?city=delhi').set('x-simulate-down', 'invalid')).status
    ).toBe(400);
  });

  it('returns 503 when orchestrator reports UpstreamUnavailableError', async () => {
    const { app } = buildApiTestContext({
      orchestratorError: new UpstreamUnavailableError('Both suppliers down')
    });

    const res = await request(app).get('/api/hotels?city=delhi');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('GET /health reports ok (200), degraded (200), and down (503) states', async () => {
    const okCtx = buildApiTestContext();
    const okRes = await request(okCtx.app).get('/health');
    expect(okRes.status).toBe(200);
    expect(okRes.body.status).toBe('ok');

    const degradedCtx = buildApiTestContext({
      supplierBHealth: { status: 'down', latencyMs: 10, detail: 'HTTP 503' }
    });
    const degradedRes = await request(degradedCtx.app).get('/health');
    expect(degradedRes.status).toBe(200);
    expect(degradedRes.body.status).toBe('degraded');

    const downBothCtx = buildApiTestContext({
      supplierAHealth: { status: 'down', latencyMs: 10 },
      supplierBHealth: { status: 'down', latencyMs: 10 }
    });
    const downBothRes = await request(downBothCtx.app).get('/health');
    expect(downBothRes.status).toBe(503);
    expect(downBothRes.body.status).toBe('down');

    const downRedisCtx = buildApiTestContext({
      redisHealth: { status: 'down', latencyMs: 5, detail: 'ECONNREFUSED' }
    });
    const downRedisRes = await request(downRedisCtx.app).get('/health');
    expect(downRedisRes.status).toBe(503);
    expect(downRedisRes.body.status).toBe('down');
  });
});
