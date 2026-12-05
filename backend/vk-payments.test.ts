import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { Stage7State } from '../src/game/stage7-engine';
import { decodeStage7Snapshot, encodeStage7Snapshot } from '../src/platform/stage7-save';
import { PurchaseStore, type ServerConfig } from './store';
import { handleVkTestNotice, verifyVkLaunch, vkCatalog, vkSkus } from './vk-payments';

const secret = 'test-only-key';
const now = 1_798_900_000;
const appId = '2718';
const config = {
  appId, secret, provider: 'vk', realm: 'tst', allowCheckout: true, testAccountIds: ['15', '27'],
  playerIdPath: [], playerAuthorizedPath: [], purchaseOwnerPath: [], paidStatus: 'paid',
} as const satisfies ServerConfig;
const offers = vkCatalog(JSON.stringify(vkSkus.map((id, index) => ({
  id, item: 'item-' + index, itemId: index + 10, amount: index + 1, currency: 'VOTE',
}))));

function launch(fields: Record<string, string> = {}) {
  const params = new URLSearchParams({ vk_user_id: '15', vk_app_id: appId, vk_ts: String(now), ...fields });
  params.sort();
  params.set('sign', createHmac('sha256', secret).update(params.toString()).digest('base64url'));
  return params.toString();
}

function notice(fields: Record<string, string> = {}) {
  const params = new URLSearchParams({
    notification_type: 'order_status_change_test', order_id: '400', user_id: '15', receiver_id: '15',
    app_id: appId, item: 'item-0', item_id: '10', item_price: '1', status: 'chargeable', ...fields,
  });
  params.sort();
  const message = [...params].map(([key, value]) => key + '=' + value).join('');
  params.set('sig', createHash('md5').update(message + secret).digest('hex'));
  return params.toString();
}

it('binds the signed launch to the server application, network and time', () => {
  expect(verifyVkLaunch(launch(), config, now)).toBe('15');
  expect(verifyVkLaunch(launch({ vk_user_id: '9007199254740999', vk_client: 'ok' }), { ...config, provider: 'ok' }, now))
    .toBe('9007199254740999');
  for (const params of [launch({ vk_app_id: '2719' }), launch({ vk_ts: String(now - 3601) }),
    launch({ vk_client: 'ok' }), launch().replace('=15', '=17'), launch() + '&vk_user_id=15']) {
    expect(() => verifyVkLaunch(params, config, now)).toThrow();
  }
});

it('rejects invalid callbacks before passing any order to the ledger', () => {
  const handle = (raw: string) => handleVkTestNotice(raw, appId, secret, offers, id => id === '15', () => {
    throw Error('must not reach ledger');
  });
  expect(handle(notice({ notification_type: 'get_item_test' }))).toMatchObject({ response: { item_id: 10, price: 1 } });
  for (const fields of [{ item_price: '11' }, { currency: 'RUB' }, { status: 'canceled' },
    { user_id: '27', receiver_id: '27' }, { receiver_id: '27' }, { item: 'remove_forced_ads' },
    { app_id: '2719' }, { notification_type: 'order_status_change' }, { item_id: '31' }]) {
    expect(() => handle(notice(fields))).toThrow(/^(unverified_purchase|unknown_product|checkout_disabled)$/);
  }
  expect(() => handle(notice().replace('order_id=400', 'order_id=401'))).toThrow('unverified_purchase');
});

it('recovers all three fulfilled packs once after concurrent deliveries, restart and login on another device', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage22-vk-'));
  const file = join(dir, 'test.sqlite');
  let store = new PurchaseStore(file, config, () => now);
  try {
    const original = store.authenticate(launch());
    const owner = store.ownerFor(original.session);
    store.revoke(original.session);
    const accept = (raw: string) => handleVkTestNotice(raw, appId, secret, offers, () => true, order => store.socialOrder(order));
    const second = new PurchaseStore(file, config, () => now);
    try {
      const result = await Promise.all([Promise.resolve().then(() => accept(notice())),
        Promise.resolve().then(() => handleVkTestNotice(notice(), appId, secret, offers, () => true, order => second.socialOrder(order)))]);
      expect(result[0]).toEqual(result[1]);
      for (let retry = 0; retry < 10; retry++) expect(accept(notice())).toEqual(result[0]);
      expect(() => accept(notice({ user_id: '27', receiver_id: '27' }))).toThrow('order_collision');
    } finally { second.close(); }
    const database = new DatabaseSync(file);
    try {
      database.exec("CREATE TRIGGER stage22_fault BEFORE INSERT ON social_orders BEGIN SELECT RAISE(ABORT, 'injected write error'); END");
      const next = notice({ order_id: '401', item: 'item-1', item_id: '11', item_price: '2' });
      expect(() => accept(next)).toThrow('injected write error');
      expect(store.socialOrderStatus(owner, '401')).toBe('unknown');
      database.exec('DROP TRIGGER stage22_fault');
      accept(next);
    } finally { database.close(); }
    accept(notice({ order_id: '402', item: 'item-2', item_id: '12', item_price: '3' }));
    expect(store.socialOrderStatus(owner, '402')).toBe('pending');
    // The initial prologue holds paid entitlements until a safe game state.
    store.close();
    store = new PurchaseStore(file, config, () => now);
    const recovered = store.authenticate(launch());
    const state = recovered.state;
    const saved = store.command(owner, { type: 'skipStory', expectedRevision: state.base.base.game.revision }).state;
    expect(saved.paidBalance).toBe(245_000);
    expect(saved.base.base.game.bank - (saved.paidBalance ?? 0)).toBe(0);
    expect(saved.receipts).toHaveLength(3);
    expect(store.socialOrderStatus(owner, '402')).toBe('granted');
    expect(store.socialOrderStatus(store.ownerFor(store.authenticate(launch({ vk_user_id: '27' })).session), '402')).toBe('unknown');
    expect(() => store.command(owner, { type: 'grantPurchase', expectedRevision: saved.base.base.game.revision })).toThrow('invalid_command');
    const restarted = store.command(owner, { type: 'restart', expectedRevision: saved.base.base.game.revision }).state;
    expect(restarted.paidBalance).toBe(245_000);
    expect(() => new PurchaseStore(file, { ...config, provider: 'ok' }, () => now)).toThrow('another app or realm');
    expect(() => new PurchaseStore(file, { ...config, realm: 'production' }, () => now)).toThrow('another app or realm');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('defers a paid order during an auction and does not count paid money toward entry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage22-auction-'));
  const file = join(dir, 'test.sqlite');
  const store = new PurchaseStore(file, config, () => now);
  try {
    const user = '15';
    const owner = store.ownerFor(store.authenticate(launch()).session);
    const read = () => store.profile(owner).state;
    const issue = (type: string, fields = {}) => store.command(owner, {
      type, ...fields, expectedRevision: read().base.base.game.revision,
    });
    expect(issue('skipStory').kind).toBe('saved');
    store.socialOrder({ orderId: '20', user, offer: offers[0]! });
    expect(issue('navigate', { room: 'auctions' }).kind).toBe('saved');
    expect(issue('enterAuction', { tier: 'ordinary' }).kind).toBe('ignored');
    const db = new DatabaseSync(file);
    try {
      const previous = db.prepare('SELECT snapshot FROM profiles WHERE owner=?').get(owner)?.snapshot;
      const state = decodeStage7Snapshot(String(previous))!;
      const profile = state.base.base;
      if (profile.relationshipOpen || profile.game.phase !== 'hub') throw Error('Expected auction hub');
      const funded: Stage7State = { ...state, base: { ...state.base, base: { ...profile,
        game: { ...profile.game, bank: profile.game.bank + 20_000 } } } };
      db.prepare('UPDATE profiles SET snapshot=? WHERE owner=?').run(encodeStage7Snapshot(funded)!, owner);
    } finally { db.close(); }
    expect(issue('enterAuction', { tier: 'ordinary' }).kind).toBe('saved');
    const before = read();
    store.socialOrder({ orderId: '21', user, offer: offers[1]! });
    expect(store.socialOrderStatus(owner, '21')).toBe('pending');
    expect(read()).toEqual(before);
    expect(issue('leaveAuction').kind).toBe('saved');
    if (read().base.base.game.phase === 'result') expect(issue('nextLot').kind).toBe('saved');
    expect(read().paidBalance).toBe(95_000);
    expect(store.socialOrderStatus(owner, '21')).toBe('granted');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('recovers a pending VK order from a live SQLite backup without issuing it twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage22-backup-'));
  const originalPath = join(dir, 'original.sqlite');
  const backupPath = join(dir, 'backup.sqlite');
  const original = new PurchaseStore(originalPath, config, () => now);
  try {
    const session = original.authenticate(launch()).session;
    const owner = original.ownerFor(session);
    const order = { orderId: '621', user: '15', offer: offers[0]! };
    const ledgerId = original.socialOrder(order);
    expect(original.socialOrderStatus(owner, order.orderId)).toBe('pending');

    const source = new DatabaseSync(originalPath, { readOnly: true });
    try { source.prepare('VACUUM INTO ?').run(backupPath); } finally { source.close(); }
    const copy = new DatabaseSync(backupPath, { readOnly: true });
    try { expect(copy.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok'); } finally { copy.close(); }

    const recovered = new PurchaseStore(backupPath, config, () => now);
    try {
      expect(recovered.socialOrderStatus(owner, order.orderId)).toBe('pending');
      const fresh = recovered.authenticate(launch());
      expect(recovered.ownerFor(fresh.session)).toBe(owner);
      const state = recovered.command(owner, {
        type: 'skipStory', expectedRevision: fresh.state.base.base.game.revision,
      }).state;
      expect(state.paidBalance).toBe(25_000);
      expect(recovered.socialOrder(order)).toBe(ledgerId);
      const saved = recovered.profile(owner).state;
      expect(saved.paidBalance).toBe(25_000);
      expect(saved.receipts).toHaveLength(1);
      expect(original.socialOrderStatus(owner, order.orderId)).toBe('pending');
    } finally { recovered.close(); }
  } finally {
    original.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('disables production checkout even if test configuration is passed to the store', () => {
  const production = new PurchaseStore(':memory:', { ...config, realm: 'production' }, () => now);
  try {
    const account = production.authenticate(launch());
    expect(account.canCheckout).toBe(false);
    const order = { orderId: '700', user: '15', offer: offers[0]! };
    expect(() => production.socialOrder(order)).toThrow('checkout_disabled');
    const owner = production.ownerFor(account.session);
    expect(production.socialOrderStatus(owner, order.orderId)).toBe('unknown');
    expect(production.profile(owner).state.paidBalance ?? 0).toBe(0);
  } finally { production.close(); }
});
