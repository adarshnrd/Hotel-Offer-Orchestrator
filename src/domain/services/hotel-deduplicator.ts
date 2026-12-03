import type { BestHotelOffer, SupplierHotel, SupplierName } from '../models/hotel';

function normalizeHotelKey(name: string): string {
  return name.trim().toLowerCase();
}

function isBetterOffer(candidate: BestHotelOffer, current: BestHotelOffer): boolean {
  if (candidate.price !== current.price) {
    return candidate.price < current.price;
  }
  if (candidate.commissionPct !== current.commissionPct) {
    return candidate.commissionPct > current.commissionPct;
  }
  return candidate.supplier === 'Supplier A' && current.supplier !== 'Supplier A';
}

function mergeSupplierList(
  bestByKey: Map<string, BestHotelOffer>,
  offers: readonly SupplierHotel[],
  supplier: SupplierName
): void {
  for (const offer of offers) {
    const trimmedName = offer.name.trim();
    if (trimmedName.length === 0) {
      continue;
    }

    const key = normalizeHotelKey(trimmedName);
    const candidate: BestHotelOffer = {
      name: trimmedName,
      price: offer.price,
      supplier,
      commissionPct: offer.commissionPct
    };

    const existing = bestByKey.get(key);
    if (existing === undefined || isBetterOffer(candidate, existing)) {
      bestByKey.set(key, candidate);
    }
  }
}

export function deduplicateHotelOffers(
  supplierAOffers: readonly SupplierHotel[],
  supplierBOffers: readonly SupplierHotel[]
): BestHotelOffer[] {
  const bestByKey = new Map<string, BestHotelOffer>();

  mergeSupplierList(bestByKey, supplierAOffers, 'Supplier A');
  mergeSupplierList(bestByKey, supplierBOffers, 'Supplier B');

  return Array.from(bestByKey.values()).sort((a, b) => {
    if (a.price !== b.price) {
      return a.price - b.price;
    }
    return a.name.localeCompare(b.name);
  });
}
