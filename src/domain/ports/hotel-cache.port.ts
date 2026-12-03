import type { BestHotelOffer, DependencyHealth, PriceRangeFilter } from '../models/hotel';

export interface IHotelCacheRepository {
  saveCityOffers(city: string, offers: readonly BestHotelOffer[]): Promise<void>;
  findByPriceRange(city: string, filter: PriceRangeFilter): Promise<readonly BestHotelOffer[] | null>;
  ping(): Promise<DependencyHealth>;
}
