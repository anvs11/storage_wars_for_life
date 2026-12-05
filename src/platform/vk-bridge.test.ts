import { afterEach, expect, it, vi } from 'vitest';
import { guestStorage, namespacedStorage } from './platform';
import { vkPlatform } from './vk-bridge';

vi.mock('@vkontakte/vk-bridge', () => ({ default: {} }));
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

function setup(extra = '', options: { embedded?: boolean; fill?: boolean; denied?: string[]; cloud?: boolean; identity?: number; diagnostics?: boolean } = {}) {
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
    '?vk_app_id=12&vk_user_id=45&sign=signed' + extra, 'en', { style: { setProperty } } as unknown as HTMLElement, true, options.cloud, options.diagnostics);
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

it('enables a separate OK cloud owner only in the OK integration build', async () => {
  vi.stubEnv('VITE_OK_ACCUMULATED_ADS', '1');
  const ok = setup('&vk_client=ok&vk_platform=mobile_android_ok', { cloud: true });
  const storage = await ok.platform.vkStorage?.();
  expect(storage?.owner).toBe('ok:12:45');
  expect(await storage?.read(['save'])).toEqual(new Map([['save', 'snapshot']]));
  await storage?.write('save', 'new');
  expect(ok.send).toHaveBeenCalledWith('VKWebAppStorageGet', { keys: ['ok_save'] });
  expect(ok.send).toHaveBeenCalledWith('VKWebAppStorageSet', { key: 'ok_save', value: 'new' });
  expect(ok.platform.canReward()).toBe(true);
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

it('diagnoses VK desktop no-fill, avoids parallel checks and reports only a numeric SDK error', async () => {
  const logs = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const desktop = setup('&vk_platform=desktop_web', { cloud: true, fill: false });
    await desktop.platform.language();
    await Promise.all([desktop.platform.rewarded(() => true), desktop.platform.rewarded(() => true)]);
    expect(desktop.send.mock.calls.filter(([method]) => method === 'VKWebAppCheckNativeAds')).toHaveLength(1);
    expect(desktop.send.mock.calls.filter(([method]) => method === 'VKWebAppShowNativeAds')).toHaveLength(0);
    expect(logs).toHaveBeenCalledWith('[VK DEV rewarded]', { device: 'desktop', stage: 'inventory', outcome: 'no-fill' });
    desktop.send.mockImplementation(async method => {
      if (method === 'VKWebAppShowNativeAds') throw { error_data: { error_code: 42, error_reason: 'sensitive' } };
      return { result: true };
    });
    expect(await desktop.platform.rewarded(() => true)).toBe('unavailable');
    expect(logs).toHaveBeenCalledWith('[VK DEV rewarded]', { device: 'desktop', stage: 'show', outcome: 'sdk-error', code: 42 });
    expect(JSON.stringify(logs.mock.calls)).not.toContain('sensitive');

    const noCheck = setup('&vk_platform=desktop_web', { cloud: true, denied: ['VKWebAppCheckNativeAds'] });
    await noCheck.platform.language();
    expect(await noCheck.platform.rewarded(() => true)).toBe('rewarded');
    expect(noCheck.send.mock.calls.filter(([method]) => method === 'VKWebAppCheckNativeAds')).toHaveLength(0);
  } finally { logs.mockRestore(); }
});

it('shows VK desktop interstitial directly even if discovery or precheck would reject it', async () => {
  vi.useFakeTimers();
  const logs = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const { platform, send } = setup('&vk_platform=desktop_web', { cloud: true, fill: false,
      denied: ['VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds'] });
    await platform.language();
    const shows = () => send.mock.calls.filter(([method]) => method === 'VKWebAppShowNativeAds').length;
    await platform.interstitial(() => true);
    expect(logs).toHaveBeenCalledWith('[VK DEV interstitial]', expect.objectContaining({ outcome: 'frequency-cap' }));
    vi.setSystemTime(Date.now() + 90_000);
    await platform.interstitial(() => true);
    expect(logs).toHaveBeenCalledWith('[VK DEV interstitial]', expect.objectContaining({ outcome: 'shown' }));
    expect(send).not.toHaveBeenCalledWith('VKWebAppCheckNativeAds', { ad_format: 'interstitial' });
    expect(shows()).toBe(1);
    await platform.interstitial(() => true);
    await platform.interstitial(() => true);
    expect(shows()).toBe(1);
    vi.setSystemTime(Date.now() + 180_000);
    await platform.interstitial(() => true);
    expect(shows()).toBe(2);
  } finally { logs.mockRestore(); }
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

it('probes real VK ad inventory when method discovery does not report either method', async () => {
  vi.useFakeTimers();
  const { platform, send } = setup('&vk_platform=desktop_web', {
    cloud: true, denied: ['VKWebAppCheckNativeAds', 'VKWebAppShowNativeAds'],
  });
  await platform.language();
  expect(platform.canReward()).toBe(true);
  expect(await platform.rewarded(() => true)).toBe('rewarded');
  await platform.interstitial(() => true);
  expect(send).not.toHaveBeenCalledWith('VKWebAppShowNativeAds', { ad_format: 'interstitial' });
  await vi.advanceTimersByTimeAsync(90_000);
  await platform.interstitial(() => true);
  await platform.interstitial(() => true);
  expect(send.mock.calls.filter(args => args[0] === 'VKWebAppShowNativeAds')).toEqual([
    ['VKWebAppShowNativeAds', { ad_format: 'reward' }], ['VKWebAppShowNativeAds', { ad_format: 'interstitial' }],
  ]);
});

it('keeps cloud and rewards available when diagnostics are disabled', async () => {
  const logs = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    const { platform } = setup('&vk_platform=mobile_android', { cloud: true, diagnostics: false });
    await platform.language();
    expect(platform.canReward()).toBe(true);
    expect(await platform.rewarded(() => true)).toBe('rewarded');
    expect((await platform.vkStorage?.())?.owner).toBe('vk:12:45');
    expect(logs).not.toHaveBeenCalled();
  } finally { logs.mockRestore(); }
});

it('uses known native show when the inventory check errors and never grants a failed show', async () => {
  const { platform, send } = setup('&vk_platform=mobile_android', { cloud: true });
  await platform.language();
  const sdkError = { error_data: { error_code: 2 } };
  send.mockImplementation(async method => {
    if (method === 'VKWebAppCheckNativeAds') throw sdkError;
    return { result: true };
  });
  expect(await platform.rewarded(() => true)).toBe('rewarded');
  send.mockRejectedValue(sdkError);
  expect(await platform.rewarded(() => true)).toBe('unavailable');
});

it('uses resize banners on eligible VK clients and hides them on exit', async () => {
  const { platform, send } = setup();
  await platform.language();
  platform.banner(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('VKWebAppShowBannerAd', expect.objectContaining({ layout_type: 'resize' })));
  platform.banner(false);
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('VKWebAppHideBannerAd'));
});
