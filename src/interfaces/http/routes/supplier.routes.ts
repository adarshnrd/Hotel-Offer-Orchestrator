import { Router } from 'express';
import type { MockSupplierController } from '../controllers/mock-supplier.controller';

export interface SupplierRouterDeps {
  readonly supplierAController: MockSupplierController;
  readonly supplierBController: MockSupplierController;
}

export function createSupplierRoutes(deps: SupplierRouterDeps): Router {
  const router = Router();
  router.get('/supplierA/hotels', deps.supplierAController.listHotels);
  router.get('/supplierB/hotels', deps.supplierBController.listHotels);
  return router;
}
