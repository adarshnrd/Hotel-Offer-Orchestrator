import type Redis from 'ioredis';
import { z } from 'zod';
import { CacheError } from '../../domain/errors/app-error';
import type { BestHotelOffer, DependencyHealth, PriceRangeFilter } from '../../domain/models/hotel';
import type { IHotelCacheRepository } from '../../domain/ports/hotel-cache.port';
import type { ILogger } from '../../domain/ports/logger.port';

const bestHotelOfferSchema = z.object({
  name: z.string().min(1),
  price: z.number().finite().nonnegative(),
  supplier: z.enum(['Supplier A', 'Supplier B']),
  commissionPct: z.number().finite().nonnegative()
});

export const FIND_BY_PRICE_RANGE_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return nil
end
local members = redis.call('ZRANGEBYSCORE', KEYS[2], ARGV[1], ARGV[2])
if #members == 0 then
  return {}
end
return redis.call('HMGET', KEYS[3], unpack(members))
`.trim();

function normalizeCityKey(city: string): string {
  return city.trim().toLowerCase();
}

function buildRedisKeys(city: string): {
  readonly idxKey: string;
  readonly itemsKey: string;
  readonly metaKey: string;
} {
  const cityKey = normalizeCityKey(city);
  return {
    idxKey: `hotels:idx:${cityKey}`,
    itemsKey: `hotels:items:${cityKey}`,
    metaKey: `hotels:meta:${cityKey}`
  };
}

export class RedisHotelCacheRepository implements IHotelCacheRepository {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
    private readonly logger: ILogger
  ) {}

  public async saveCityOffers(city: string, offers: readonly BestHotelOffer[]): Promise<void> {
    const { idxKey, itemsKey, metaKey } = buildRedisKeys(city);
    const multi = this.redis.multi();

    multi.del(idxKey, itemsKey, metaKey);

    if (offers.length > 0) {
      const zaddArgs: (string | number)[] = [];
      const hsetArgs: string[] = [];

      for (const offer of offers) {
        const memberKey = offer.name.trim().toLowerCase();
        zaddArgs.push(offer.price, memberKey);
        hsetArgs.push(memberKey, JSON.stringify(offer));
      }

      multi.zadd(idxKey, ...zaddArgs);
      multi.hset(itemsKey, ...hsetArgs);
      multi.expire(idxKey, this.ttlSeconds);
      multi.expire(itemsKey, this.ttlSeconds);
    }

    multi.set(
      metaKey,
      JSON.stringify({ cachedAt: new Date().toISOString(), count: offers.length }),
      'EX',
      this.ttlSeconds
    );

    let results: [Error | null, unknown][] | null;
    try {
      results = await multi.exec();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Failed to persist city offers in Redis', { city, error: message });
      throw new CacheError('Failed to persist city offers in Redis', { city });
    }

    if (results === null) {
      throw new CacheError('Redis transaction aborted while saving city offers', { city });
    }

    for (const [cmdError] of results) {
      if (cmdError !== null) {
        this.logger.error('Redis command error during saveCityOffers', {
          city,
          error: cmdError.message
        });
        throw new CacheError('Failed to save city offers cleanly in Redis', { city });
      }
    }

    this.logger.debug('Saved deduplicated offers to Redis', {
      city: normalizeCityKey(city),
      count: offers.length,
      ttlSeconds: this.ttlSeconds
    });
  }

  public async findByPriceRange(
    city: string,
    filter: PriceRangeFilter
  ): Promise<readonly BestHotelOffer[] | null> {
    const { idxKey, itemsKey, metaKey } = buildRedisKeys(city);
    const minScore = filter.minPrice !== undefined ? String(filter.minPrice) : '-inf';
    const maxScore = filter.maxPrice !== undefined ? String(filter.maxPrice) : '+inf';

    let rawResult: unknown;
    try {
      rawResult = await this.redis.eval(
        FIND_BY_PRICE_RANGE_LUA,
        3,
        metaKey,
        idxKey,
        itemsKey,
        minScore,
        maxScore
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Redis Lua range filter failed', { city, minScore, maxScore, error: message });
      throw new CacheError('Failed to filter hotel offers in Redis', { city });
    }

    if (rawResult === null) {
      return null;
    }

    if (!Array.isArray(rawResult)) {
      throw new CacheError('Unexpected Redis Lua response shape', { city });
    }

    const offers: BestHotelOffer[] = [];
    for (const entry of rawResult) {
      if (typeof entry !== 'string') {
        continue;
      }
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(entry);
      } catch {
        throw new CacheError('Corrupted JSON payload stored in Redis hotel cache', { city });
      }
      const validated = bestHotelOfferSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new CacheError('Invalid hotel offer shape stored in Redis cache', { city });
      }
      offers.push(validated.data);
    }

    return offers;
  }

  public async ping(): Promise<DependencyHealth> {
    const startedAt = Date.now();
    try {
      const reply = await this.redis.ping();
      const latencyMs = Date.now() - startedAt;
      if (reply === 'PONG') {
        return { status: 'up', latencyMs };
      }
      return { status: 'down', latencyMs, detail: `Unexpected ping reply: ${reply}` };
    } catch (err: unknown) {
      const latencyMs = Date.now() - startedAt;
      const detail = err instanceof Error ? err.message : String(err);
      return { status: 'down', latencyMs, detail };
    }
  }
}
