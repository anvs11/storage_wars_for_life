import { applyCommand, purchaseDay, type Stage7State } from '../game/stage7-engine';
import { isProduct } from '../game/purchases';
import type { Payments, PlatformPurchase } from './purchases';
import { decodeStage7Snapshot, encodeStage7Snapshot } from './stage7-save';

const profileKey = 'storageWarsProfileTst';
const maxBytes = 195_000;

export interface CloudPlayer {
  isAuthorized(): boolean;
  getUniqueID(): string;
  getData(keys: string[]): Promise<Record<string, unknown>>;
  setData(data: Record<string, unknown>, flush: boolean): Promise<void>;
}

export class CloudConflict extends Error {}

export async function withCloudDeadline<T>(operation: Promise<T>, delay = 12_000) {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      deadline = setTimeout(() => reject(Error('Yandex SDK request timed out')), delay);
    })]);
  } finally { clearTimeout(deadline); }
}

export async function openCloudProfile(player: CloudPlayer) {
  let confirmed = await read();
  let attempted: string | undefined;
  let writing = false;

  async function read() {
    const value = (await withCloudDeadline(player.getData([profileKey])))[profileKey];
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
      if (encoded === null || new TextEncoder().encode(JSON.stringify({ [profileKey]: encoded })).length > maxBytes)
        throw Error('Cloud snapshot exceeds the SDK limit');
      if (encoded === confirmed && !attempted && !verifyExisting) return;
      writing = true;
      try {
        const current = await read();
        if (current !== confirmed && (attempted === undefined || current !== attempted)) throw new CloudConflict();
        attempted = encoded;
        await withCloudDeadline(player.setData({ [profileKey]: encoded }, true));
        confirmed = encoded;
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
  payments: Pick<Payments, 'consumePurchase'>, publish: (state: Stage7State) => void) {
  const { productID, purchaseToken } = purchase;
  if (!isProduct(productID) || typeof purchaseToken !== 'string' || !purchaseToken || purchaseToken.length > 4096) return;
  const existing = state.receipts?.find(entry => entry.purchaseToken === purchaseToken);
  if (existing && existing.productID !== productID) throw Error('Purchase token belongs to a different product');
  const next = existing ? state : applyCommand(state, { type: 'grantPurchase',
    receipt: { productID, purchaseToken, day: purchaseDay(state) },
    expectedRevision: state.base.base.game.revision });
  if (!existing && next === state) throw Error('Purchase is waiting for a supported game phase');
  await profile.commit(next, true);
  publish(next);
  if (productID !== 'remove_forced_ads') await withCloudDeadline(payments.consumePurchase(purchaseToken));
}
