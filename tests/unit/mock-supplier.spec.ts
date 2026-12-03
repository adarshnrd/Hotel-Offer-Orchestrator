import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MockSupplierController } from '../../src/interfaces/http/controllers/mock-supplier.controller';
import { SUPPLIER_A_HOTELS, SUPPLIER_B_HOTELS } from '../../src/interfaces/http/data/mock-hotels.data';
import { createSupplierRoutes } from '../../src/interfaces/http/routes/supplier.routes';

function buildTestApp(options?: { healthyA?: boolean; healthyB?: boolean; faultInjection?: boolean }) {
  const app = express();
  const supplierAController = new MockSupplierController({
    supplierCode: 'supplierA',
    hotels: SUPPLIER_A_HOTELS,
    isHealthy: () => options?.healthyA ?? true,
    enableFaultInjection: options?.faultInjection ?? true
  });
  const supplierBController = new MockSupplierController({
    supplierCode: 'supplierB',
    hotels: SUPPLIER_B_HOTELS,
    isHealthy: () => options?.healthyB ?? true,
    enableFaultInjection: options?.faultInjection ?? true
  });
  app.use(createSupplierRoutes({ supplierAController, supplierBController }));
  return app;
}

describe('Mock Supplier Routes', () => {
  it('returns all offers when city query is omitted and filters case-insensitively when provided', async () => {
    const app = buildTestApp();

    const allRes = await request(app).get('/supplierA/hotels');
    expect(allRes.status).toBe(200);
    expect(allRes.body).toHaveLength(SUPPLIER_A_HOTELS.length);

    const delhiRes = await request(app).get('/supplierB/hotels?city=%20DeLhI%20');
    expect(delhiRes.status).toBe(200);
    expect(delhiRes.body.every((h: { city: string }) => h.city === 'delhi')).toBe(true);
    expect(delhiRes.body.length).toBeGreaterThan(0);

    const emptyRes = await request(app).get('/supplierA/hotels?city=atlantis');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual([]);
  });

  it('simulates supplier outage via health flag, query param, or header when enabled', async () => {
    const healthyApp = buildTestApp();
    expect((await request(healthyApp).get('/supplierA/hotels?fail=true')).status).toBe(503);
    expect(
      (await request(healthyApp).get('/supplierB/hotels').set('x-simulate-down', 'supplierB')).status
    ).toBe(503);
    expect(
      (await request(healthyApp).get('/supplierA/hotels').set('x-simulate-down', 'supplierB')).status
    ).toBe(200);

    const unhealthyApp = buildTestApp({ healthyA: false });
    expect((await request(unhealthyApp).get('/supplierA/hotels')).status).toBe(503);

    const lockedApp = buildTestApp({ faultInjection: false });
    expect((await request(lockedApp).get('/supplierA/hotels?fail=true')).status).toBe(200);
  });
});
