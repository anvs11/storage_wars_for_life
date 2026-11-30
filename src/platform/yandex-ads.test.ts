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
