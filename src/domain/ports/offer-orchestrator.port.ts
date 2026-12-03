import type { BestHotelOffer, DependencyHealth, OfferAggregationOptions } from '../models/hotel';

export interface IOfferOrchestrator {
  aggregateOffers(city: string, options?: OfferAggregationOptions): Promise<readonly BestHotelOffer[]>;
  checkTemporalHealth(): Promise<DependencyHealth>;
}
