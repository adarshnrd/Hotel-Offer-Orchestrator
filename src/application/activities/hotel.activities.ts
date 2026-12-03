import { Context } from '@temporalio/activity';
import type { BestHotelOffer, SupplierHotel, SupplierName } from '../../domain/models/hotel';
import type { IHotelCacheRepository } from '../../domain/ports/hotel-cache.port';
import type { ILogger } from '../../domain/ports/logger.port';
import type { ISupplierClient } from '../../domain/ports/supplier-client.port';

export interface HotelActivityDeps {
  readonly supplierAClient: ISupplierClient;
  readonly supplierBClient: ISupplierClient;
  readonly hotelCache: IHotelCacheRepository;
  readonly logger: ILogger;
}

export interface FetchSupplierHotelsInput {
  readonly supplier: SupplierName;
  readonly city: string;
  readonly simulateDown?: boolean;
}

export interface SaveDeduplicatedOffersInput {
  readonly city: string;
  readonly offers: readonly BestHotelOffer[];
}

function getAttemptNumber(): number {
  try {
    return Context.current().info.attempt;
  } catch {
    return 1;
  }
}

export function createHotelActivities(deps: HotelActivityDeps) {
  return {
    async fetchSupplierHotels(input: FetchSupplierHotelsInput): Promise<readonly SupplierHotel[]> {
      const client =
        input.supplier === 'Supplier A' ? deps.supplierAClient : deps.supplierBClient;
      const attempt = getAttemptNumber();
      const startedAt = Date.now();

      deps.logger.info('Activity fetchSupplierHotels started', {
        supplier: input.supplier,
        city: input.city,
        attempt
      });

      try {
        const fetchOptions =
          input.simulateDown !== undefined ? { simulateDown: input.simulateDown } : undefined;
        const hotels = await client.fetchHotels(input.city, fetchOptions);
        deps.logger.info('Activity fetchSupplierHotels succeeded', {
          supplier: input.supplier,
          city: input.city,
          count: hotels.length,
          durationMs: Date.now() - startedAt,
          attempt
        });
        return hotels;
      } catch (err: unknown) {
        deps.logger.error('Activity fetchSupplierHotels failed', {
          supplier: input.supplier,
          city: input.city,
          durationMs: Date.now() - startedAt,
          attempt,
          error: err instanceof Error ? err.message : String(err)
        });
        throw err;
      }
    },

    async saveDeduplicatedOffers(input: SaveDeduplicatedOffersInput): Promise<void> {
      const startedAt = Date.now();
      await deps.hotelCache.saveCityOffers(input.city, input.offers);
      deps.logger.info('Activity saveDeduplicatedOffers succeeded', {
        city: input.city,
        count: input.offers.length,
        durationMs: Date.now() - startedAt
      });
    }
  };
}

export type HotelActivities = ReturnType<typeof createHotelActivities>;
