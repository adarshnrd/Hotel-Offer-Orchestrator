import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../src/domain/errors/app-error';
import { loadDotEnvIfPresent, loadEnv } from '../../src/infrastructure/config/env';

describe('loadEnv', () => {
  it('applies sensible defaults when env is empty', () => {
    const config = loadEnv({});

    expect(config).toEqual({
      port: 3000,
      nodeEnv: 'development',
      logLevel: 'info',
      redisUrl: 'redis://localhost:6379',
      redisCacheTtlSeconds: 300,
      temporalAddress: 'localhost:7233',
      temporalNamespace: 'default',
      temporalTaskQueue: 'hotel-offers',
      supplierAUrl: 'http://localhost:3000/supplierA/hotels',
      supplierBUrl: 'http://localhost:3000/supplierB/hotels',
      supplierTimeoutMs: 2000,
      supplierAHealthy: true,
      supplierBHealthy: true,
      enableSupplierFaultInjection: true
    });
  });

  it('parses boolean string flags accurately without coercing "false" to true', () => {
    const config = loadEnv({
      PORT: '4000',
      NODE_ENV: 'production',
      SUPPLIER_A_HEALTHY: 'false',
      SUPPLIER_B_HEALTHY: 'true',
      ENABLE_SUPPLIER_FAULT_INJECTION: 'false'
    });

    expect(config.port).toBe(4000);
    expect(config.nodeEnv).toBe('production');
    expect(config.supplierAHealthy).toBe(false);
    expect(config.supplierBHealthy).toBe(true);
    expect(config.enableSupplierFaultInjection).toBe(false);
  });

  it('throws ValidationError on invalid port or negative timeout', () => {
    expect(() => loadEnv({ PORT: 'not-a-number' })).toThrow(ValidationError);
    expect(() => loadEnv({ SUPPLIER_TIMEOUT_MS: '-100' })).toThrow(ValidationError);
    expect(() => loadEnv({ SUPPLIER_A_HEALTHY: 'yes' })).toThrow(ValidationError);
    expect(() => loadEnv({ REDIS_URL: 'not-a-url' })).toThrow(ValidationError);
  });

  it('loads unset variables from a .env file without overwriting existing process.env keys', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-env-'));
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(
      envPath,
      '# comment\nTEST_DOTENV_A=hello\nTEST_DOTENV_B="quoted"\nTEST_DOTENV_EXISTING=from_file\n'
    );

    const prevExisting = process.env.TEST_DOTENV_EXISTING;
    process.env.TEST_DOTENV_EXISTING = 'from_shell';

    try {
      loadDotEnvIfPresent(envPath);
      expect(process.env.TEST_DOTENV_A).toBe('hello');
      expect(process.env.TEST_DOTENV_B).toBe('quoted');
      expect(process.env.TEST_DOTENV_EXISTING).toBe('from_shell');
    } finally {
      delete process.env.TEST_DOTENV_A;
      delete process.env.TEST_DOTENV_B;
      if (prevExisting === undefined) {
        delete process.env.TEST_DOTENV_EXISTING;
      } else {
        process.env.TEST_DOTENV_EXISTING = prevExisting;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
