export type SupplierName = 'Supplier A' | 'Supplier B';
export type SimulateDownTarget = 'supplierA' | 'supplierB';

export interface SupplierHotel {
  readonly hotelId: string;
  readonly name: string;
  readonly price: number;
  readonly city: string;
  readonly commissionPct: number;
}

export interface BestHotelOffer {
  readonly name: string;
  readonly price: number;
  readonly supplier: SupplierName;
  readonly commissionPct: number;
}

export interface PriceRangeFilter {
  readonly minPrice?: number;
  readonly maxPrice?: number;
}

export interface OfferAggregationOptions {
  readonly simulateDown?: SimulateDownTarget;
}

export interface DependencyHealth {
  readonly status: 'up' | 'down';
  readonly latencyMs: number;
  readonly detail?: string;
}

export interface HealthReport {
  readonly status: 'ok' | 'degraded' | 'down';
  readonly timestamp: string;
  readonly dependencies: {
    readonly supplierA: DependencyHealth;
    readonly supplierB: DependencyHealth;
    readonly redis: DependencyHealth;
    readonly temporal: DependencyHealth;
  };
}
