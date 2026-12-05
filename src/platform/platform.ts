import type { SaveStorage } from './save';
import type { Payments, SignedPayments } from './purchases';
import type { CloudPlayer } from './yandex-cloud';
import type { VkStorage } from './vk-cloud-save';

export type Environment = 'standalone' | 'yandex' | 'vk' | 'ok';
export type AdResult = 'rewarded' | 'closed' | 'unavailable';
export type OrderResult = { status: 'submitted'; order: string } | { status: 'closed' | 'unavailable' };

export interface Platform {
  environment: Environment;
  storagePrefix: string;
  language(): Promise<string>;
  ready(onPause: (paused: boolean) => void): void | Promise<void>;
  gameplay(active: boolean): void;
  banner(visible: boolean): void;
  canReward(): boolean;
  rewarded(canOpen: () => boolean): Promise<AdResult>;
  interstitial(canOpen: () => boolean): Promise<void>;
  credentials(interactive: boolean): Promise<string | undefined>;
  signedPayments(): Promise<SignedPayments | undefined>;
  testPayments(): Promise<Payments | undefined>;
  cloudPlayer?(interactive: boolean): Promise<CloudPlayer | undefined>;
  cloudPayments?(): Promise<Payments | undefined>;
  vkStorage?(): Promise<VkStorage | undefined>;
  canOrder?(): boolean;
  orderBox?: (sku: string) => Promise<OrderResult>;
}

export function namespacedStorage(storage: SaveStorage, prefix: string): SaveStorage {
  return {
    getItem: key => storage.getItem(prefix + key),
    setItem: (key, value) => storage.setItem(prefix + key, value),
  };
}

export function guestStorage(storage: SaveStorage, prefix: string) {
  const namespaced = namespacedStorage(storage, prefix);
  if (!prefix) return { storage: namespaced, temporary: false };
  try {
    // Do not turn a later failed write to a real profile into a successful in-memory save.
    namespaced.getItem('storage-wars.stage2');
    return { storage: namespaced, temporary: false };
  } catch {
    const session = new Map<string, string>();
    return {
      temporary: true,
      storage: {
        getItem: (key: string) => session.get(key) ?? null,
        setItem: (key: string, value: string) => { session.set(key, value); },
      },
    };
  }
}

export function standalone(language: string): Platform {
  return {
    environment: 'standalone', storagePrefix: '', language: async () => language,
    ready() {}, gameplay() {}, banner() {}, canReward: () => false,
    rewarded: async () => 'unavailable', interstitial: async () => {},
    credentials: async () => undefined, signedPayments: async () => undefined, testPayments: async () => undefined,
  };
}

export async function gamePlatform(): Promise<Platform> {
  if (import.meta.env.MODE === 'vk' || import.meta.env.MODE === 'vk-payments') {
    const { vkPlatform } = await import('./vk-bridge');
    return vkPlatform(undefined, undefined, undefined, undefined, import.meta.env.MODE === 'vk-payments',
      import.meta.env.MODE === 'vk' && import.meta.env.VITE_VK_CLOUD_SAVE === '1',
      import.meta.env.VITE_VK_DIAGNOSTICS === '1');
  }
  if (import.meta.env.MODE === 'yandex' || import.meta.env.DEV) {
    const yandex = await import('./yandex-ads');
    return {
      ...standalone(navigator.language), environment: 'yandex',
      language: yandex.platformLanguage, ready: yandex.signalGameReady, gameplay: yandex.setGameplayActive,
      banner: yandex.setStickyBanner, canReward: () => true, rewarded: yandex.showRewardedVideo,
      interstitial: yandex.showFullscreenAd, credentials: yandex.yandexPlayerSignature,
      signedPayments: yandex.signedPayments, testPayments: yandex.testPayments,
      cloudPlayer: yandex.cloudPlayer, cloudPayments: yandex.cloudPayments,
    };
  }
  return standalone(navigator.language);
}
