import { products, type Product } from '../game/purchases';

export interface PlatformPurchase { productID: string; purchaseToken: string }
export interface PlatformProduct { id: string; price: string; imageURI: string }
export interface Payments {
  getCatalog(): Promise<PlatformProduct[]>;
  getPurchases(): Promise<PlatformPurchase[]>;
  purchase(options: {id: Product}): Promise<PlatformPurchase>;
  consumePurchase(token: string): Promise<void>;
}

// Grant returns true only when the token is already recorded or the new snapshot was committed.
export async function settlePurchase(payments: Payments, purchase: PlatformPurchase,
  grant: (id: Product, token: string) => boolean): Promise<void> {
  if (!Object.hasOwn(products,purchase.productID) || !purchase.purchaseToken) return;
  const product = purchase.productID as Product;
  if (!grant(product,purchase.purchaseToken)) throw Error('Начисление ожидает сохранения.');
  if (product !== 'remove_forced_ads') await payments.consumePurchase(purchase.purchaseToken);
}
