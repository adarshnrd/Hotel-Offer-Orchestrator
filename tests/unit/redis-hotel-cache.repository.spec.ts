import type Redis from 'ioredis';
import { describe, expect, it, vi } from 'vitest';
import { CacheError } from '../../src/domain/errors/app-error';
import type { BestHotelOffer } from '../../src/domain/models/hotel';
import type { ILogger } from '../../src/domain/ports/logger.port';
import {
  FIND_BY_PRICE_RANGE_LUA,
  RedisHotelCacheRepository
} from '../../src/infrastructure/redis/redis-hotel-cache.repository';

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

class InMemoryRedisStub {
  public readonly zsets = new Map<string, Map<string, number>>();
  public readonly hashes = new Map<string, Map<string, string>>();
  public readonly strings = new Map<string, string>();
  public readonly ttls = new Map<string, number>();
  public pingResult: string | Error = 'PONG';

  public multi() {
    const ops: Array<() => unknown> = [];
    const chain = {
      del: (...keys: string[]) => {
        ops.push(() => {
          for (const key of keys) {
            this.zsets.delete(key);
            this.hashes.delete(key);
            this.strings.delete(key);
            this.ttls.delete(key);
          }
          return keys.length;
        });
        return chain;
      },
      zadd: (key: string, ...args: (string | number)[]) => {
        ops.push(() => {
          const zset = this.zsets.get(key) ?? new Map<string, number>();
          for (let i = 0; i < args.length; i += 2) {
            const score = Number(args[i]);
            const member = String(args[i + 1]);
            zset.set(member, score);
          }
          this.zsets.set(key, zset);
          return zset.size;
        });
        return chain;
      },
      hset: (key: string, ...args: string[]) => {
        ops.push(() => {
          const hash = this.hashes.get(key) ?? new Map<string, string>();
          for (let i = 0; i < args.length; i += 2) {
            const field = args[i];
            const value = args[i + 1];
            if (field !== undefined && value !== undefined) {
              hash.set(field, value);
            }
          }
          this.hashes.set(key, hash);
          return hash.size;
        });
        return chain;
      },
      expire: (key: string, ttl: number) => {
        ops.push(() => {
          this.ttls.set(key, ttl);
          return 1;
        });
        return chain;
      },
      set: (key: string, value: string, _mode?: string, ttl?: number) => {
        ops.push(() => {
          this.strings.set(key, value);
          if (ttl !== undefined) {
            this.ttls.set(key, ttl);
          }
          return 'OK';
        });
        return chain;
      },
      exec: async (): Promise<[Error | null, unknown][]> => {
        return ops.map((op) => [null, op()]);
      }
    };
    return chain;
  }

  public async eval(
    script: string,
    numKeys: number,
    metaKey: string,
    idxKey: string,
    itemsKey: string,
    minScore: string,
    maxScore: string
  ): Promise<unknown> {
    expect(script).toBe(FIND_BY_PRICE_RANGE_LUA);
    expect(numKeys).toBe(3);

    if (!this.strings.has(metaKey)) {
      return null;
    }

    const zset = this.zsets.get(idxKey);
    if (zset === undefined || zset.size === 0) {
      return [];
    }

    const min = minScore === '-inf' ? Number.NEGATIVE_INFINITY : Number(minScore);
    const max = maxScore === '+inf' ? Number.POSITIVE_INFINITY : Number(maxScore);

    const matchedMembers = Array.from(zset.entries())
      .filter(([, score]) => score >= min && score <= max)
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
      .map(([member]) => member);

    if (matchedMembers.length === 0) {
      return [];
    }

    const hash = this.hashes.get(itemsKey);
    return matchedMembers.map((member) => hash?.get(member) ?? null);
  }

  public async ping(): Promise<string> {
    if (this.pingResult instanceof Error) {
      throw this.pingResult;
    }
    return this.pingResult;
  }
}

describe('RedisHotelCacheRepository', () => {
  const sampleOffers: BestHotelOffer[] = [
    { name: 'Budget Inn', price: 3200, supplier: 'Supplier A', commissionPct: 15 },
    { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
    { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 },
    { name: 'Royal Orchid', price: 9200, supplier: 'Supplier B', commissionPct: 22 }
  ];

  it('returns null on cache miss before city is saved', async () => {
    const stub = new InMemoryRedisStub();
    const repo = new RedisHotelCacheRepository(stub as unknown as Redis, 300, createSilentLogger());

    const result = await repo.findByPriceRange('delhi', { minPrice: 4000, maxPrice: 6000 });
    expect(result).toBeNull();
  });

  it('saves offers with TTL and filters inclusively by price range inside Redis', async () => {
    const stub = new InMemoryRedisStub();
    const repo = new RedisHotelCacheRepository(stub as unknown as Redis, 300, createSilentLogger());

    await repo.saveCityOffers('  DeLhI ', sampleOffers);

    expect(stub.ttls.get('hotels:idx:delhi')).toBe(300);
    expect(stub.ttls.get('hotels:items:delhi')).toBe(300);
    expect(stub.ttls.get('hotels:meta:delhi')).toBe(300);

    const bounded = await repo.findByPriceRange('delhi', { minPrice: 5340, maxPrice: 5900 });
    expect(bounded).toEqual([
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 }
    ]);

    const minOnly = await repo.findByPriceRange('delhi', { minPrice: 5900 });
    expect(minOnly).toEqual([
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 },
      { name: 'Royal Orchid', price: 9200, supplier: 'Supplier B', commissionPct: 22 }
    ]);

    const maxOnly = await repo.findByPriceRange('delhi', { maxPrice: 4000 });
    expect(maxOnly).toEqual([
      { name: 'Budget Inn', price: 3200, supplier: 'Supplier A', commissionPct: 15 }
    ]);
  });

  it('distinguishes cached empty city results from cache miss', async () => {
    const stub = new InMemoryRedisStub();
    const repo = new RedisHotelCacheRepository(stub as unknown as Redis, 300, createSilentLogger());

    await repo.saveCityOffers('atlantis', []);

    expect(stub.zsets.has('hotels:idx:atlantis')).toBe(false);
    expect(stub.hashes.has('hotels:items:atlantis')).toBe(false);
    expect(stub.strings.has('hotels:meta:atlantis')).toBe(true);

    const result = await repo.findByPriceRange('atlantis', { minPrice: 0, maxPrice: 10000 });
    expect(result).toEqual([]);
  });

  it('throws CacheError if cached JSON is corrupted', async () => {
    const stub = new InMemoryRedisStub();
    const repo = new RedisHotelCacheRepository(stub as unknown as Redis, 300, createSilentLogger());

    await repo.saveCityOffers('delhi', sampleOffers);
    stub.hashes.get('hotels:items:delhi')?.set('holtin', '{broken-json');

    await expect(
      repo.findByPriceRange('delhi', { minPrice: 5000, maxPrice: 6000 })
    ).rejects.toThrow(CacheError);
  });

  it('reports Redis health status cleanly', async () => {
    const stub = new InMemoryRedisStub();
    const repo = new RedisHotelCacheRepository(stub as unknown as Redis, 300, createSilentLogger());

    const up = await repo.ping();
    expect(up.status).toBe('up');

    stub.pingResult = new Error('ECONNREFUSED');
    const down = await repo.ping();
    expect(down.status).toBe('down');
    expect(down.detail).toContain('ECONNREFUSED');
  });
});
