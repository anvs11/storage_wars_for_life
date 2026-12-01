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

it.each([['ru', 'en'], ['en', 'ru'], ['ru-RU', 'en']])(
  'выбирает язык по SDK (%s) при языке браузера %s до Game Ready',
  async (portalLanguage, browserLanguage) => {
    const html = { lang: '', dataset: { preferredLanguage: '' } };
    const ready = vi.fn(() => {
      expect(html.dataset.preferredLanguage).toBe(portalLanguage);
      expect(html.lang).toBe('ru');
    });
    vi.stubGlobal('document', { documentElement: html });
    vi.stubGlobal('navigator', { language: browserLanguage });
    vi.stubGlobal('window', { YaGames: { init: async () => ({
      environment: { i18n: { lang: portalLanguage } }, features: { LoadingAPI: { ready } },
    }) } });
    const { signalGameReady } = await import('./yandex-ads');
    await signalGameReady();
    expect(ready).toHaveBeenCalledOnce();
  },
);
