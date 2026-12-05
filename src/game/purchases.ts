export const products = {
  coins_25000: 'Стартовый капитал · 25 000 игровых ₽',
  coins_70000: 'Оборотный капитал · 70 000 игровых ₽',
  coins_150000: 'Большой капитал · 150 000 игровых ₽',
  review_protection_7d: 'Защита рейтинга на 7 игровых дней',
} as const;

export type SaleProduct = keyof typeof products;
export type Product = SaleProduct | 'remove_forced_ads';
export function isProduct(value: unknown): value is Product {
  return value === 'remove_forced_ads' || isSaleProduct(value);
}

export function isSaleProduct(value: unknown): value is SaleProduct {
  return typeof value === 'string' && Object.hasOwn(products, value);
}

export interface Receipt { readonly productID: Product; readonly purchaseToken: string; readonly day: number }
export function validReceipt(value: unknown): value is Receipt {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<Receipt>;
  return isProduct(r.productID) &&
    typeof r.purchaseToken === 'string' && r.purchaseToken.length > 0 && r.purchaseToken.length <= 4096 &&
    Number.isSafeInteger(r.day) && Number(r.day) >= 1;
}

export function entitlement(receipts: readonly Receipt[], id: Product, day: number): boolean {
  return receipts.some(r => r.productID === id && (id === 'remove_forced_ads' ||
    id === 'review_protection_7d' && day >= r.day && day - r.day < 7));
}
