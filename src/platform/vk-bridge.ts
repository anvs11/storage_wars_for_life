import bridge from '@vkontakte/vk-bridge';
import { standalone, type AdResult, type OrderResult, type Platform } from './platform';

type Bridge = Pick<typeof bridge, 'send' | 'subscribe' | 'supportsAsync' | 'isEmbedded'>;
const adResultTimeout = 120_000;

async function within<T>(promise: Promise<T>, milliseconds: number,
  failed?: (reason: 'timeout' | 'sdk-error', code?: number) => void): Promise<T | undefined> {
  let cancel = () => {};
  try {
    return await Promise.race([promise, new Promise<undefined>(resolve => {
      const timer = setTimeout(() => { failed?.('timeout'); resolve(undefined); }, milliseconds);
      cancel = () => clearTimeout(timer);
    })]);
  } catch (error) {
    const code = (error as { error_data?: { error_code?: unknown } } | null)?.error_data?.error_code;
    failed?.('sdk-error', typeof code === 'number' && Number.isSafeInteger(code) ? code : undefined);
    return undefined;
  }
  finally { cancel(); }
}

export function vkLaunch(search: string) {
  const params = new URLSearchParams(search);
  const id = (key: string) => {
    const value = params.getAll(key);
    return value.length === 1 && /^[1-9]\d{0,19}$/.test(value[0]!) ? value[0] : undefined;
  };
  return { params, app: id('vk_app_id'), user: id('vk_user_id'),
    environment: params.get('vk_client') === 'ok' ? 'ok' as const : 'vk' as const };
}

export function vkPlatform(client: Bridge = bridge, search = location.search, fallback = navigator.language,
  viewport = document.documentElement, paymentsEnabled = true, cloudEnabled = false, diagnostics = true): Platform {
  const launch = vkLaunch(search);
  const { app, user, environment, params } = launch;
  const base = { ...standalone(fallback), environment,
    storagePrefix: `stage22:${environment}:${app ?? 'local'}:${user ?? 'guest'}:` };
  const vkDev = cloudEnabled && environment === 'vk';
  const launchClient = params.get('vk_platform') ?? '';
  const device = /^(desktop_web|desktop_web_messenger|desktop_app_messenger)$/.test(launchClient) ? 'desktop'
    : /^(mobile_web|mobile_android|mobile_android_messenger|mobile_iphone|mobile_iphone_messenger|mobile_ipad)$/.test(launchClient)
      ? 'mobile' : 'unknown';
  function diagnostic(stage: string, outcome: string, code?: number) {
    if (import.meta.env.VITE_VK_DIAGNOSTICS !== '0' && vkDev && diagnostics)
      console.info('[VK DEV rewarded]', { device, stage, outcome, ...(code !== undefined ? { code } : {}) });
  }
  function nightDiagnostic(stage: string, outcome: string, code?: number) {
    if (import.meta.env.VITE_VK_DIAGNOSTICS !== '0' && vkDev && diagnostics) console.info('[VK DEV interstitial]', { device, viewportWidth: viewport.clientWidth,
      stage, outcome, ...(code !== undefined ? { code } : {}) });
  }
  if (!app || !user || !client.isEmbedded()) {
    diagnostic('init', 'outside-vk-container');
    nightDiagnostic('init', 'outside-vk-container');
    return base;
  }

  let pause: ((state: boolean) => void) | undefined;
  let hidden = false;
  let mayReward = false;
  let mayBanner = false;
  let mayOrder = false;
  let mayGetLaunch = false;
  let desiredBanner = false;
  let visibleBanner = false;
  let updatingBanner = false;
  let closedByUser = false;
  let windowOpen = false;
  let adPending = false;
  let adsInitialized = false;
  let showAdsSupported = false;
  let directAds = false;
  let returned: (() => void) | undefined;
  let nextInterstitial = Date.now() + 90_000;
  // Launch params are only hints here. An authenticated profile requires server verification.
  const android = /^(mobile_android|mobile_android_ok)$/.test(params.get('vk_platform') ?? '');
  const supports = (method: Parameters<Bridge['supportsAsync']>[0]) => within(client.supportsAsync(method), 1800);
  const noAdsBefore = environment === 'ok' && import.meta.env.MODE === 'vk' ? Date.now() + 30_000 : 0;
  const init = (async () => {
    const result = await within(client.send('VKWebAppInit'), 3200, (reason, code) => diagnostic('init', reason, code));
    diagnostic('init', result?.result ? 'ready' : 'unavailable');
    nightDiagnostic('init', result?.result ? 'ready' : 'unavailable');
    if (!result?.result) return false;
    adsInitialized = true;
    [mayReward, mayBanner, mayOrder, mayGetLaunch] = await Promise.all([
      environment === 'vk' || android ? Promise.all([
        supports('VKWebAppCheckNativeAds'), supports('VKWebAppShowNativeAds'),
      ]).then(([check, show]) => {
        showAdsSupported = show === true;
        directAds = vkDev && check !== true && showAdsSupported;
        diagnostic('support', `check=${check};show=${show}`);
        nightDiagnostic('support', `check=${check};show=${show}`);
        return check === true && show === true;
      }) : false,
      environment === 'vk' ? Promise.all([
        supports('VKWebAppShowBannerAd'), supports('VKWebAppHideBannerAd'),
      ]).then(flags => flags.every(Boolean)) : false,
      paymentsEnabled && environment === 'vk' ? supports('VKWebAppShowOrderBox').then(Boolean) : false,
      paymentsEnabled && environment === 'vk' ? supports('VKWebAppGetLaunchParams').then(Boolean) : false,
    ]);
    return true;
  })();

  client.subscribe(({ detail }) => {
    if (detail.type === 'VKWebAppViewHide' || detail.type === 'VKWebAppViewRestore') {
      const wasHidden = hidden;
      hidden = detail.type === 'VKWebAppViewHide';
      pause?.(hidden);
      if (wasHidden && !hidden) returned?.();
    }
    if (detail.type === 'VKWebAppBannerAdClosedByUser') {
      closedByUser = true;
      visibleBanner = false;
    }
    if (detail.type === 'VKWebAppUpdateInsets') {
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const pixels = detail.data.insets[side];
        if (Number.isFinite(pixels) && pixels >= 0 && pixels <= 180)
          viewport.style.setProperty(`--platform-inset-${side}`, `${pixels}px`);
      }
    }
  });

  async function externalWindow<T>(open: () => Promise<T>, unavailable: T): Promise<T> {
    if (windowOpen) return unavailable;
    windowOpen = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lostFocus = false;
    const leave = () => { lostFocus = true; };
    const reenter = () => { if (lostFocus && !hidden) returned?.(); };
    const visibility = () => { if (document.hidden) leave(); else reenter(); };
    globalThis.addEventListener?.('blur', leave);
    globalThis.addEventListener?.('focus', reenter);
    globalThis.document?.addEventListener('visibilitychange', visibility);
    try {
      return await Promise.race([
        open().catch(() => unavailable),
        new Promise<T>(resolve => { returned = () => {
          // Give the SDK time to send its terminal result after the game returns.
          timer ??= globalThis.setTimeout(() => resolve(unavailable), 1800);
        }; }),
      ]);
    } finally {
      clearTimeout(timer);
      globalThis.removeEventListener?.('blur', leave);
      globalThis.removeEventListener?.('focus', reenter);
      globalThis.document?.removeEventListener('visibilitychange', visibility);
      returned = undefined;
      windowOpen = false;
    }
  }

  async function ad(ad_format: 'reward' | 'interstitial', canOpen: () => boolean): Promise<AdResult> {
    const trace = ad_format === 'reward' ? diagnostic : nightDiagnostic;
    // The web SDK can cache a failed support discovery as an empty method list.
    // In VK DEV allow a real inventory probe even when discovery could not confirm the methods.
    const eligible = vkDev ? await init : mayReward;
    if (!eligible || windowOpen || (vkDev && adPending) || hidden || Date.now() < noAdsBefore || !canOpen()) {
      trace('request', !eligible ? 'bridge-not-ready' : hidden ? 'container-hidden'
        : windowOpen || adPending ? 'ad-in-progress' : 'skipped-by-logic');
      return 'unavailable';
    }
    if (vkDev) adPending = true;
    try {
      const directNight = vkDev && ad_format === 'interstitial';
      if (directNight) trace('inventory', 'checking-via-direct-show');
      else if (!directAds) {
        const check = await within(client.send('VKWebAppCheckNativeAds', { ad_format }), 3500,
          (reason, code) => trace('inventory', reason, code));
        if (check) trace('inventory', check.result === true ? 'available' : 'no-fill');
        if (check?.result !== true) {
          if (check || !vkDev || !showAdsSupported) return 'unavailable';
          trace('inventory', 'check-unavailable-using-show');
        }
      } else trace('inventory', 'method-unsupported-using-show');
      if (hidden || !canOpen()) { trace('request', 'skipped-by-logic'); return 'unavailable'; }
      const result = await externalWindow<AdResult>(async () => {
        if (directNight) nextInterstitial = Date.now() + 180_000;
        trace('show', 'requested');
        const shown = await within(client.send('VKWebAppShowNativeAds', { ad_format }), adResultTimeout,
          (reason, code) => trace('show', reason, code));
        if (!shown) return 'unavailable';
        trace('show', shown.result === true ? 'shown' : 'closed-or-no-fill');
        return ad_format === 'reward' && shown.result === true ? 'rewarded' : 'closed';
      }, 'unavailable');
      trace('result', result);
      return result;
    } catch {
      trace('request', 'sdk-error');
      return 'unavailable';
    } finally { adPending = false; }
  }

  async function updateBanner() {
    if (!mayBanner || updatingBanner || closedByUser || desiredBanner === visibleBanner) return;
    updatingBanner = true;
    const requested = desiredBanner;
    let applied = false;
    try {
      const result = await (requested
        ? client.send('VKWebAppShowBannerAd', { banner_location: 'bottom', layout_type: 'resize', height_type: 'compact', can_close: true })
        : client.send('VKWebAppHideBannerAd'));
      applied = result.result === true;
      if (applied && !closedByUser) visibleBanner = requested;
    } catch { /* A failed show can be retried on the next eligible transition. */ }
    finally {
      updatingBanner = false;
      if (applied && desiredBanner !== requested) void updateBanner();
    }
  }

  const okCloud = environment === 'ok' && import.meta.env.VITE_OK_ACCUMULATED_ADS === '1';
  const vkStorage: Platform['vkStorage'] = cloudEnabled && (environment === 'vk' || okCloud) ? async () => {
    if (!await init) throw Error('VK Bridge unavailable');
    const checkOwner = async () => {
      const profile = await within(client.send('VKWebAppGetUserInfo'), 2800);
      if (!profile || String(profile.id) !== user) throw Error('VK storage account mismatch');
    };
    await checkOwner();
    const available = await Promise.all([supports('VKWebAppStorageGet'), supports('VKWebAppStorageSet')]);
    if (!available.every(Boolean)) return;
    const remoteKey = (key: string) => environment === 'ok' ? `ok_${key}` : key;
    return {
      owner: `${environment}:${app}:${user}`,
      async read(keys) {
        const result = await within(client.send('VKWebAppStorageGet', { keys: keys.map(remoteKey) }), 3500);
        if (!Array.isArray(result?.keys) || result.keys.some(entry =>
          !entry || typeof entry.key !== 'string' || typeof entry.value !== 'string')) throw Error('VK storage read failed');
        return new Map(result.keys.map(({ key, value }) => [environment === 'ok' && key.startsWith('ok_') ? key.slice(3) : key, value]));
      },
      async write(key, value) {
        await checkOwner();
        const result = await within(client.send('VKWebAppStorageSet', { key: remoteKey(key), value }), 3500);
        if (!result?.result) throw Error('VK storage write failed');
      },
    };
  } : undefined;

  return {
    ...base,
    ...(vkStorage ? { vkStorage } : {}),
    async language() {
      await init;
      return params.get('vk_language') || fallback;
    },
    ready(onPause) { pause = onPause; onPause(hidden); },
    canReward: () => vkDev ? adsInitialized : mayReward,
    rewarded: canOpen => ad('reward', canOpen),
    interstitial: async canOpen => {
      if (Date.now() < nextInterstitial) { nightDiagnostic('request', 'frequency-cap'); return; }
      if (await ad('interstitial', canOpen) !== 'unavailable') nextInterstitial = Date.now() + 180_000;
    },
    banner(visible) {
      if (desiredBanner === visible) return;
      desiredBanner = visible;
      void init.then(updateBanner);
    },
    async credentials() {
      if (!paymentsEnabled) return;
      if (!await init) return;
      if (mayGetLaunch) {
        const payload = await within(client.send('VKWebAppGetLaunchParams'), 1800);
        if (payload?.sign) {
          return new URLSearchParams(Object.entries(payload).filter(([key, value]) =>
            (key === 'sign' || key.startsWith('vk_')) && value !== undefined)
            .map(([key, value]) => [key, String(value)])).toString();
        }
      }
      return params.has('sign') ? params.toString() : undefined;
    },
    canOrder: () => mayOrder,
    async orderBox(item) {
      if (!paymentsEnabled || !mayOrder || hidden) return { status: 'unavailable' };
      return externalWindow<OrderResult>(async () => {
        const response = await client.send('VKWebAppShowOrderBox', { type: 'item', item });
        const order = String(response.order_id);
        return response.status === 'success' && /^[1-9]\d{0,19}$/.test(order)
          ? { status: 'submitted', order } : { status: 'closed' };
      }, { status: 'unavailable' });
    },
  };
}
