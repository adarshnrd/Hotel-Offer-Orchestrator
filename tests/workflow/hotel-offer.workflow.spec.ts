import path from 'path';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHotelActivities } from '../../src/application/activities/hotel.activities';
import { UpstreamUnavailableError } from '../../src/domain/errors/app-error';
import type { BestHotelOffer, SupplierHotel } from '../../src/domain/models/hotel';
import type { IHotelCacheRepository } from '../../src/domain/ports/hotel-cache.port';
import type { ILogger } from '../../src/domain/ports/logger.port';
import type { ISupplierClient } from '../../src/domain/ports/supplier-client.port';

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

describe('aggregateHotelOffersWorkflow (Temporal TestWorkflowEnvironment)', () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 120000);

  afterAll(async () => {
    await testEnv.teardown();
  });

  const workflowsPath = path.resolve(
    __dirname,
    '../../src/application/workflows/hotel-offer.workflow.ts'
  );

  function createFakeCache(savedByCity: Map<string, readonly BestHotelOffer[]>): IHotelCacheRepository {
    return {
      async saveCityOffers(city, offers) {
        savedByCity.set(city, offers);
      },
      async findByPriceRange() {
        return null;
      },
      async ping() {
        return { status: 'up', latencyMs: 1 };
      }
    };
  }

  it('calls both suppliers in parallel, deduplicates offers, and persists to cache', async () => {
    const saved = new Map<string, readonly BestHotelOffer[]>();
    const supplierA: ISupplierClient = {
      supplierName: 'Supplier A',
      async fetchHotels(): Promise<readonly SupplierHotel[]> {
        return [
          { hotelId: 'a1', name: 'Holtin', price: 6000, city: 'delhi', commissionPct: 10 },
          { hotelId: 'a2', name: 'Radison', price: 5900, city: 'delhi', commissionPct: 13 }
        ];
      },
      async checkHealth() {
        return { status: 'up', latencyMs: 1 };
      }
    };
    const supplierB: ISupplierClient = {
      supplierName: 'Supplier B',
      async fetchHotels(): Promise<readonly SupplierHotel[]> {
        return [
          { hotelId: 'b1', name: 'Holtin', price: 5340, city: 'delhi', commissionPct: 20 },
          { hotelId: 'b2', name: 'Metro Stay', price: 4100, city: 'delhi', commissionPct: 16 }
        ];
      },
      async checkHealth() {
        return { status: 'up', latencyMs: 1 };
      }
    };

    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: 'test-parallel-ok',
      workflowsPath,
      activities: createHotelActivities({
        supplierAClient: supplierA,
        supplierBClient: supplierB,
        hotelCache: createFakeCache(saved),
        logger: createSilentLogger()
      })
    });

    const result = await worker.runUntil(
      testEnv.client.workflow.execute('aggregateHotelOffersWorkflow', {
        taskQueue: 'test-parallel-ok',
        workflowId: 'wf-parallel-ok',
        args: [{ city: 'delhi' }]
      })
    );

    expect(result).toEqual([
      { name: 'Metro Stay', price: 4100, supplier: 'Supplier B', commissionPct: 16 },
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 }
    ]);
    expect(saved.get('delhi')).toEqual(result);
  });

  it('degrades gracefully when one supplier fails and returns the surviving supplier offers', async () => {
    const saved = new Map<string, readonly BestHotelOffer[]>();
    const supplierA: ISupplierClient = {
      supplierName: 'Supplier A',
      async fetchHotels() {
        throw new UpstreamUnavailableError('Supplier A down');
      },
      async checkHealth() {
        return { status: 'down', latencyMs: 1 };
      }
    };
    const supplierB: ISupplierClient = {
      supplierName: 'Supplier B',
      async fetchHotels() {
        return [{ hotelId: 'b1', name: 'Holtin', price: 5340, city: 'delhi', commissionPct: 20 }];
      },
      async checkHealth() {
        return { status: 'up', latencyMs: 1 };
      }
    };

    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: 'test-degraded',
      workflowsPath,
      activities: createHotelActivities({
        supplierAClient: supplierA,
        supplierBClient: supplierB,
        hotelCache: createFakeCache(saved),
        logger: createSilentLogger()
      })
    });

    const result = await worker.runUntil(
      testEnv.client.workflow.execute('aggregateHotelOffersWorkflow', {
        taskQueue: 'test-degraded',
        workflowId: 'wf-degraded',
        args: [{ city: 'delhi', simulateDown: 'supplierA' }]
      })
    );

    expect(result).toEqual([
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 }
    ]);
    expect(saved.get('delhi')).toEqual(result);
  });

  it('fails the workflow when both suppliers are unavailable', async () => {
    const saved = new Map<string, readonly BestHotelOffer[]>();
    const failingSupplier = (name: 'Supplier A' | 'Supplier B'): ISupplierClient => ({
      supplierName: name,
      async fetchHotels() {
        throw new UpstreamUnavailableError(`${name} down`);
      },
      async checkHealth() {
        return { status: 'down', latencyMs: 1 };
      }
    });

    const worker = await Worker.create({
      connection: testEnv.nativeConnection,
      taskQueue: 'test-both-down',
      workflowsPath,
      activities: createHotelActivities({
        supplierAClient: failingSupplier('Supplier A'),
        supplierBClient: failingSupplier('Supplier B'),
        hotelCache: createFakeCache(saved),
        logger: createSilentLogger()
      })
    });

    await expect(
      worker.runUntil(
        testEnv.client.workflow.execute('aggregateHotelOffersWorkflow', {
          taskQueue: 'test-both-down',
          workflowId: 'wf-both-down',
          args: [{ city: 'delhi' }]
        })
      )
    ).rejects.toThrow();

    expect(saved.has('delhi')).toBe(false);
  });
});
