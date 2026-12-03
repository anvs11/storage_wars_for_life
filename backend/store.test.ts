import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { entitlement, type Product } from '../src/game/purchases';
import { profileFrame } from '../src/game/profile-frame';
import { newGame as legacyGame } from '../src/game/stage5-engine';
import { applyCommand, migrateStage5, newGame, purchaseDay, type Stage7State } from '../src/game/stage7-engine';
import { finishConsumption } from '../src/platform/account-api';
import { encodeStage7Snapshot } from '../src/platform/stage7-save';
import { PurchaseStore, type ServerConfig } from './store';

const config = {
  realm: 'local', secret: 'unit-test-only', appId: '663036', allowCheckout: true,
  playerIdPath: ['data', 'id'], playerAuthorizedPath: ['data', 'authorized'],
  purchaseOwnerPath: ['data', 'owner'], paidStatus: 'paid',
} as const satisfies ServerConfig;
const initialTime = 1_798_900_000;
let now = initialTime;
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
  now = initialTime;
});

function fixture(override: Partial<ServerConfig> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'storage-wars-ledger-'));
  const file = join(dir, 'ledger.sqlite');
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  function open(additional: Partial<ServerConfig> = {}) {
    const shop = new PurchaseStore(file, { ...config, ...override, ...additional }, () => now);
    cleanup.push(() => shop.close());
    return shop;
  }
  return { file, open, store: open() };
}

function sign(data: unknown, issuedAt = now, secret: string = config.secret) {
  const json = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', issuedAt, data }));
  return createHmac('sha256', secret).update(json).digest('base64') + '.' + json.toString('base64');
}
const player = (id: string, issuedAt = now, authorized = true) => sign({ id, authorized }, issuedAt);
const rev = (state: Stage7State) => state.base.base.game.revision;

function command(store: PurchaseStore, owner: string, type: string, fields: Record<string, unknown> = {}) {
  const { state } = store.profile(owner);
  const result = store.command(owner, { ...fields, type, expectedRevision: rev(state) });
  expect(result.kind, type).toBe('saved');
  return result.state;
}

function account(store: PurchaseStore, id = 'a', skip = true) {
  const session = store.authenticate(player(id)).session;
  const owner = store.ownerFor(session);
  if (skip) command(store, owner, 'skipStory');
  return { session, owner, proof: () => player(id) };
}

function entry(id: Product, intent: string, token: string, owner = 'a') {
  return { product: { id, price: { code: 'TST' } }, token, status: 'paid', developerPayload: intent, owner };
}

function purchase(store: PurchaseStore, id: Product, owner: string, token: string) {
  const intent = store.intent(owner, id, player('a'), rev(store.profile(owner).state));
  const data = entry(id, intent, token);
  return { data, result: store.settle(owner, sign(data), 'checkout', intent) };
}

it('C01 rejects forged, stale or unsigned identity and conflicting, unconfirmed or non-TST purchases', () => {
  const { store } = fixture();
  const { owner } = account(store);
  const second = account(store, 'b');
  expect(() => store.authenticate(player('a', now - 301))).toThrow('unverified_account');
  expect(() => store.authenticate(player('a', now, false))).toThrow('unverified_account');
  expect(() => store.authenticate(sign({ id: 'a', authorized: true }, now, 'wrong-key'))).toThrow('invalid_signature');
  expect(() => store.intent(owner, 'unknown', player('a'), rev(store.profile(owner).state))).toThrow('unknown_product');
  expect(() => store.intent(owner, 'coins_25000', second.proof(), rev(store.profile(owner).state))).toThrow('account_changed');
  const intent = store.intent(owner, 'coins_25000', player('a'), rev(store.profile(owner).state));
  const data = entry('coins_25000', intent, 'token');
  expect(() => store.settle(owner, 'malformed', 'checkout', intent)).toThrow('invalid_signature');
  expect(() => store.settle(owner, sign([data]), 'checkout', intent)).toThrow('invalid_purchase_payload');
  expect(() => store.settle(owner, sign(data), 'reconcile')).toThrow('invalid_purchase_payload');
  expect(() => store.settle(owner, sign({ ...data, status: 'waiting' }), 'checkout', intent)).toThrow('unverified_purchase');
  expect(() => store.settle(owner, sign({ ...data, product: { id: 'coins_25000', price: { code: 'YAN' } } }), 'checkout', intent)).toThrow('unverified_purchase');
  expect(() => store.settle(second.owner, sign(data), 'checkout', intent)).toThrow('unverified_purchase');
  expect(() => store.settle(second.owner, sign({ ...data, owner: 'b' }), 'checkout', intent)).toThrow('purchase_conflict');
  expect(() => store.settle(owner, sign(data), 'checkout', 'wrong-intent')).toThrow('purchase_conflict');
  expect(() => store.command(owner, { type: 'grantPurchase', receipt: {}, expectedRevision: 1 })).toThrow('invalid_command');
  expect(() => store.command(owner, { type: 'spend', offerId: 'constructor', expectedRevision: 1 })).toThrow('invalid_command');
  expect(store.profile(owner).state.receipts).toBeUndefined();
  const independent = store.settle(owner, sign([{ ...data, status: 'waiting' }, data, { ...data, product: { id: 'third_party' } }]), 'reconcile');
  expect(independent).toMatchObject({ consume: ['token'], unresolved: 2, state: { paidBalance: 25_000 } });
});

it('B02/C02 credits each exact package once, rejects duplicate intent and stale spending on a second connection', () => {
  const { store, open } = fixture();
  const { owner, session } = account(store);
  const other = open();
  expect(other.ownerFor(session)).toBe(owner);
  let total = 0;
  for (const [id, amount] of [['coins_25000', 25_000], ['coins_70000', 70_000], ['coins_150000', 150_000]] as const) {
    total += amount;
    const { data, result } = purchase(store, id, owner, id + '-token');
    expect(result.state.paidBalance).toBe(total);
    expect(profileFrame(result.state).view.auctionBank).toBe(0);
    expect(other.settle(owner, sign([data]), 'reconcile').state.paidBalance).toBe(total);
    expect(() => other.settle(owner, sign({ ...data, token: 'another-' + id }), 'checkout', data.developerPayload)).toThrow('purchase_conflict');
  }
  const hub = command(store, owner, 'navigate', { room: 'auctions' });
  expect(store.command(owner, { type: 'enterAuction', tier: 'ordinary', expectedRevision: rev(hub) }).kind).toBe('ignored');
  const pay = { type: 'spend', offerId: 'diner', expectedRevision: rev(hub) };
  expect(store.command(owner, pay).state.paidBalance).toBe(244_550);
  expect(other.command(owner, pay)).toMatchObject({ kind: 'stale', state: { paidBalance: 244_550 } });
});

it('C03 rolls the ledger back when writing the profile fails, then restores even an old purchase', () => {
  const { store, file } = fixture();
  const { owner } = account(store);
  const sql = new DatabaseSync(file);
  cleanup.push(() => sql.close());
  const intent = store.intent(owner, 'coins_25000', player('a'), rev(store.profile(owner).state));
  const data = entry('coins_25000', intent, 'during-db-error');
  const original = sign(data);
  sql.exec("CREATE TRIGGER reject_update BEFORE UPDATE OF snapshot ON profiles BEGIN SELECT RAISE(FAIL, 'fixture'); END");
  expect(() => store.settle(owner, original, 'checkout', intent)).toThrow();
  expect(sql.prepare('SELECT COUNT(*) AS count FROM purchases').get()?.count).toBe(0);
  sql.exec('DROP TRIGGER reject_update');
  now += 60 * 60 * 24 * 42;
  expect(store.settle(owner, original, 'checkout', intent)).toMatchObject({ state: { paidBalance: 25_000 }, consume: ['during-db-error'] });
});

it('A07/C04–C07 restores spent balance and permanent rights across device, consume failure and a different account', async () => {
  const { store, open, file } = fixture();
  const { owner } = account(store);
  const money = purchase(store, 'coins_25000', owner, 'money');
  const sql = new DatabaseSync(file);
  cleanup.push(() => sql.close());
  const retired = 'a'.repeat(64);
  sql.prepare('INSERT INTO purchase_intents VALUES (?, ?, ?, ?, ?, ?)')
    .run(createHash('sha256').update(retired).digest('hex'), config.appId, owner, 'remove_forced_ads', now, now + 180);
  const historical = entry('remove_forced_ads', retired, 'night');
  const right = { data: historical, result: store.settle(owner, sign(historical), 'checkout', retired) };
  expect(right.result.consume).toEqual([]);
  expect(profileFrame(right.result.state).noNightAds).toBe(true);
  expect(() => store.intent(owner, 'remove_forced_ads', player('a'), rev(right.result.state))).toThrow('unknown_product');
  const consumePurchase = vi.fn().mockRejectedValueOnce(Error('lost after grant')).mockResolvedValue(undefined);
  const acknowledge = vi.fn(async (token: string) => store.acknowledge(owner, token));
  expect(await finishConsumption({ consumePurchase }, money.result.consume, acknowledge)).toBe(false);
  expect(acknowledge).not.toHaveBeenCalled();

  const secondDevice = open({ allowCheckout: false });
  const snapshot = secondDevice.authenticate(player('a'));
  expect(snapshot.canCheckout).toBe(false);
  expect(secondDevice.ownerFor(snapshot.session)).toBe(owner);
  const retry = secondDevice.settle(owner, sign([right.data, money.data]), 'reconcile');
  expect(retry).toMatchObject({ consume: ['money'], state: { paidBalance: 25_000 } });
  expect(await finishConsumption({ consumePurchase }, retry.consume, acknowledge)).toBe(true);
  expect(acknowledge).toHaveBeenCalledExactlyOnceWith('money');
  expect(sql.prepare('SELECT COUNT(*) AS count FROM purchases WHERE consumed_at IS NOT NULL').get()?.count).toBe(1);
  command(secondDevice, owner, 'spend', { offerId: 'diner' });
  const restored = store.authenticate(player('a')).state;
  expect(restored).toMatchObject({ paidBalance: 24_550, calendar: { period: 'afternoon' }, paidVisit: { open: true } });
  expect(store.settle(owner, sign([]), 'reconcile').state).toEqual(restored);
  const reset = command(store, owner, 'restart');
  expect(profileFrame(reset).noNightAds).toBe(true);
  expect(command(store, owner, 'skipStory').base.base.game.bank).toBe(24_550);
  const other = store.authenticate(player('b'));
  expect(other.state.paidBalance).toBeUndefined();
  expect(profileFrame(other.state).noNightAds).toBe(false);
  expect(() => store.confirmAccount(owner, player('b'))).toThrow('account_changed');
  store.revoke(other.session);
  expect(() => store.ownerFor(other.session)).toThrow('session_required');
  expect(() => open({ realm: 'tst' })).toThrow('Database belongs to another app or realm');
});

it('C08 persists a confirmed payment in the middle of an auction and applies it in the next safe hub', () => {
  const { store, open } = fixture();
  const { owner } = account(store, 'a', false);
  const guest = applyCommand(newGame(10), { type: 'skipStory', expectedRevision: 0 });
  if (guest.base.base.relationshipOpen || guest.base.base.game.phase !== 'hub') throw Error('Expected hub');
  const funded: Stage7State = { ...guest, base: { ...guest.base, base: { ...guest.base.base,
    game: { ...guest.base.base.game, bank: 20_000 } } } };
  store.importGuest(owner, encodeStage7Snapshot(funded));
  const intent = store.intent(owner, 'coins_25000', player('a'), rev(funded));
  command(store, owner, 'navigate', { room: 'auctions' });
  command(store, owner, 'enterAuction', { tier: 'ordinary' });
  const data = entry('coins_25000', intent, 'during-auction');
  const verified = store.settle(owner, sign(data), 'checkout', intent);
  expect(verified).toMatchObject({ pending: 1, consume: [] });
  expect(verified.state.paidBalance).toBeUndefined();
  const another = open();
  const same = another.authenticate(player('a')).state;
  expect(rev(same)).toBe(rev(verified.state));
  command(another, owner, 'leaveAuction');
  if (another.profile(owner).state.base.base.game.phase === 'result') command(another, owner, 'nextLot');
  expect(another.settle(owner, sign([data]), 'reconcile')).toMatchObject({
    pending: 0, consume: ['during-auction'], state: { paidBalance: 25_000 },
  });
});

it('B03 keeps seven game days through restart and accepts renewal after the expiry', () => {
  const { store } = fixture();
  const { owner } = account(store);
  const protectedProfile = purchase(store, 'review_protection_7d', owner, 'first-protection').result.state;
  expect(profileFrame(protectedProfile).reviewDays).toBe(7);
  const waitDay = () => {
    if (store.profile(owner).state.base.room !== 'home') command(store, owner, 'navigate', { room: 'home' });
    command(store, owner, 'waitUntilNextPeriod');
    command(store, owner, 'waitUntilNextPeriod');
    command(store, owner, 'waitUntilNextPeriod');
    command(store, owner, 'sleep');
    return command(store, owner, 'wakeUp');
  };
  for (let day = 2; day <= 7; day++) {
    waitDay();
    const state = store.profile(owner).state;
    expect(purchaseDay(state)).toBe(day);
    expect(profileFrame(state).reviewDays).toBe(8 - day);
    expect(() => store.intent(owner, 'review_protection_7d', player('a'), rev(state))).toThrow('checkout_unavailable');
  }
  const restart = command(store, owner, 'restart');
  expect(purchaseDay(restart)).toBe(7);
  expect(profileFrame(restart).reviewDays).toBe(1);
  command(store, owner, 'skipStory');
  const expired = waitDay();
  expect(purchaseDay(expired)).toBe(8);
  expect(entitlement(expired.receipts!, 'review_protection_7d', purchaseDay(expired))).toBe(false);
  expect(profileFrame(purchase(store, 'review_protection_7d', owner, 'renewed-protection').result.state).reviewDays).toBe(7);
});

it('C09 imports a validated legacy guest once and rejects unverified purchases from a v16 snapshot', () => {
  const { store } = fixture();
  const { owner } = account(store, 'a', false);
  const old = applyCommand(migrateStage5(legacyGame(64)), { type: 'skipStory', expectedRevision: 0 });
  const oldSave = encodeStage7Snapshot(old);
  expect(oldSave && JSON.parse(oldSave).version).toBe(8);
  const imported = store.importGuest(owner, oldSave);
  expect(profileFrame(imported).view.screen).toMatchObject({ bank: profileFrame(old).view.screen.bank, revision: rev(old) });
  expect(() => store.importGuest(owner, oldSave)).toThrow('profile_exists');
  const other = account(store, 'b', false);
  const yard = applyCommand(newGame(64), { type: 'skipStory', expectedRevision: 0 });
  const injected = applyCommand(yard, { type: 'grantPurchase', expectedRevision: rev(yard),
    receipt: { productID: 'coins_150000', purchaseToken: 'unverified-local-token', day: 1 } });
  expect(injected.paidBalance).toBe(150_000);
  const injectedSave = encodeStage7Snapshot(injected);
  expect(injectedSave && JSON.parse(injectedSave).version).toBe(16);
  expect(() => store.importGuest(other.owner, injectedSave)).toThrow('invalid_guest_profile');
  expect(store.profile(other.owner).state.paidBalance).toBeUndefined();
});

it('permits TST checkout only to the independently configured test account', () => {
  const { store } = fixture({ realm: 'tst', testAccountIds: ['a'] });
  const a = account(store);
  const b = account(store, 'b');
  expect(store.authenticate(a.proof()).canCheckout).toBe(true);
  expect(store.authenticate(b.proof()).canCheckout).toBe(false);
  expect(() => store.intent(b.owner, 'coins_25000', b.proof(), rev(store.profile(b.owner).state))).toThrow('checkout_disabled');
  expect(purchase(store, 'coins_25000', a.owner, 'tst-only').result.state.paidBalance).toBe(25_000);
});

it('releases a cancelled window without discarding delayed purchase proof', () => {
  const { store } = fixture();
  const { owner, proof } = account(store);
  const revision = rev(store.profile(owner).state);
  const first = store.intent(owner, 'coins_25000', proof(), revision);
  expect(() => store.intent(owner, 'coins_25000', proof(), revision)).toThrow('checkout_pending');
  store.releaseIntent(owner, first);
  const second = store.intent(owner, 'coins_25000', proof(), revision);
  expect(second).not.toBe(first);
  const restored = store.settle(owner, sign([entry('coins_25000', first, 'late-proof')]), 'reconcile');
  expect(restored).toMatchObject({ consume: ['late-proof'], state: { paidBalance: 25_000 } });
  expect(store.settle(owner, sign([]), 'reconcile').state.paidBalance).toBe(25_000);
});
