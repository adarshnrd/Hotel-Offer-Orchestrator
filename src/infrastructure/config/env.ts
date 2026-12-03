import fs from 'fs';
import { z } from 'zod';
import { ValidationError } from '../../domain/errors/app-error';

export type NodeEnv = 'development' | 'production' | 'test';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface AppConfig {
  readonly port: number;
  readonly nodeEnv: NodeEnv;
  readonly logLevel: LogLevel;
  readonly redisUrl: string;
  readonly redisCacheTtlSeconds: number;
  readonly temporalAddress: string;
  readonly temporalNamespace: string;
  readonly temporalTaskQueue: string;
  readonly supplierAUrl: string;
  readonly supplierBUrl: string;
  readonly supplierTimeoutMs: number;
  readonly supplierAHealthy: boolean;
  readonly supplierBHealthy: boolean;
  readonly enableSupplierFaultInjection: boolean;
}

function envBoolean(defaultValue: boolean): z.ZodType<boolean, z.ZodTypeDef, unknown> {
  return z
    .enum(['true', 'false'])
    .optional()
    .transform((val) => (val === undefined ? defaultValue : val === 'true'));
}

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  REDIS_URL: z.string().url().default('redis://localhost:6379'),
  REDIS_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  TEMPORAL_ADDRESS: z.string().trim().min(1).default('localhost:7233'),
  TEMPORAL_NAMESPACE: z.string().trim().min(1).default('default'),
  TEMPORAL_TASK_QUEUE: z.string().trim().min(1).default('hotel-offers'),
  SUPPLIER_A_URL: z.string().url().default('http://localhost:3000/supplierA/hotels'),
  SUPPLIER_B_URL: z.string().url().default('http://localhost:3000/supplierB/hotels'),
  SUPPLIER_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  SUPPLIER_A_HEALTHY: envBoolean(true),
  SUPPLIER_B_HEALTHY: envBoolean(true),
  ENABLE_SUPPLIER_FAULT_INJECTION: envBoolean(true)
});

export function loadDotEnvIfPresent(filePath = '.env'): void {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function loadEnv(rawEnv: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    throw new ValidationError('Invalid environment configuration', parsed.error.flatten().fieldErrors);
  }

  const data = parsed.data;
  return {
    port: data.PORT,
    nodeEnv: data.NODE_ENV,
    logLevel: data.LOG_LEVEL,
    redisUrl: data.REDIS_URL,
    redisCacheTtlSeconds: data.REDIS_CACHE_TTL_SECONDS,
    temporalAddress: data.TEMPORAL_ADDRESS,
    temporalNamespace: data.TEMPORAL_NAMESPACE,
    temporalTaskQueue: data.TEMPORAL_TASK_QUEUE,
    supplierAUrl: data.SUPPLIER_A_URL,
    supplierBUrl: data.SUPPLIER_B_URL,
    supplierTimeoutMs: data.SUPPLIER_TIMEOUT_MS,
    supplierAHealthy: data.SUPPLIER_A_HEALTHY,
    supplierBHealthy: data.SUPPLIER_B_HEALTHY,
    enableSupplierFaultInjection: data.ENABLE_SUPPLIER_FAULT_INJECTION
  };
}
