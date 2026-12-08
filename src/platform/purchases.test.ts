import { it, expect, vi } from 'vitest';
import { availableOffers, settlePurchase, type PlatformProduct } from './purchases';

it('B01 filters incomplete and unknown SKUs, keeps SDK TST prices and excludes production currency', () => {
  const known: PlatformProduct = {
    id: 'coins_25000', title: 'Starter capital', description: '25 000 in-game rubles',
    price: '49 TST', priceValue: '49', priceCurrencyCode: 'TST', imageURI: '',
    getPriceCurrencyImage: () => 'https://example.test/tst.svg',
  };
  const other = { ...known, id: 'review_protection_7d', title: 'Защита рейтинга', price: '79 ЯН', priceValue: '79', priceCurrencyCode: 'YAN' };
  const unknown = { ...known, id: 'unreleased' };
  const retired = { ...known, id: 'remove_forced_ads' };
  const invalid = { ...known, id: 'coins_70000', price: '', priceValue: '' };
  expect(availableOffers([], true)).toEqual([]);
  expect(availableOffers([unknown, known, invalid, other, known, retired], true)).toEqual([known]);
  expect(availableOffers([known, other], false)).toEqual([other]);
  expect(availableOffers([known, other, retired, unknown], 'sdk')).toEqual([known, other]);
});

it('повторяет непогашенную покупку после ошибки записи и ошибки SDK',async () => {
  const purchase = {productID:'coins_70000',purchaseToken:'one'};
  const consumePurchase = vi.fn().mockRejectedValueOnce(Error('сеть')).mockResolvedValue(undefined);
  const payments = {getCatalog:async()=>[],purchase:async()=>purchase,getPurchases:async()=>[purchase],consumePurchase};
  const ledger = new Set<string>();
  let credited = 0;
  const grant = (_id:string, token:string) => {
    if (!ledger.has(token)) { credited+=70000; ledger.add(token); }
    return true;
  };
  await expect(settlePurchase(payments,purchase,()=>false)).rejects.toThrow();
  expect(consumePurchase).not.toHaveBeenCalled();
  await expect(settlePurchase(payments,purchase,grant)).rejects.toThrow();
  await settlePurchase(payments,(await payments.getPurchases())[0]!,grant);
  expect(credited).toBe(70000);
  await settlePurchase(payments,{productID:'remove_forced_ads',purchaseToken:'right'},()=>true);
  expect(consumePurchase).toHaveBeenCalledTimes(2);
});
