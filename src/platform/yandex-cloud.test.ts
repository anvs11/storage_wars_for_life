import { expect, it, vi } from 'vitest';
import { applyCommand, newGame, type Stage7State } from '../game/stage7-engine';
import { profileFrame } from '../game/profile-frame';
import { decodeStage7Snapshot } from './stage7-save';
import { CloudConflict, cloudStartupState, openCloudProfile, settleCloudPurchase } from './yandex-cloud';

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
