import type {
  BestHotelOffer,
  PriceRangeFilter,
  SimulateDownTarget
} from '../../domain/models/hotel';
import type { IHotelCacheRepository } from '../../domain/ports/hotel-cache.port';
import type { ILogger } from '../../domain/ports/logger.port';
import type { IOfferOrchestrator } from '../../domain/ports/offer-orchestrator.port';

export interface HotelQueryServiceDeps {
  readonly orchestrator: IOfferOrchestrator;
  readonly hotelCache: IHotelCacheRepository;
  readonly logger: ILogger;
}

export interface FindBestOffersQuery {
  readonly city: string;
  readonly minPrice?: number;
  readonly maxPrice?: number;
  readonly simulateDown?: SimulateDownTarget;
}

export class HotelQueryService {
  constructor(private readonly deps: HotelQueryServiceDeps) {}

  public async findBestOffers(query: FindBestOffersQuery): Promise<readonly BestHotelOffer[]> {
    const hasPriceFilter = query.minPrice !== undefined || query.maxPrice !== undefined;
    const aggregationOptions =
      query.simulateDown !== undefined ? { simulateDown: query.simulateDown } : undefined;

    if (!hasPriceFilter) {
      return this.deps.orchestrator.aggregateOffers(query.city, aggregationOptions);
    }

    const filter: PriceRangeFilter = {
      ...(query.minPrice !== undefined ? { minPrice: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { maxPrice: query.maxPrice } : {})
    };

    const cached = await this.deps.hotelCache.findByPriceRange(query.city, filter);
    if (cached !== null) {
      this.deps.logger.debug('Served price-filtered offers from Redis cache', {
        city: query.city,
        minPrice: query.minPrice,
        maxPrice: query.maxPrice,
        count: cached.length
      });
      return cached;
    }

    this.deps.logger.info('Redis cache miss on filtered query; warming via Temporal', {
      city: query.city,
      minPrice: query.minPrice,
      maxPrice: query.maxPrice
    });

    await this.deps.orchestrator.aggregateOffers(query.city, aggregationOptions);
    const warmed = await this.deps.hotelCache.findByPriceRange(query.city, filter);
    return warmed ?? [];
  }
}
