import { expect, it } from 'vitest';
import { decodeStage7Snapshot, encodeStage7Snapshot, load, save } from '../platform/stage7-save';
import { BACKUP_KEY, SAVE_KEY } from '../platform/save';
import { applyAdPack, applyCommand, newGame, type Stage7State } from './stage7-engine';
import type { AdPack } from './ad-packs';

const game = (state: Stage7State) => state.base.base.game;
const finished = (state: Stage7State, id: AdPack) => applyAdPack(state, id, game(state).revision)!;
const start = () => applyCommand(newGame(64), { type: 'skipStory', expectedRevision: 0 });

it('persists independent ad pack counts and credits exactly the selected pack at completion', () => {
  const initial = start();
  const first = finished(initial, 'medium');
  expect(first.amount).toBe(0);
  expect(applyAdPack(first.state, 'medium', game(initial).revision)).toBeUndefined();
  const mixed = finished(first.state, 'large').state;
  const restored = decodeStage7Snapshot(encodeStage7Snapshot(mixed))!;
  expect(restored.adPacks).toEqual({ small: 0, medium: 1, large: 1 });
  expect(game(restored).bank).toBe(game(initial).bank);
  const afterSmall = finished(restored, 'small');
  expect(afterSmall.amount).toBe(1000);
  const secondMedium = finished(afterSmall.state, 'medium');
  expect(secondMedium.amount).toBe(0);
  const afterMedium = finished(secondMedium.state, 'medium');
  expect(afterMedium.amount).toBe(5000);
  expect(afterMedium.state.adPacks).toEqual({ small: 0, medium: 0, large: 1 });
  let state = afterMedium.state;
  for (const expectedAmount of [0, 0, 0, 10000]) {
    const result = finished(state, 'large');
    expect(result.amount).toBe(expectedAmount);
    state = result.state;
  }
  expect(game(state).bank).toBe(game(initial).bank + 16000);
  expect(state.adPacks).toEqual({ small: 0, medium: 0, large: 0 });
  expect(state.videoWallet).toBe(initial.videoWallet);
  expect(state.paidBalance).toBe(initial.paidBalance);
});

it('loads older saves and recovers a backup if the active pack progress is invalid', () => {
  const initial = start();
  expect(decodeStage7Snapshot(encodeStage7Snapshot(initial))?.adPacks).toBeUndefined();
  const records = new Map<string, string>();
  const storage = {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => { records.set(key, value); },
  };
  const backup = finished(initial, 'large').state;
  expect(save(storage, backup).ok).toBe(true);
  expect(save(storage, finished(backup, 'large').state).ok).toBe(true);
  const damaged = JSON.parse(records.get(SAVE_KEY)!);
  damaged.state.adPacks.large = 5;
  records.set(SAVE_KEY, JSON.stringify(damaged));
  expect(decodeStage7Snapshot(records.get(BACKUP_KEY)!)).toEqual(backup);
  expect(load(storage)).toMatchObject({ kind: 'recovered', state: backup });
});

it('rejects claims outside an open hub and does not mutate the old snapshot', () => {
  const fresh = newGame(64);
  expect(applyAdPack(fresh, 'small', game(fresh).revision)).toBeUndefined();
  const initial = start();
  const night = { ...initial, calendar: { ...initial.calendar, period: 'night' as const } };
  expect(applyAdPack(night, 'small', game(night).revision)).toBeUndefined();
  expect(initial.adPacks).toBeUndefined();
});

it('persists independent VK three-day cooldowns after completing medium and large packs', () => {
  let state = start();
  for (const id of ['medium', 'large'] as const) {
    for (let count = 0; count < (id === 'medium' ? 3 : 5); count++) {
      const next = applyAdPack(state, id, game(state).revision, true);
      expect(next).toBeDefined();
      state = decodeStage7Snapshot(encodeStage7Snapshot(next!.state))!;
    }
    expect(state.vkAdCooldown?.[id]).toBe(1);
    expect(applyAdPack(state, id, game(state).revision, true)).toBeUndefined();
  }
  for (const day of [2, 3]) {
    const later = { ...state, calendar: { ...state.calendar, day } };
    expect(applyAdPack(later, 'medium', game(later).revision, true)).toBeUndefined();
    expect(applyAdPack(later, 'large', game(later).revision, true)).toBeUndefined();
  }
  const open = { ...state, calendar: { ...state.calendar, day: 4 } };
  expect(applyAdPack(open, 'medium', game(open).revision, true)?.amount).toBe(0);
  expect(applyAdPack(open, 'large', game(open).revision, true)?.amount).toBe(0);
  expect(applyAdPack(state, 'small', game(state).revision, true)?.amount).toBe(1000);
});
