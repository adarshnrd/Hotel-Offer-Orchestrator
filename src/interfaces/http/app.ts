import express, { type Express } from 'express';
import type { ILogger } from '../../domain/ports/logger.port';
import type { HealthController } from './controllers/health.controller';
import type { HotelController } from './controllers/hotel.controller';
import type { MockSupplierController } from './controllers/mock-supplier.controller';
import { createErrorHandlerMiddleware } from './middleware/error-handler.middleware';
import { createRequestLoggerMiddleware } from './middleware/request-logger.middleware';
import { createHealthRoutes } from './routes/health.routes';
import { createHotelRoutes } from './routes/hotel.routes';
import { createSupplierRoutes } from './routes/supplier.routes';

export interface HttpAppDeps {
  readonly hotelController: HotelController;
  readonly healthController: HealthController;
  readonly supplierAController: MockSupplierController;
  readonly supplierBController: MockSupplierController;
  readonly logger: ILogger;
  readonly isProduction: boolean;
}

export function createHttpApp(deps: HttpAppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.use(createRequestLoggerMiddleware(deps.logger));

  app.use(createHealthRoutes(deps.healthController));
  app.use(
    createSupplierRoutes({
      supplierAController: deps.supplierAController,
      supplierBController: deps.supplierBController
    })
  );
  app.use(createHotelRoutes(deps.hotelController));

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.path} not found`
      }
    });
  });

  app.use(createErrorHandlerMiddleware(deps.logger, deps.isProduction));
  return app;
}
