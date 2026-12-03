import type { NextFunction, Request, Response } from 'express';
import type { HotelQueryService } from '../../../application/services/hotel-query.service';
import { parseHotelQuery } from '../validators/hotel-query.validator';

export interface HotelControllerDeps {
  readonly hotelQueryService: HotelQueryService;
  readonly enableFaultInjection: boolean;
}

export class HotelController {
  constructor(private readonly deps: HotelControllerDeps) {}

  public readonly listHotels = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const query = parseHotelQuery(req, this.deps.enableFaultInjection);
      const offers = await this.deps.hotelQueryService.findBestOffers(query);
      res.status(200).json(offers);
    } catch (err: unknown) {
      next(err);
    }
  };
}
