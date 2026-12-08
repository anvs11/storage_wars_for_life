import { isProduct, isSaleProduct, type Product, type SaleProduct } from '../game/purchases';

export interface PlatformPurchase { productID: string; purchaseToken: string; developerPayload?: string }
export interface PlatformProduct {
  id: string;
  title: string;
  description: string;
  price: string;
  priceValue: string;
  priceCurrencyCode: string;
  imageURI: string;
  getPriceCurrencyImage(size: 'small' | 'medium' | 'svg'): string;
}

interface PaymentCatalog {
  getCatalog(): Promise<PlatformProduct[]>;
  consumePurchase(token: string): Promise<void>;
}

export interface Payments extends PaymentCatalog {
  getPurchases(): Promise<PlatformPurchase[]>;
  purchase(options: {id: SaleProduct; developerPayload?: string}): Promise<PlatformPurchase>;
}

export interface SignedPayment {
  signature: string;
}

export interface SignedPayments extends PaymentCatalog {
  getPurchases(): Promise<SignedPayment>;
  purchase(options: { id: SaleProduct; developerPayload: string }): Promise<SignedPayment>;
}

export function availableOffers(entries: readonly PlatformProduct[], testOnly: boolean | 'sdk'): PlatformProduct[] {
  if (!Array.isArray(entries)) return [];
  const offers = new Map<string, PlatformProduct>();
  for (const entry of entries) {
    if (!entry || !isSaleProduct(entry.id) || typeof entry.price !== 'string' || !entry.price.trim() ||
        typeof entry.priceValue !== 'string' || !entry.priceValue.trim() ||
        typeof entry.priceCurrencyCode !== 'string' || !/^[A-Z]{3}$/.test(entry.priceCurrencyCode) ||
        (testOnly !== 'sdk' && (entry.priceCurrencyCode === 'TST') !== testOnly)) continue;
    offers.set(entry.id, entry);
  }
  return [...offers.values()];
}

// Grant returns true only when the token is already recorded or the new snapshot was committed.
export async function settlePurchase(payments: Payments, purchase: PlatformPurchase,
  grant: (id: Product, token: string) => boolean): Promise<void> {
  if (!isProduct(purchase.productID) || !purchase.purchaseToken) return;
  const product = purchase.productID;
  if (!grant(product,purchase.purchaseToken)) throw Error('Начисление ожидает сохранения.');
  if (product !== 'remove_forced_ads') await payments.consumePurchase(purchase.purchaseToken);
}
