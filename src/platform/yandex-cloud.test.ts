import { expect, it, vi } from 'vitest';
import { applyCommand, newGame, type Stage7State } from '../game/stage7-engine';
import { profileFrame } from '../game/profile-frame';
import { decodeStage7Snapshot } from './stage7-save';
import { CloudConflict, cloudStartupState, openCloudProfile, settleCloudPurchase, yandexPurchaseAllowed, yandexTestPayload } from './yandex-cloud';

const starter = () => applyCommand(newGame(42), { type: 'skipStory', expectedRevision: 0 });
function fixture() {
  let data: Record<string, unknown> = {};
  const player = {
    isAuthorized: () => true, getUniqueID: () => 'fixture',
    getData: vi.fn(async () => data),
    setData: vi.fn(async (next: Record<string, unknown>, flush: boolean) => {
      expect(flush).toBe(true);
      data = next;
    }),
  };
  return {
    player, consumePurchase: vi.fn(async () => {}),
    snapshot: () => decodeStage7Snapshot(Object.values(data)[0] as string | null),
  };
}
const coinPack = { productID: 'coins_25000', purchaseToken: 'one' };

it('separates production purchases from the known TST context without requiring a production payload', () => {
  expect(yandexPurchaseAllowed('production', coinPack)).toBe(true);
  expect(yandexPurchaseAllowed('production', { ...coinPack, developerPayload: 'previous-version' })).toBe(true);
  expect(yandexPurchaseAllowed('production', { ...coinPack, developerPayload: yandexTestPayload })).toBe(false);
  expect(yandexPurchaseAllowed('tst', coinPack)).toBe(false);
});

it('uses independent cloud keys for production and TST', async () => {
  const storage = fixture();
  await openCloudProfile(storage.player, 'production');
  expect(storage.player.getData).toHaveBeenCalledWith(['storageWarsProfileV1']);
  await openCloudProfile(storage.player, 'tst');
  expect(storage.player.getData).toHaveBeenCalledWith(['storageWarsProfileTst']);
});

it('preserves preferences in the production cloud profile and restores them on another device', async () => {
  const storage = fixture();
  const values = ['en', '1', '0'];
  const preferences = { read: () => values, restore: vi.fn() };
  const profile = await openCloudProfile(storage.player, 'production', preferences);
  await profile.commit(starter());
  const other = { read: () => [null, null, null], restore: vi.fn() };
  await openCloudProfile(storage.player, 'production', other);
  expect(other.restore).toHaveBeenCalledWith(values);
});

it('does not consume when account verification fails after the cloud write', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player, 'production');
  const verify = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new CloudConflict());
  await expect(settleCloudPurchase(profile, starter(), coinPack, storage, vi.fn(), verify)).rejects.toBeInstanceOf(CloudConflict);
  expect(storage.snapshot()?.paidBalance).toBe(25_000);
  expect(storage.consumePurchase).not.toHaveBeenCalled();
});

it('does not consume purchases if the confirmed profile exceeds the cloud limit', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player, 'production');
  const oversized = { ...starter(), receipts: Array.from({ length: 60 }, (_, i) => ({
    productID: 'coins_25000' as const, purchaseToken: `${i}-` + 'x'.repeat(3900), day: 1,
  })) };
  await expect(settleCloudPurchase(profile, oversized, coinPack, storage, vi.fn())).rejects.toThrow();
  expect(storage.consumePurchase).not.toHaveBeenCalled();
});

it('flushes a paid balance and receipt before consuming and restores both on another client', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player);
  storage.consumePurchase.mockImplementation(async () => {
    expect(storage.snapshot()).toMatchObject({ paidBalance: 25_000, receipts: [coinPack] });
  });
  const publish = vi.fn<(state: Stage7State) => void>();
  await settleCloudPurchase(profile, starter(), coinPack, storage, publish);
  expect(publish).toHaveBeenCalledTimes(1);
  const second = await openCloudProfile(storage.player);
  const reloaded = decodeStage7Snapshot(second.confirmed ?? null)!;
  await settleCloudPurchase(second, reloaded, coinPack, storage, publish);
  expect(storage.snapshot()?.paidBalance).toBe(25_000);
  expect(storage.snapshot()?.receipts).toHaveLength(1);
});

it('keeps the purchase recoverable after an offline write or a failed consume', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player);
  const state = starter();
  const publish = vi.fn();
  storage.player.setData.mockRejectedValueOnce(Error('write failed'));
  await expect(settleCloudPurchase(profile, state, coinPack, storage, publish)).rejects.toThrow('write failed');
  expect(storage.consumePurchase).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  storage.consumePurchase.mockRejectedValueOnce(Error('consume failed'));
  await expect(settleCloudPurchase(profile, state, coinPack, storage, publish)).rejects.toThrow('consume failed');
  const next = storage.snapshot()!;
  await settleCloudPurchase(profile, next, coinPack, storage, publish);
  expect(storage.snapshot()?.paidBalance).toBe(25_000);
  expect(storage.snapshot()?.receipts).toHaveLength(1);
});

it('rejects observable cloud conflicts and leaves the conflicting purchase unconsumed', async () => {
  const storage = fixture();
  const a = await openCloudProfile(storage.player);
  const b = await openCloudProfile(storage.player);
  const state = starter();
  await settleCloudPurchase(a, state, coinPack, storage, vi.fn());
  const other = { productID: 'coins_70000', purchaseToken: 'two' };
  await expect(settleCloudPurchase(b, state, other, storage, vi.fn())).rejects.toBeInstanceOf(CloudConflict);
  expect(storage.consumePurchase.mock.calls).toEqual([['one']]);
  expect(storage.snapshot()?.paidBalance).toBe(25_000);
});

it('prefers a paid cloud snapshot to an older local cache even if its baseline was updated', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player);
  const old = starter();
  await settleCloudPurchase(profile, old, coinPack, storage, vi.fn());
  expect(cloudStartupState(profile.confirmed, profile.confirmed!, old)?.paidBalance).toBe(25_000);
});

it('keeps seven days of protection and never consumes a historical permanent entitlement', async () => {
  const storage = fixture();
  const profile = await openCloudProfile(storage.player);
  const publish = vi.fn();
  await settleCloudPurchase(profile, starter(), { productID: 'review_protection_7d', purchaseToken: 'p' }, storage, publish);
  const protectedState = storage.snapshot()!;
  expect(profileFrame(protectedState).reviewDays).toBe(7);
  expect(profileFrame({ ...protectedState, calendar: { ...protectedState.calendar, day: 7 } }).reviewDays).toBe(1);
  expect(profileFrame({ ...protectedState, calendar: { ...protectedState.calendar, day: 8 } }).reviewDays).toBe(0);
  await settleCloudPurchase(profile, protectedState, { productID: 'remove_forced_ads', purchaseToken: 'old' }, storage, publish);
  expect(profileFrame(storage.snapshot()!).noNightAds).toBe(true);
  expect(storage.consumePurchase.mock.calls).toEqual([['p']]);
});
