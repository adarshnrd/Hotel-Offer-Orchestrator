import { Connection } from '@temporalio/client';
import { NativeConnection } from '@temporalio/worker';
import type { ILogger } from '../../domain/ports/logger.port';

export interface TemporalConnectOptions {
  readonly address: string;
  readonly logger: ILogger;
  readonly maxAttempts?: number;
  readonly retryDelayMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectWithRetry<T>(
  label: string,
  connectFn: () => Promise<T>,
  options: TemporalConnectOptions
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 15;
  const retryDelayMs = options.retryDelayMs ?? 2000;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const connection = await connectFn();
      options.logger.info(`${label} connected to Temporal`, {
        address: options.address,
        attempt
      });
      return connection;
    } catch (err: unknown) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      options.logger.warn(`${label} failed to connect to Temporal; retrying`, {
        address: options.address,
        attempt,
        maxAttempts,
        error: message
      });
      if (attempt < maxAttempts) {
        await delay(retryDelayMs);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`${label} failed to connect to Temporal at ${options.address}`);
}

export function connectTemporalClient(options: TemporalConnectOptions): Promise<Connection> {
  return connectWithRetry(
    'TemporalClient',
    () => Connection.connect({ address: options.address }),
    options
  );
}

export function connectTemporalWorkerNative(
  options: TemporalConnectOptions
): Promise<NativeConnection> {
  return connectWithRetry(
    'TemporalWorker',
    () => NativeConnection.connect({ address: options.address }),
    options
  );
}
