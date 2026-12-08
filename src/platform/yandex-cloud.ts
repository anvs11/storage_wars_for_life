import { applyCommand, purchaseDay, type Stage7State } from '../game/stage7-engine';
import { isProduct } from '../game/purchases';
import type { Payments, PlatformPurchase } from './purchases';
import { decodeStage7Snapshot, encodeStage7Snapshot } from './stage7-save';

export type YandexCloudMode = 'tst' | 'production';
export const yandexTestPayload = 'storage-wars-yandex-cloud-tst-v1';
export function yandexPurchaseAllowed(mode: YandexCloudMode, purchase: PlatformPurchase): boolean {
  return mode === 'tst' ? purchase.developerPayload === yandexTestPayload
    : purchase.developerPayload !== yandexTestPayload;
}
const maxBytes = 195_000;

export interface CloudPlayer {
  isAuthorized(): boolean;
  getUniqueID(): string;
  getData(keys: string[]): Promise<Record<string, unknown>>;
  setData(data: Record<string, unknown>, flush: boolean): Promise<void>;
}
export interface CloudPreferences { read(): readonly (string | null)[]; restore(values: readonly (string | null)[]): void }
const validPreferences = (value: unknown): value is (string | null)[] => Array.isArray(value) && value.length === 3 &&
  value.every((part, index) => part === null || (index === 0 ? ['auto', 'ru', 'en'].includes(part) : ['0', '1'].includes(part)));

export class CloudConflict extends Error {}

export async function withCloudDeadline<T>(operation: Promise<T>, delay = 12_000) {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      deadline = setTimeout(() => reject(Error('Yandex SDK request timed out')), delay);
    })]);
  } finally { clearTimeout(deadline); }
}

export async function openCloudProfile(player: CloudPlayer, mode: YandexCloudMode = 'tst', preferences?: CloudPreferences) {
  const profileKey = mode === 'tst' ? 'storageWarsProfileTst' : 'storageWarsProfileV1';
  const prefsKey = profileKey + 'Preferences';
  let confirmedPrefs: string | undefined;
  let pendingPrefs: string | undefined;
  let confirmed = await read();
  confirmedPrefs = pendingPrefs;
  if (preferences && confirmedPrefs !== undefined) preferences.restore(JSON.parse(confirmedPrefs));
  let attempted: string | undefined;
  let writing = false;

  async function read() {
    const data = await withCloudDeadline(player.getData(preferences ? [profileKey, prefsKey] : [profileKey]));
    const value = data[profileKey];
    const incoming = data[prefsKey];
    if (preferences && incoming !== undefined && (typeof incoming !== 'string' || !validPreferences(JSON.parse(incoming))))
      throw Error('Invalid cloud preferences');
    pendingPrefs = incoming as string | undefined;
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !decodeStage7Snapshot(value)) throw Error('Invalid cloud snapshot');
    return value;
  }


  return {
    owner: player.getUniqueID(),
    get confirmed() { return confirmed; },
    async commit(state: Stage7State, verifyExisting = false) {
      if (writing) throw Error('Cloud update in progress');
      const encoded = encodeStage7Snapshot(state);
      const currentPreferences = preferences?.read();
      if (currentPreferences && !validPreferences(currentPreferences)) throw Error('Invalid local preferences');
      const prefs = currentPreferences ? JSON.stringify(currentPreferences) : undefined;
      const payload = { [profileKey]: encoded, ...(prefs === undefined ? {} : { [prefsKey]: prefs }) };
      if (encoded === null || new TextEncoder().encode(JSON.stringify(payload)).length > maxBytes)
        throw Error('Cloud snapshot exceeds the SDK limit');
      if (encoded === confirmed && prefs === confirmedPrefs && !attempted && !verifyExisting) return;
      writing = true;
      try {
        const current = await read();
        if ((current !== confirmed && (attempted === undefined || current !== attempted)) ||
            (preferences && pendingPrefs !== confirmedPrefs && (attempted === undefined || current !== attempted))) throw new CloudConflict();
        attempted = encoded;
        await withCloudDeadline(player.setData(payload, true));
        confirmed = encoded;
        confirmedPrefs = prefs;
        attempted = undefined;
      } finally { writing = false; }
    },
  };
}

export type YandexCloudProfile = Awaited<ReturnType<typeof openCloudProfile>>;

export function cloudStartupState(confirmed: string | undefined, baseline: string | null, cached: Stage7State | undefined) {
  const remote = confirmed === undefined ? null : decodeStage7Snapshot(confirmed);
  if (cached && baseline === (confirmed ?? '') &&
      (!remote || cached.base.base.game.revision > remote.base.base.game.revision)) return cached;
  return remote;
}

export async function settleCloudPurchase(profile: YandexCloudProfile, state: Stage7State, purchase: PlatformPurchase,
  payments: Pick<Payments, 'consumePurchase'>, publish: (state: Stage7State) => void,
  verifyOwner: () => Promise<void> = async () => {}) {
  const { productID, purchaseToken } = purchase;
  if (!isProduct(productID) || typeof purchaseToken !== 'string' || !purchaseToken || purchaseToken.length > 4096) return;
  const existing = state.receipts?.find(entry => entry.purchaseToken === purchaseToken);
  if (existing && existing.productID !== productID) throw Error('Purchase token belongs to a different product');
  const next = existing ? state : applyCommand(state, { type: 'grantPurchase',
    receipt: { productID, purchaseToken, day: purchaseDay(state) },
    expectedRevision: state.base.base.game.revision });
  if (!existing && next === state) throw Error('Purchase is waiting for a supported game phase');
  await verifyOwner();
  await profile.commit(next, true);
  publish(next);
  await verifyOwner();
  if (productID !== 'remove_forced_ads') await withCloudDeadline(payments.consumePurchase(purchaseToken));
}
