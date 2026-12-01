import type { Payments } from './purchases';

interface YandexSdk {
  on?(event: 'game_api_pause' | 'game_api_resume', callback: () => void): void;
  getPayments?(): Promise<Payments>;
  environment?: { i18n?: { lang?: string } };
  features?: { LoadingAPI?: { ready(): void } };
  adv: {
    showRewardedVideo(options: { callbacks: {
      onRewarded: () => void;
      onClose: () => void;
      onError: () => void;
    } }): void;
    showFullscreenAdv(options: { callbacks: {
      onClose: (wasShown: boolean) => void;
      onError: () => void;
    } }): void;
  };
}

type Result = 'rewarded' | 'closed' | 'unavailable';
type YandexWindow = Window & { YaGames?: { init(): Promise<YandexSdk> } };
let sdk: Promise<YandexSdk | null> | undefined;

function loadSdk(): Promise<YandexSdk | null> {
  sdk ??= (async () => {
    const yandex = window as YandexWindow;
    if (!yandex.YaGames && (import.meta.env.MODE === 'yandex' || import.meta.env.VITE_YANDEX_GAMES === '1')) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/sdk.js';
        script.onload = () => resolve();
        script.onerror = () => { script.remove(); reject(new Error('SDK')); };
        document.head.append(script);
      });
    }
    return yandex.YaGames ? yandex.YaGames.init() : null;
  })().catch(() => {
    sdk = undefined;
    return null;
  });
  return sdk;
}

export async function signalGameReady(onPauseChange?: (paused: boolean) => void): Promise<void> {
  const platform = await loadSdk();
  if (onPauseChange) {
    platform?.on?.('game_api_pause', () => onPauseChange(true));
    platform?.on?.('game_api_resume', () => onPauseChange(false));
  }
  const preferred = platform?.environment?.i18n?.lang ?? navigator.language;
  document.documentElement.dataset.preferredLanguage = preferred;
  // Russian is currently the only shipped translation.
  const translations = ['ru'];
  const requested = preferred.toLowerCase().split('-')[0];
  document.documentElement.lang = translations.find(language => language === requested) ?? 'ru';
  platform?.features?.LoadingAPI?.ready();
}

export async function showFullscreenAd(): Promise<void> {
  try {
    // If loading the SDK takes too long, skip this opportunity instead of showing a late ad.
    let deadline: number | undefined;
    const ready = await Promise.race([
      loadSdk(),
      new Promise<null>(resolve => { deadline = window.setTimeout(() => resolve(null), 1500); }),
    ]).finally(() => window.clearTimeout(deadline));
    if (!ready) return;
    await new Promise<void>(resolve => {
      ready.adv.showFullscreenAdv({ callbacks: {
        onClose: () => resolve(),
        onError: () => resolve(),
      } });
    });
  } catch {
    // Night continues when the platform cannot show an ad.
  }
}

export async function showRewardedVideo(): Promise<Result> {
  try {
    const connection = await loadSdk();
    if (!connection) return 'unavailable';
    return await new Promise<Result>(resolve => {
      let rewarded = false;
      connection.adv.showRewardedVideo({ callbacks: {
        onRewarded: () => { rewarded = true; },
        onClose: () => resolve(rewarded ? 'rewarded' : 'closed'),
        onError: () => resolve('unavailable'),
      } });
    });
  } catch {
    return 'unavailable';
  }
}

export async function testPayments(): Promise<Payments | undefined> {
  // Keep production checkout closed until signed receipts and cross-device recovery are deployed.
  if (!import.meta.env.DEV || import.meta.env.VITE_YANDEX_TEST_PAYMENTS !== '1') return;
  return (await loadSdk())?.getPayments?.();
}
