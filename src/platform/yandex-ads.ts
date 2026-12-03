import type { Payments, SignedPayments } from './purchases';
import type { CloudPlayer } from './yandex-cloud';

interface BannerStatus {
  stickyAdvIsShowing: boolean;
  reason?: 'ADV_IS_NOT_CONNECTED' | 'UNKNOWN';
}

interface AdCallbacks {
  onOpen(): void;
  onClose(wasShown: boolean): void;
  onError(error: unknown): void;
}

interface YandexSdk {
  on?(event: 'game_api_pause' | 'game_api_resume', callback: () => void): void;
  getPayments?: {
    (options: { signed: false }): Promise<Payments>;
    (options: { signed: true }): Promise<SignedPayments>;
  };
  getPlayer?: {
    (): Promise<CloudPlayer>;
    (options: { signed: true }): Promise<{ signature?: string; isAuthorized(): boolean }>;
  };
  auth?: { openAuthDialog(): Promise<void> };
  environment?: { i18n?: { lang?: string } };
  features?: { LoadingAPI?: { ready(): void }; GameplayAPI?: { start(): void; stop(): void } };
  adv?: {
    showRewardedVideo?(options: { callbacks: AdCallbacks & { onRewarded(): void } }): void;
    showFullscreenAdv?(options: { callbacks: AdCallbacks }): void;
    getBannerAdvStatus?(): Promise<BannerStatus>;
    showBannerAdv?(): Promise<BannerStatus>;
    hideBannerAdv?(): Promise<Pick<BannerStatus, 'stickyAdvIsShowing'>>;
  };
}

type Result = 'rewarded' | 'closed' | 'unavailable';
type YandexWindow = Window & {
  YaGames?: { init(): Promise<YandexSdk> };
  storageWarsMockPayments?: Payments;
};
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
  })().catch(error => {
    console.warn('Yandex Games SDK unavailable', error);
    return null;
  });
  return sdk;
}

export async function platformLanguage(): Promise<string> {
  const platform = await loadSdk();
  return platform?.environment?.i18n?.lang || navigator.language;
}

let signaled = false;
let gameplay: NonNullable<YandexSdk['features']>['GameplayAPI'];
let requestedGameplay = false;
let reportedGameplay = false;
let pausedBySdk = false;
let adPauseChange: ((paused: boolean) => void) | undefined;

export async function signalGameReady(onPauseChange: (paused: boolean) => void): Promise<void> {
  const platform = await loadSdk();
  if (!platform || signaled) return;
  signaled = true;
  function changePause(value: boolean) {
    pausedBySdk = value;
    adPauseChange?.(value);
    onPauseChange(value);
  }
  try {
    platform.on?.('game_api_pause', () => changePause(true));
    platform.on?.('game_api_resume', () => changePause(false));
    platform.features?.LoadingAPI?.ready();
    gameplay = platform.features?.GameplayAPI;
    setGameplayActive(requestedGameplay);
  } catch {
    // Platform reporting is optional for the local game.
  }
}

export function setGameplayActive(active: boolean): void {
  requestedGameplay = active;
  if (!gameplay || reportedGameplay === active) return;
  reportedGameplay = active;
  try {
    if (active) gameplay.start();
    else gameplay.stop();
  } catch {
    // Do not retry on every render when the SDK rejects telemetry.
  }
}

let wantBanner: boolean | undefined;
let bannerUpdate: Promise<void> | undefined;

export function setStickyBanner(visible: boolean): void {
  if (wantBanner === visible) return;
  wantBanner = visible;
  updateBanner();
}

function updateBanner(): void {
  if (bannerUpdate) return;
  let processed = wantBanner;
  bannerUpdate = (async () => {
    const adv = (await loadSdk())?.adv;
    if (!adv?.getBannerAdvStatus || !adv.showBannerAdv || !adv.hideBannerAdv) return;
    let status: BannerStatus | undefined;
    do {
      processed = wantBanner === true;
      try {
        status ??= await adv.getBannerAdvStatus();
        if (processed !== wantBanner) continue;
        if (processed === status.stickyAdvIsShowing) continue;
        if (processed && status.reason === 'ADV_IS_NOT_CONNECTED') continue;
        status = await (processed ? adv.showBannerAdv() : adv.hideBannerAdv());
      } catch {
        status = undefined;
      }
    } while (processed !== wantBanner);
  })().finally(() => {
    bannerUpdate = undefined;
    if (processed !== wantBanner) updateBanner();
  });
}

let requestingAd = false;
const SDK_WAIT_MS = 1500;
const AD_OPEN_WAIT_MS = 3500;
const AD_CLOSE_WAIT_MS = 120_000;

async function showAd(format: 'fullscreen' | 'rewarded', canOpen: () => boolean): Promise<Result> {
  if (requestingAd) return 'unavailable';
  requestingAd = true;
  try {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const connection = await Promise.race([
      loadSdk(),
      new Promise<null>(resolve => { deadline = setTimeout(() => resolve(null), SDK_WAIT_MS); }),
    ]).finally(() => clearTimeout(deadline));
    const adv = connection?.adv;
    if (!adv || pausedBySdk || !canOpen()) return 'unavailable';
    return await new Promise<Result>(resolve => {
      let rewarded = false;
      let opened = false;
      let failed = false;
      let finished = false;
      const finish = (result: Result) => {
        if (finished) return;
        finished = true;
        clearTimeout(openDeadline);
        clearTimeout(closeDeadline);
        adPauseChange = undefined;
        resolve(rewarded && !failed ? 'rewarded' : result);
      };
      const openDeadline = setTimeout(() => finish('unavailable'), AD_OPEN_WAIT_MS);
      const closeDeadline = setTimeout(() => {
        failed = true;
        finish('unavailable');
      }, AD_CLOSE_WAIT_MS);
      const markOpen = () => {
        if (finished) return;
        opened = true;
        clearTimeout(openDeadline);
      };
      adPauseChange = paused => {
        if (paused) markOpen();
        else if (failed) finish('unavailable');
      };
      const callbacks: AdCallbacks = {
        onOpen: markOpen,
        onClose: () => finish(failed ? 'unavailable' : 'closed'),
        onError: () => {
          failed = true;
          if (!opened) finish('unavailable');
        },
      };
      try {
        if (format === 'rewarded' && adv.showRewardedVideo) {
          adv.showRewardedVideo({ callbacks: { ...callbacks, onRewarded: () => {
            if (!finished) rewarded = true;
          } } });
        } else if (format === 'fullscreen' && adv.showFullscreenAdv) {
          adv.showFullscreenAdv({ callbacks });
        } else finish('unavailable');
      } catch {
        finish('unavailable');
      }
    });
  } catch {
    return 'unavailable';
  } finally {
    requestingAd = false;
  }
}

export async function showFullscreenAd(canOpen = () => true): Promise<void> {
  await showAd('fullscreen', canOpen);
}

export function showRewardedVideo(canOpen = () => true): Promise<Result> {
  return showAd('rewarded', canOpen);
}

export async function testPayments(): Promise<Payments | undefined> {
  if (!import.meta.env.DEV || import.meta.env.VITE_YANDEX_TEST_PAYMENTS !== '1') return;
  return (window as YandexWindow).storageWarsMockPayments;
}

export async function signedPayments(): Promise<SignedPayments | undefined> {
  return (await loadSdk())?.getPayments?.({ signed: true });
}

export async function cloudPlayer(interactive: boolean): Promise<CloudPlayer | undefined> {
  const platform = await loadSdk();
  if (!platform?.getPlayer) return;
  let player = await platform.getPlayer();
  if (!player.isAuthorized() && interactive && platform.auth) {
    await platform.auth.openAuthDialog();
    player = await platform.getPlayer();
  }
  if (player.isAuthorized() && typeof player.getUniqueID === 'function' && player.getUniqueID() &&
      typeof player.getData === 'function' && typeof player.setData === 'function') return player;
}

export async function cloudPayments(): Promise<Payments | undefined> {
  return (await loadSdk())?.getPayments?.({ signed: false });
}

export async function yandexPlayerSignature(interactive: boolean): Promise<string | undefined> {
  const platform = await loadSdk();
  if (!platform?.getPlayer) return;
  let player = await platform.getPlayer({ signed: true });
  if (!player.isAuthorized() && interactive && platform.auth) {
    await platform.auth.openAuthDialog();
    player = await platform.getPlayer({ signed: true });
  }
  return player.isAuthorized() ? player.signature : undefined;
}
