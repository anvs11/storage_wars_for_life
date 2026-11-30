import { it, expect, vi } from 'vitest';
import { settlePurchase } from './purchases';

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
