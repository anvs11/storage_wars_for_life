import { afterEach, expect, it, vi } from 'vitest';
import { guestStorage, namespacedStorage } from './platform';
import { vkPlatform } from './vk-bridge';

vi.mock('@vkontakte/vk-bridge', () => ({ default: {} }));
afterEach(() => vi.useRealTimers());

function setup(extra = '', options: { embedded?: boolean; fill?: boolean; denied?: string[]; cloud?: boolean; identity?: number } = {}) {
  let subscriber: (event: { detail: { type: string; data?: object } }) => void = () => {};
  const send = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'VKWebAppCheckNativeAds') return { result: options.fill ?? true };
    if (method === 'VKWebAppShowOrderBox') return { status: 'success', order_id: '417' };
    if (method === 'VKWebAppGetUserInfo') return { id: options.identity ?? 45 };
    if (method === 'VKWebAppStorageGet') return { keys: [{ key: 'save', value: 'snapshot' }] };
    return { result: true };
  });
  const client = {
    send, isEmbedded: () => options.embedded ?? true,
    subscribe: (fn: typeof subscriber) => { subscriber = fn; },
    supportsAsync: vi.fn(async (method: string) => !options.denied?.includes(method)),
  };
  const setProperty = vi.fn();
  const platform = vkPlatform(client as unknown as Parameters<typeof vkPlatform>[0],
    '?vk_app_id=12&vk_user_id=45&sign=signed' + extra, 'en', { style: { setProperty } } as unknown as HTMLElement, true, options.cloud);
  return { platform, send, setProperty, event: (type: string, data?: object) =>
    subscriber({ detail: data === undefined ? { type } : { type, data } }) };
}

it('only opens VK cloud storage after Bridge confirms the account and method support', async () => {
  const vk = setup('', { cloud: true });
  const storage = await vk.platform.vkStorage?.();
  expect(storage?.owner).toBe('vk:12:45');
  expect(await storage?.read(['save'])).toEqual(new Map([['save', 'snapshot']]));
  await storage?.write('save', 'next');
  expect(vk.send).toHaveBeenCalledWith('VKWebAppStorageSet', { key: 'save', value: 'next' });

  const wrong = setup('', { cloud: true, identity: 77 });
  await expect(wrong.platform.vkStorage?.()).rejects.toThrow('account mismatch');
  expect(wrong.send.mock.calls.map(([method]) => method)).not.toContain('VKWebAppStorageGet');
  const unsupported = setup('', { cloud: true, denied: ['VKWebAppStorageSet'] });
  expect(await unsupported.platform.vkStorage?.()).toBeUndefined();
  expect(setup('&vk_client=ok', { cloud: true }).platform.vkStorage).toBeUndefined();
  expect(setup().platform.vkStorage).toBeUndefined();
});

it('initializes Bridge once, preserves locale and composes with shell hide and restore', async () => {
  const { platform, send, event, setProperty } = setup('&vk_language=ru');
  expect(await Promise.all([platform.language(), platform.language()])).toEqual(['ru', 'ru']);
  const pause = vi.fn();
  platform.ready(pause);
  event('VKWebAppViewHide');
  expect(await platform.rewarded(() => true)).toBe('unavailable');
  event('VKWebAppViewRestore');
  event('VKWebAppUpdateInsets', { insets: { top: 13, left: 19, right: 8, bottom: 0 } });
  expect(pause.mock.calls).toEqual([[false], [true], [false]]);
  expect(setProperty).toHaveBeenCalledWith('--platform-inset-left', '19px');
  expect(send.mock.calls.filter(([method]) => method === 'VKWebAppInit')).toHaveLength(1);
  expect(await platform.credentials(false)).toContain('vk_app_id=12');
});

it('uses distinct local save namespaces and leaves standalone VK builds playable without Bridge', async () => {
  const vk = setup('', { embedded: false });
  const ok = setup('&vk_client=ok');
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const vkLocal = namespacedStorage(storage, vk.platform.storagePrefix);
  const okLocal = namespacedStorage(storage, ok.platform.storagePrefix);
  const yandexLocal = namespacedStorage(storage, '');
  vkLocal.setItem('snapshot', 'vk');
  expect(okLocal.getItem('snapshot')).toBeNull();
  expect(yandexLocal.getItem('snapshot')).toBeNull();
  okLocal.setItem('snapshot', 'ok');
  yandexLocal.setItem('snapshot', 'yandex');
  expect([vkLocal, okLocal, yandexLocal].map(profile => profile.getItem('snapshot'))).toEqual(['vk', 'ok', 'yandex']);
  expect(await vk.platform.language()).toBe('en');
  expect(await vk.platform.credentials(false)).toBeUndefined();
  expect(vk.send).not.toHaveBeenCalled();
  expect(ok.platform.environment).toBe('ok');
});

it('isolates temporary iframe profiles when browser storage is blocked', () => {
  const blocked = { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } };
  const first = guestStorage(blocked, 'vk:user:');
  expect(first.temporary).toBe(true);
  first.storage.setItem('snapshot', 'progress');
  expect(first.storage.getItem('snapshot')).toBe('progress');
  expect(guestStorage(blocked, 'vk:other:').storage.getItem('snapshot')).toBeNull();
  expect(() => guestStorage(blocked, '').storage.getItem('snapshot')).toThrow('denied');
});

it.each(['', '&vk_platform=mobile_android'])('gates OK advertising separately from unsupported checkout (%s)', async client => {
  const { platform, send } = setup('&vk_client=ok' + client);
  await platform.language();
  expect(platform.canReward()).toBe(Boolean(client));
  expect(platform.canOrder?.()).toBe(false);
  expect(await platform.orderBox?.('product')).toEqual({ status: 'unavailable' });
  platform.banner(true);
  expect(send).not.toHaveBeenCalledWith('VKWebAppShowOrderBox', expect.anything());
  expect(send).not.toHaveBeenCalledWith('VKWebAppShowBannerAd', expect.anything());
});

it('rewards only successful reward video, prevents concurrent shows and respects no fill', async () => {
  const noFill = setup('', { fill: false });
  await noFill.platform.language();
  expect(await noFill.platform.rewarded(() => true)).toBe('unavailable');
  expect(noFill.send).not.toHaveBeenCalledWith('VKWebAppShowNativeAds', expect.anything());
  const { platform, send } = setup();
  await platform.language();
  const results = await Promise.all([platform.rewarded(() => true), platform.rewarded(() => true)]);
  expect(results.sort()).toEqual(['rewarded', 'unavailable']);
  expect(send).toHaveBeenCalledWith('VKWebAppShowNativeAds', { ad_format: 'reward' });
  expect(await platform.orderBox?.('product')).toEqual({ status: 'submitted', order: '417' });
});

it('waits for a real return after a lost ad response and ignores late rewards', async () => {
  vi.useFakeTimers();
  const { platform, send, event } = setup();
  await platform.language();
  let complete: (value: unknown) => void = () => {};
  send.mockImplementation(async method => method === 'VKWebAppShowNativeAds'
    ? new Promise(resolve => { complete = resolve; }) : { result: true });
  const state = vi.fn();
  const ad = platform.rewarded(() => true).then(state);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(state).not.toHaveBeenCalled();
  event('VKWebAppViewHide');
  event('VKWebAppViewRestore');
  await vi.advanceTimersByTimeAsync(1800);
  await ad;
  complete({ result: true });
  expect(state.mock.calls).toEqual([['unavailable']]);
});

it('unblocks the game if the ad SDK never responds or signals a return', async () => {
  vi.useFakeTimers();
  const { platform, send } = setup();
  await platform.language();
  let finishPrevious: (value: unknown) => void = () => {};
  send.mockImplementation(async method => method === 'VKWebAppShowNativeAds'
    ? new Promise(resolve => { finishPrevious = resolve; }) : { result: true });
  const finished = vi.fn();
  const stuck = platform.rewarded(() => true).then(finished);
  await vi.advanceTimersByTimeAsync(119_999);
  expect(finished).not.toHaveBeenCalled();
  expect(await platform.rewarded(() => true)).toBe('unavailable');
  await vi.advanceTimersByTimeAsync(1);
  await stuck;
  finishPrevious({ result: true });
  expect(finished.mock.calls).toEqual([['unavailable']]);
  send.mockImplementation(async () => ({ result: true }));
  expect(await platform.rewarded(() => true)).toBe('rewarded');
});

it('uses resize banners on eligible VK clients and hides them on exit', async () => {
  const { platform, send } = setup();
  await platform.language();
  platform.banner(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('VKWebAppShowBannerAd', expect.objectContaining({ layout_type: 'resize' })));
  platform.banner(false);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('VKWebAppHideBannerAd'));
});
