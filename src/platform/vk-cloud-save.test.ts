import { expect, it, vi } from 'vitest';
import { applyAdPack, getView, newGame, type Stage7Command, type Stage7State } from '../game/stage7-engine';
import { applyCommand as legacyCommand, newGame as legacyGame } from '../game/stage2-engine';
import { SAVE_KEY, save as saveLegacy } from './save';
import { namespacedStorage } from './platform';
import { applySavedCommand, load, save } from './stage7-save';
import { openVkSave, savePreferences, vkSaveHead } from './vk-cloud-save';

const memory = () => {
  const data = new Map<string, string>();
  return {
    data, getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
};

it('объединяет изменения до отправки и не записывает одинаковый снимок повторно', async () => {
  const remote = bridge()(11);
  const device = memory();
  const session = (await openVkSave(remote, device, vi.fn()))!;
  expect(save(device, newGame(1)).ok).toBe(true);
  const first = session.queue();
  expect(save(device, newGame(2)).ok).toBe(true);
  expect(session.queue()).toBe(first);
  expect(remote.write).not.toHaveBeenCalled();
  expect(save(device, newGame(3)).ok).toBe(true);
  await session.queue(true);
  await first;
  const writes = remote.write.mock.calls.length;
  expect(remote.write.mock.calls.filter(([key]) => key === vkSaveHead)).toHaveLength(1);
  await session.queue(true);
  expect(remote.write).toHaveBeenCalledTimes(writes);
  const clean = memory();
  await openVkSave(remote, clean, vi.fn());
  expect(load(clean)).toEqual(load(device));
});

it('сохраняет лимит малого набора и восстанавливает его до начала новой игровой недели только в VK DEV', () => {
  const device = memory();
  const before = play(device, newGame(1), { type: 'skipStory' });
  const grant = applyAdPack(before, 'small', getView(before).screen.revision, true)!;
  expect(grant.amount).toBe(1000);
  expect(save(device, grant.state).ok).toBe(true);
  const restored = load(device);
  if (restored.kind !== 'loaded') throw Error('Expected a saved profile');
  const revision = getView(restored.state).screen.revision;
  expect(applyAdPack(restored.state, 'small', revision, true)).toBeUndefined();
  expect(applyAdPack(restored.state, 'small', revision)?.amount).toBe(1000);
  const monday = { ...restored.state, calendar: { ...restored.state.calendar, day: 8 } };
  expect(applyAdPack(monday, 'small', revision, true)?.state.vkSmallAdWeek).toBe(1);
});

function bridge() {
  const accounts = new Map<string, Map<string, string>>();
  return (user: number) => {
    const owner = `vk:54941002:${user}`;
    const data = accounts.get(owner) ?? new Map<string, string>();
    accounts.set(owner, data);
    return {
      owner, data, read: vi.fn(async (keys: string[]) =>
        new Map(keys.flatMap(key => data.has(key) ? [[key, data.get(key)!]] : []))),
      write: vi.fn(async (key: string, value: string) => {
        expect(value.length).toBeLessThanOrEqual(2048);
        data.set(key, value);
      }),
    };
  };
}

type Action<C = Stage7Command> = C extends Stage7Command ? Omit<C, 'expectedRevision'> : never;
function play(device: ReturnType<typeof memory>, state: Stage7State, action: Action) {
  const result = applySavedCommand(device, state, { ...action, expectedRevision: getView(state).screen.revision });
  expect(result.kind, action.type).toBe('saved');
  return result.state;
}

it('сохраняет игру и настройки на A, восстанавливает весь снимок на B до первой записи', async () => {
  const cloud = bridge();
  const deviceA = memory();
  const remoteA = cloud(11);
  const status = vi.fn();
  const session = await openVkSave(remoteA, deviceA, status);
  expect(remoteA.write).not.toHaveBeenCalled();
  const start = play(deviceA, newGame(434), { type: 'skipStory' });
  const game = start.base.base.game;
  if (game.phase !== 'hub') throw Error('Expected hub');
  const funded = { ...start, base: { ...start.base, base: { ...start.base.base, game: { ...game, bank: 2_000_000, status: 45 } } } };
  let state = play(deviceA, funded, { type: 'navigate', room: 'home' });
  state = play(deviceA, state, { type: 'buyHouse', level: 2 });
  state = play(deviceA, state, { type: 'navigate', room: 'auctions' });
  state = play(deviceA, state, { type: 'openRelationship' });
  state = play(deviceA, state, { type: 'meetNeighbor' });
  state = play(deviceA, state, { type: 'returnToHub' });
  state = play(deviceA, state, { type: 'enterAuction', tier: 'ordinary' });
  state = play(deviceA, state, { type: 'pass' });
  state = play(deviceA, state, { type: 'nextLot' });
  state = play(deviceA, state, { type: 'buyVehicle', target: { category: 'work', model: 'pickup' }, tradeIn: false });
  const paid = applyAdPack(state, 'small', getView(state).screen.revision, true)!;
  expect(paid.amount).toBe(1000);
  expect(paid.state.base.base.game.bank).toBe(state.base.base.game.bank + paid.amount);
  const partial = applyAdPack(paid.state, 'medium', getView(paid.state).screen.revision)!;
  expect(partial.amount).toBe(0);
  expect(save(deviceA, partial.state).ok).toBe(true);
  state = partial.state;
  state = play(deviceA, state, { type: 'navigate', room: 'auctions' });
  play(deviceA, state, { type: 'enterAuction', tier: 'ordinary' });
  const preferences = ['en', '1', '0'];
  savePreferences.forEach((key, index) => deviceA.setItem(key, preferences[index]!));
  await session?.queue(true);
  expect(status).toHaveBeenLastCalledWith('saved');

  const deviceB = memory();
  const remoteB = cloud(11);
  await openVkSave(remoteB, deviceB, vi.fn());
  expect(load(deviceB)).toEqual(load(deviceA));
  expect(load(deviceB)).toMatchObject({ state: { adPacks: { small: 0, medium: 1, large: 0 } } });
  expect(load(deviceB)).toMatchObject({ state: { vkSmallAdWeek: 0 } });
  expect(savePreferences.map(key => deviceB.getItem(key))).toEqual(preferences);
  expect(remoteB.write).not.toHaveBeenCalled();
});

it('изолирует аккаунты VK на одном устройстве и в облаке', async () => {
  const cloud = bridge();
  const device = memory();
  const alice = namespacedStorage(device, 'stage22:vk:54941002:11:');
  const bob = namespacedStorage(device, 'stage22:vk:54941002:22:');
  const a = await openVkSave(cloud(11), alice, vi.fn());
  expect(save(alice, newGame(1)).ok).toBe(true);
  await a?.queue(true);
  const b = await openVkSave(cloud(22), bob, vi.fn());
  expect(load(bob)).toEqual({ kind: 'new' });
  expect(save(bob, newGame(2)).ok).toBe(true);
  await b?.queue(true);
  const restored = memory();
  await openVkSave(cloud(11), restored, vi.fn());
  expect(load(restored)).toEqual(load(alice));
  expect(load(restored)).not.toEqual(load(bob));

  // Even if a storage implementation returned the wrong account's keys, refuse to import them.
  const wrong = memory();
  const status = vi.fn();
  await openVkSave({ ...cloud(11), owner: cloud(22).owner }, wrong, status);
  expect(load(wrong)).toEqual({ kind: 'new' });
  expect(status).toHaveBeenLastCalledWith('offline');
});

it('восстанавливает отдельный профиль ОК на втором устройстве и не принимает профиль VK', async () => {
  const vk = bridge()(11);
  const ok = { ...bridge()(11), owner: 'ok:54941002:11' };
  const first = memory();
  const session = await openVkSave(ok, first, vi.fn());
  const start = play(first, newGame(23), { type: 'skipStory' });
  const paid = applyAdPack(start, 'small', getView(start).screen.revision, true)!;
  expect(save(first, paid.state).ok).toBe(true);
  await session?.queue(true);
  const second = memory();
  await openVkSave(ok, second, vi.fn());
  expect(load(second)).toEqual(load(first));
  const state = load(second);
  if (state.kind !== 'loaded') throw Error('Expected restored OK profile');
  expect(applyAdPack(state.state, 'small', getView(state.state).screen.revision, true)).toBeUndefined();
  const wrong = memory();
  const status = vi.fn();
  await openVkSave({ ...ok, owner: vk.owner }, wrong, status);
  expect(load(wrong)).toEqual({ kind: 'new' });
  expect(status).toHaveBeenLastCalledWith('offline');
});

it('восстанавливает открытые торги старого профиля после очистки локальных данных', async () => {
  const remote = bridge()(11);
  const device = memory();
  const start = legacyCommand(legacyGame(), { type: 'skipStory', expectedRevision: 0 });
  const bidding = legacyCommand(start, { type: 'bid', expectedRevision: start.revision });
  expect(saveLegacy(device, bidding).ok).toBe(true);
  const oldSnapshot = device.getItem(SAVE_KEY);
  const original = load(device);
  const session = await openVkSave(remote, device, vi.fn());
  await session?.queue(true);
  expect(device.getItem(SAVE_KEY)).toBe(oldSnapshot);
  device.data.clear();
  await openVkSave(remote, device, vi.fn());
  expect(load(device)).toEqual(original);
  expect(device.getItem(SAVE_KEY)).toBe(oldSnapshot);
});

it('сохраняет облако при ошибке чтения и расхождении локальных копий', async () => {
  const remote = bridge()(11);
  const a = memory();
  const b = memory();
  const session = await openVkSave(remote, a, vi.fn());
  const start = play(a, newGame(1), { type: 'skipStory' });
  await session?.queue(true);
  expect(save(b, newGame(2)).ok).toBe(true);
  const original = load(b);
  const head = remote.data.get(vkSaveHead);
  const writes = remote.write.mock.calls.length;
  const status = vi.fn();
  remote.read.mockRejectedValueOnce(Error('Connection lost'));
  expect(await openVkSave(remote, b, status)).toBeUndefined();
  expect(status).toHaveBeenLastCalledWith('offline');
  expect(await openVkSave(remote, b, status)).toBeUndefined();
  expect(status).toHaveBeenLastCalledWith('conflict');
  expect(remote.write).toHaveBeenCalledTimes(writes);
  expect(remote.data.get(vkSaveHead)).toBe(head);
  expect(load(b)).toEqual(original);
  play(a, start, { type: 'navigate', room: 'auctions' });
  await session?.queue(true);
  const clean = memory();
  await openVkSave(remote, clean, status);
  expect(load(clean)).toEqual(load(a));
});

it('оставляет предыдущее облачное сохранение при сбое записи и читает его при повреждении новой версии', async () => {
  const remote = bridge()(11);
  const device = memory();
  const session = await openVkSave(remote, device, vi.fn());
  const start = play(device, newGame(1), { type: 'skipStory' });
  await session?.queue(true);
  const before = load(device);
  const oldHead = remote.data.get(vkSaveHead);
  play(device, start, { type: 'navigate', room: 'auctions' });
  remote.write.mockRejectedValueOnce(Error('Write denied'));
  await session?.queue(true);
  expect(remote.data.get(vkSaveHead)).toBe(oldHead);
  const retry = await openVkSave(remote, device, vi.fn());
  await retry?.queue(true);
  expect(remote.data.get(vkSaveHead)).not.toBe(oldHead);
  remote.data.delete(`${vkSaveHead}_1_0`);
  const fresh = memory();
  const status = vi.fn();
  expect(await openVkSave(remote, fresh, status)).toBeUndefined();
  expect(status).toHaveBeenLastCalledWith('recovered');
  expect(load(fresh)).toEqual(before);
});

it('останавливает запись с устройства, которое отстало от принятой облаком ревизии', async () => {
  const remote = bridge()(11);
  const a = memory();
  const b = memory();
  const sessionA = await openVkSave(remote, a, vi.fn());
  const start = play(a, newGame(1), { type: 'skipStory' });
  await sessionA?.queue(true);
  const statusB = vi.fn();
  const sessionB = await openVkSave(remote, b, statusB);
  play(a, start, { type: 'navigate', room: 'auctions' });
  await sessionA?.queue(true);
  const writes = remote.write.mock.calls.length;
  play(b, start, { type: 'navigate', room: 'market' });
  await sessionB?.queue(true);
  expect(statusB).toHaveBeenLastCalledWith('conflict');
  expect(remote.write).toHaveBeenCalledTimes(writes);
  const clean = memory();
  await openVkSave(remote, clean, vi.fn());
  expect(load(clean)).toEqual(load(a));
  expect(load(clean)).not.toEqual(load(b));
});
