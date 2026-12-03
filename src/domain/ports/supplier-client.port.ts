import type { DependencyHealth, SupplierHotel, SupplierName } from '../models/hotel';

export interface FetchSupplierOptions {
  readonly simulateDown?: boolean;
}

export interface ISupplierClient {
  readonly supplierName: SupplierName;
  fetchHotels(city: string, options?: FetchSupplierOptions): Promise<readonly SupplierHotel[]>;
  checkHealth(): Promise<DependencyHealth>;
}
