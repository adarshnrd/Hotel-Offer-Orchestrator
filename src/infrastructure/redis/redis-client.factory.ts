import Redis from 'ioredis';
import type { ILogger } from '../../domain/ports/logger.port';

export function createRedisClient(redisUrl: string, logger: ILogger): Redis {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    retryStrategy(times: number): number {
      return Math.min(times * 250, 2000);
    }
  });

  client.on('error', (err: Error) => {
    logger.error('Redis client error', { error: err.message });
  });

  client.on('connect', () => {
    logger.info('Redis client connected');
  });

  return client;
}
