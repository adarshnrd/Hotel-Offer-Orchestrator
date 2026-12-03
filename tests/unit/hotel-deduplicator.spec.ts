import { describe, expect, it } from 'vitest';
import type { SupplierHotel } from '../../src/domain/models/hotel';
import { deduplicateHotelOffers } from '../../src/domain/services/hotel-deduplicator';

describe('deduplicateHotelOffers', () => {
  it('picks the cheaper supplier for overlapping hotels and keeps unique ones', () => {
    const supplierA: SupplierHotel[] = [
      { hotelId: 'a1', name: 'Holtin', price: 6000, city: 'delhi', commissionPct: 10 },
      { hotelId: 'a2', name: 'Radison', price: 5900, city: 'delhi', commissionPct: 13 },
      { hotelId: 'a3', name: 'Grand Palace', price: 7500, city: 'delhi', commissionPct: 12 }
    ];
    const supplierB: SupplierHotel[] = [
      { hotelId: 'b1', name: 'Holtin', price: 5340, city: 'delhi', commissionPct: 20 },
      { hotelId: 'b2', name: 'Radison', price: 6200, city: 'delhi', commissionPct: 18 },
      { hotelId: 'b3', name: 'Metro Stay', price: 4100, city: 'delhi', commissionPct: 16 }
    ];

    const result = deduplicateHotelOffers(supplierA, supplierB);

    expect(result).toEqual([
      { name: 'Metro Stay', price: 4100, supplier: 'Supplier B', commissionPct: 16 },
      { name: 'Holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 },
      { name: 'Radison', price: 5900, supplier: 'Supplier A', commissionPct: 13 },
      { name: 'Grand Palace', price: 7500, supplier: 'Supplier A', commissionPct: 12 }
    ]);
  });

  it('normalizes case and surrounding whitespace when matching hotel names', () => {
    const supplierA: SupplierHotel[] = [
      { hotelId: 'a1', name: '  Holtin  ', price: 5500, city: 'delhi', commissionPct: 10 }
    ];
    const supplierB: SupplierHotel[] = [
      { hotelId: 'b1', name: 'holtin', price: 5340, city: 'delhi', commissionPct: 20 }
    ];

    expect(deduplicateHotelOffers(supplierA, supplierB)).toEqual([
      { name: 'holtin', price: 5340, supplier: 'Supplier B', commissionPct: 20 }
    ]);
  });

  it('breaks exact price ties by higher commissionPct and then Supplier A', () => {
    const supplierA: SupplierHotel[] = [
      { hotelId: 'a1', name: 'Budget Inn', price: 3200, city: 'delhi', commissionPct: 10 },
      { hotelId: 'a2', name: 'Twin Towers', price: 4000, city: 'delhi', commissionPct: 15 }
    ];
    const supplierB: SupplierHotel[] = [
      { hotelId: 'b1', name: 'Budget Inn', price: 3200, city: 'delhi', commissionPct: 15 },
      { hotelId: 'b2', name: 'Twin Towers', price: 4000, city: 'delhi', commissionPct: 15 }
    ];

    expect(deduplicateHotelOffers(supplierA, supplierB)).toEqual([
      { name: 'Budget Inn', price: 3200, supplier: 'Supplier B', commissionPct: 15 },
      { name: 'Twin Towers', price: 4000, supplier: 'Supplier A', commissionPct: 15 }
    ]);
  });

  it('handles single-supplier duplicates and empty inputs cleanly', () => {
    const supplierA: SupplierHotel[] = [
      { hotelId: 'a1', name: 'Solo', price: 5000, city: 'delhi', commissionPct: 10 },
      { hotelId: 'a2', name: 'Solo', price: 4500, city: 'delhi', commissionPct: 12 }
    ];

    expect(deduplicateHotelOffers(supplierA, [])).toEqual([
      { name: 'Solo', price: 4500, supplier: 'Supplier A', commissionPct: 12 }
    ]);
    expect(deduplicateHotelOffers([], [])).toEqual([]);
  });
});
