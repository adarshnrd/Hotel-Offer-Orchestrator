import { ApplicationFailure, log, proxyActivities } from '@temporalio/workflow';
import type {
  BestHotelOffer,
  SimulateDownTarget,
  SupplierHotel
} from '../../domain/models/hotel';
import { deduplicateHotelOffers } from '../../domain/services/hotel-deduplicator';
import type { HotelActivities } from '../activities/hotel.activities';

export interface AggregateHotelOffersInput {
  readonly city: string;
  readonly simulateDown?: SimulateDownTarget;
}

const { fetchSupplierHotels, saveDeduplicatedOffers } = proxyActivities<HotelActivities>({
  startToCloseTimeout: '5 seconds',
  retry: {
    maximumAttempts: 2,
    initialInterval: '300 milliseconds',
    maximumInterval: '1 second',
    backoffCoefficient: 2
  }
});

export async function aggregateHotelOffersWorkflow(
  input: AggregateHotelOffersInput
): Promise<BestHotelOffer[]> {
  log.info('Starting hotel offer aggregation workflow', { city: input.city });

  const supplierAInput = {
    supplier: 'Supplier A' as const,
    city: input.city,
    ...(input.simulateDown === 'supplierA' ? { simulateDown: true } : {})
  };
  const supplierBInput = {
    supplier: 'Supplier B' as const,
    city: input.city,
    ...(input.simulateDown === 'supplierB' ? { simulateDown: true } : {})
  };

  const [supplierAResult, supplierBResult] = await Promise.allSettled([
    fetchSupplierHotels(supplierAInput),
    fetchSupplierHotels(supplierBInput)
  ]);

  const supplierAFailed = supplierAResult.status === 'rejected';
  const supplierBFailed = supplierBResult.status === 'rejected';

  if (supplierAFailed && supplierBFailed) {
    log.error('Both suppliers failed during aggregation', { city: input.city });
    throw ApplicationFailure.nonRetryable(
      'Both hotel suppliers are currently unavailable',
      'BOTH_SUPPLIERS_UNAVAILABLE'
    );
  }

  let offersA: readonly SupplierHotel[] = [];
  if (supplierAResult.status === 'fulfilled') {
    offersA = supplierAResult.value;
  } else {
    log.warn('Supplier A failed; degrading gracefully with Supplier B only', {
      city: input.city
    });
  }

  let offersB: readonly SupplierHotel[] = [];
  if (supplierBResult.status === 'fulfilled') {
    offersB = supplierBResult.value;
  } else {
    log.warn('Supplier B failed; degrading gracefully with Supplier A only', {
      city: input.city
    });
  }

  const deduplicated = deduplicateHotelOffers(offersA, offersB);
  await saveDeduplicatedOffers({
    city: input.city,
    offers: deduplicated
  });

  log.info('Completed hotel offer aggregation workflow', {
    city: input.city,
    offerCount: deduplicated.length,
    degraded: supplierAFailed || supplierBFailed
  });

  return deduplicated;
}
