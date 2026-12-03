import type { Request, Response } from 'express';
import type { SimulateDownTarget, SupplierHotel } from '../../../domain/models/hotel';

export interface MockSupplierControllerDeps {
  readonly supplierCode: SimulateDownTarget;
  readonly hotels: readonly SupplierHotel[];
  readonly isHealthy: () => boolean;
  readonly enableFaultInjection: boolean;
}

export class MockSupplierController {
  constructor(private readonly deps: MockSupplierControllerDeps) {}

  public readonly listHotels = (req: Request, res: Response): void => {
    const queryFail = req.query.fail === 'true';
    const headerFail = req.header('x-simulate-down') === this.deps.supplierCode;
    const simulatedOutage = this.deps.enableFaultInjection && (queryFail || headerFail);

    if (!this.deps.isHealthy() || simulatedOutage) {
      res.status(503).json({
        error: {
          code: 'SUPPLIER_UNAVAILABLE',
          message: `${this.deps.supplierCode} is temporarily unavailable`
        }
      });
      return;
    }

    const rawCity = req.query.city;
    if (typeof rawCity === 'string' && rawCity.trim().length > 0) {
      const normalizedCity = rawCity.trim().toLowerCase();
      const filtered = this.deps.hotels.filter(
        (hotel) => hotel.city.trim().toLowerCase() === normalizedCity
      );
      res.status(200).json(filtered);
      return;
    }

    res.status(200).json(this.deps.hotels);
  };
}
