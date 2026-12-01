import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it.each([
  [['onRewarded','onRewarded','onClose'], 'rewarded'],
  [['onClose','onRewarded'], 'closed'],
  [['onRewarded','onError','onClose'], 'unavailable'],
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
