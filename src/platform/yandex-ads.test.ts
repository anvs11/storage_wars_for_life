import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it.each([
  [['onRewarded','onRewarded','onClose'], 'rewarded'],
  [['onClose','onRewarded'], 'closed'],
  [['onRewarded','onError','onClose'], 'unavailable'],
  [['onError','onRewarded','onClose'], 'unavailable'],
] as const)('учитывает порядок событий SDK %j',async (events,expected)=>{
  vi.stubGlobal('window',{YaGames:{init:async()=>({adv:{
    showRewardedVideo:({callbacks}:{callbacks:Record<typeof events[number],()=>void>})=>{
      for (const event of events) callbacks[event]();
    },
  }})}});
  const {showRewardedVideo} = await import('./yandex-ads');
  expect(await showRewardedVideo()).toBe(expected);
});

it.each([['ru', 'en'], ['en', 'ru'], ['ru-RU', 'en'], ['tr', 'ru'], [undefined, 'en-GB']] as const)(
  'uses SDK locale %s (browser %s) and signals readiness once',
  async (portalLanguage, browserLanguage) => {
    const ready = vi.fn();
    const on = vi.fn();
    const init = vi.fn(async () => ({
      environment: { i18n: { lang: portalLanguage } }, features: { LoadingAPI: { ready } }, on,
    }));
    vi.stubGlobal('navigator', { language: browserLanguage });
    vi.stubGlobal('window', { YaGames: { init } });
    const { platformLanguage, signalGameReady } = await import('./yandex-ads');
    expect(await platformLanguage()).toBe(portalLanguage ?? browserLanguage);
    expect(ready).not.toHaveBeenCalled();
    const pause = vi.fn();
    await Promise.all([signalGameReady(pause), signalGameReady(pause)]);
    expect(ready).toHaveBeenCalledOnce();
    expect(init).toHaveBeenCalledOnce();
    expect(on.mock.calls.map(([event]) => event)).toEqual(['game_api_pause', 'game_api_resume']);
  },
);

it('skips unavailable SDK and never launches a late fullscreen after the SDK timeout', async () => {
  vi.useFakeTimers();
  const sdk = deferred<unknown>();
  const fullscreen = vi.fn();
  vi.stubGlobal('window', { YaGames: { init: () => sdk.promise } });
  const { showFullscreenAd } = await import('./yandex-ads');
  const pending = showFullscreenAd();
  await vi.advanceTimersByTimeAsync(1500);
  await pending;
  sdk.resolve({ adv: { showFullscreenAdv: fullscreen } });
  await vi.advanceTimersByTimeAsync(0);
  expect(fullscreen).not.toHaveBeenCalled();
});

it('fails softly when SDK initialization is rejected', async () => {
  const error = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('window', { YaGames: { init: async () => { throw Error('offline'); } } });
  const { showFullscreenAd, showRewardedVideo } = await import('./yandex-ads');
  try {
    expect(await showRewardedVideo()).toBe('unavailable');
    await expect(showFullscreenAd()).resolves.toBeUndefined();
  } finally { error.mockRestore(); }
});

it('waits for the open ad to close, rejects a competing ad, and preserves reviews after an ad error', async () => {
  vi.useFakeTimers();
  const callbacksReady = deferred<{
    onOpen(): void; onRewarded(): void; onClose(wasShown: boolean): void; onError(error: unknown): void;
  }>();
  const fullscreen = vi.fn();
  vi.stubGlobal('window', { YaGames: { init: async () => ({ adv: {
    showRewardedVideo: ({ callbacks }: { callbacks: Awaited<typeof callbacksReady.promise> }) => callbacksReady.resolve(callbacks),
    showFullscreenAdv: fullscreen,
  } }) } });
  const { showFullscreenAd, showRewardedVideo } = await import('./yandex-ads');
  const pending = showRewardedVideo();
  const callbacks = await callbacksReady.promise;
  callbacks.onOpen();
  await showFullscreenAd();
  expect(fullscreen).not.toHaveBeenCalled();
  callbacks.onRewarded();
  callbacks.onError(Error('connection interrupted'));
  const finished = vi.fn();
  void pending.then(finished);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(finished).not.toHaveBeenCalled();
  callbacks.onClose(true);
  expect(await pending).toBe('unavailable');
});

it('credits the reward only after a successful ad closes', async () => {
  vi.stubGlobal('window', { YaGames: { init: async () => ({ adv: {
    showRewardedVideo: ({ callbacks }: { callbacks: { onOpen(): void; onRewarded(): void; onClose(): void } }) => {
      callbacks.onOpen();
      callbacks.onRewarded();
      callbacks.onRewarded();
      callbacks.onClose();
    },
  } }) } });
  const { showRewardedVideo } = await import('./yandex-ads');
  expect(await showRewardedVideo()).toBe('rewarded');
});

it.each([false, true])('skips fullscreen cleanly when its close reports wasShown=%s', async wasShown => {
  const fullscreen = vi.fn(({ callbacks }: { callbacks: { onClose(wasShown: boolean): void } }) => {
    callbacks.onClose(wasShown);
  });
  vi.stubGlobal('window', { YaGames: { init: async () => ({ adv: { showFullscreenAdv: fullscreen } }) } });
  const { showFullscreenAd } = await import('./yandex-ads');
  await showFullscreenAd(() => false);
  expect(fullscreen).not.toHaveBeenCalled();
  await showFullscreenAd();
  expect(fullscreen).toHaveBeenCalledOnce();
});

it('coalesces stale status and corrects an already in-flight sticky show', async () => {
  const delayedStatus = deferred<{ stickyAdvIsShowing: boolean }>();
  const delayedShow = deferred<{ stickyAdvIsShowing: boolean }>();
  const getBannerAdvStatus = vi.fn()
    .mockReturnValueOnce(delayedStatus.promise)
    .mockResolvedValue({ stickyAdvIsShowing: false });
  const showBannerAdv = vi.fn(() => delayedShow.promise);
  const hideBannerAdv = vi.fn(async () => ({ stickyAdvIsShowing: false }));
  vi.stubGlobal('window', { YaGames: { init: async () => ({ adv: {
    getBannerAdvStatus, showBannerAdv, hideBannerAdv,
  } }) } });
  const { setStickyBanner } = await import('./yandex-ads');
  setStickyBanner(true);
  await vi.waitFor(() => expect(getBannerAdvStatus).toHaveBeenCalledOnce());
  setStickyBanner(false);
  delayedStatus.resolve({ stickyAdvIsShowing: false });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(showBannerAdv).not.toHaveBeenCalled();
  setStickyBanner(true);
  setStickyBanner(true);
  await vi.waitFor(() => expect(showBannerAdv).toHaveBeenCalledOnce());
  setStickyBanner(false);
  delayedShow.resolve({ stickyAdvIsShowing: true });
  await vi.waitFor(() => expect(hideBannerAdv).toHaveBeenCalledOnce());
  expect(showBannerAdv).toHaveBeenCalledOnce();
});

it('reports distinct gameplay transitions after the one readiness signal', async () => {
  const calls: string[] = [];
  vi.stubGlobal('window', { YaGames: { init: async () => ({ features: {
    LoadingAPI: { ready: () => calls.push('ready') },
    GameplayAPI: { start: () => calls.push('start'), stop: () => calls.push('stop') },
  } }) } });
  const { signalGameReady, setGameplayActive } = await import('./yandex-ads');
  setGameplayActive(true);
  expect(calls).toEqual([]);
  await signalGameReady(() => {});
  setGameplayActive(true);
  setGameplayActive(false);
  setGameplayActive(false);
  setGameplayActive(true);
  expect(calls).toEqual(['ready', 'start', 'stop', 'start']);
});
