import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { entitlement, isProduct, isSaleProduct, type Product } from '../src/game/purchases';
import { applyCommand, newGame, purchaseDay, restartProfile, type Stage7State } from '../src/game/stage7-engine';
import { decodeStage7Snapshot, encodeStage7Snapshot } from '../src/platform/stage7-save';
import { parseCommand } from './commands';
import { migrate } from './migrations';
import { accountKey, digest, RequestError, verifyPlayer, verifyPurchases, type SigningConfig } from './signatures';
import { verifyVkLaunch, type SocialProvider, type VkOrder } from './vk-payments';

export interface ServerConfig extends SigningConfig {
  realm: 'local' | 'tst' | 'production';
  provider?: SocialProvider;
  allowCheckout: boolean;
  testAccountIds?: readonly string[];
}

const SESSION_SECONDS = 3600;
const INTENT_SECONDS = 600;
const revision = (state: Stage7State) => state.base.base.game.revision;

function canSettle(state: Stage7State): boolean {
  return state.base.base.game.phase === 'hub' && state.base.opening === null && !state.paidVisit?.open &&
    !state.base.base.relationshipOpen;
}

function snapshot(state: Stage7State): string {
  const serialized = encodeStage7Snapshot(state);
  if (!serialized) throw new RequestError(422, 'invalid_profile');
  return serialized;
}

function withRevision(state: Stage7State, expected: number): Stage7State {
  const { base } = state;
  const profile = base.base;
  const updated = profile.relationshipOpen
    ? { ...profile, game: { ...profile.game, revision: expected } }
    : { ...profile, game: { ...profile.game, revision: expected } };
  return { ...state, base: { ...base, base: updated } };
}

interface Settlement {
  state: Stage7State;
  consume: string[];
  pending: number;
  unresolved: number;
}

export class PurchaseStore {
  private readonly db: DatabaseSync;
  private readonly testers: ReadonlySet<string>;

  constructor(path: string, private readonly config: ServerConfig,
    private readonly time = () => Math.floor(Date.now() / 1000)) {
    this.testers = new Set((config.testAccountIds ?? []).map(id => accountKey(id, config, config.provider)));
    this.db = new DatabaseSync(path);
    try {
      migrate(this.db);
      this.transaction(() => {
        const realm = JSON.stringify(config.provider ? [config.provider, config.appId, config.realm] : [config.appId, config.realm]);
        this.db.prepare("INSERT OR IGNORE INTO settings VALUES ('realm', ?)").run(realm);
        const stored = this.db.prepare("SELECT value FROM settings WHERE key='realm'").get()?.value;
        if (stored !== realm) throw Error('Database belongs to another app or realm');
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close(): void { this.db.close(); }
  health(): boolean { return this.db.prepare('SELECT 1 AS ok').get()?.ok === 1; }

  authenticate(signature: unknown) {
    const now = this.time();
    const owner = this.verifiedOwner(signature, now);
    const session = randomBytes(32).toString('hex');
    return this.transaction(() => {
      this.db.prepare(`INSERT OR IGNORE INTO profiles(app_id, owner, snapshot) VALUES (?, ?, ?)`)
        .run(this.config.appId, owner, snapshot(newGame()));
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
      this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(digest(session), this.config.appId, owner, now + SESSION_SECONDS);
      return { session, expiresAt: now + SESSION_SECONDS, canCheckout: this.checkoutAllowed(owner), ...this.profileFor(owner) };
    });
  }

  ownerFor(session: string): string {
    if (!/^[a-f0-9]{64}$/.test(session)) throw new RequestError(401, 'session_required');
    const row = this.db.prepare(`SELECT owner FROM sessions WHERE session_hash=? AND app_id=? AND expires_at>?`)
      .get(digest(session), this.config.appId, this.time());
    if (typeof row?.owner !== 'string') throw new RequestError(401, 'session_required');
    return row.owner;
  }

  revoke(session: string): void {
    this.db.prepare('DELETE FROM sessions WHERE app_id=? AND session_hash=?').run(this.config.appId, digest(session));
  }

  confirmAccount(owner: string, signature: unknown): void {
    if (this.verifiedOwner(signature, this.time()) !== owner) throw new RequestError(403, 'account_changed');
  }

  private verifiedOwner(signature: unknown, now: number): string {
    const { provider } = this.config;
    if (!provider) return verifyPlayer(signature, this.config, now);
    const user = verifyVkLaunch(signature, { ...this.config, provider }, now);
    return accountKey(user, this.config, provider);
  }

  socialOrder(order: VkOrder): number {
    const { appId, provider, realm } = this.config;
    if (provider !== 'vk' || realm === 'production') throw new RequestError(403, 'checkout_disabled');
    const owner = accountKey(order.user, this.config, provider);
    if (!this.checkoutAllowed(owner)) throw new RequestError(403, 'checkout_disabled');
    const { orderId, offer } = order;
    return this.transaction(() => {
      const previous = this.db.prepare('SELECT * FROM social_orders WHERE app_id=? AND external_id=?').get(appId, orderId);
      if (previous) {
        if (previous.owner !== owner || previous.product !== offer.id || previous.item_id !== offer.itemId ||
            previous.amount !== offer.amount || previous.currency !== offer.currency)
          throw new RequestError(409, 'order_collision');
        return Number(previous.id);
      }
      this.db.prepare(`INSERT OR IGNORE INTO profiles(app_id, owner, snapshot) VALUES (?, ?, ?)`)
        .run(appId, owner, snapshot(newGame()));
      const inserted = this.db.prepare(`INSERT INTO social_orders
        (app_id, external_id, owner, product, item_id, amount, currency, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(appId, orderId, owner, offer.id, offer.itemId, offer.amount, offer.currency, this.time());
      this.grantPending(owner, this.read(owner));
      return Number(inserted.lastInsertRowid);
    });
  }

  socialOrderStatus(owner: string, order: string): 'granted' | 'pending' | 'unknown' {
    const row = this.db.prepare('SELECT granted_at FROM social_orders WHERE app_id=? AND external_id=? AND owner=?')
      .get(this.config.appId, order, owner);
    return !row ? 'unknown' : row.granted_at === null ? 'pending' : 'granted';
  }

  profile(owner: string) { return this.transaction(() => this.profileFor(owner)); }

  importGuest(owner: string, input: unknown): Stage7State {
    if (this.config.provider) throw new RequestError(403, 'import_disabled');
    if (typeof input !== 'string' || input.length > 512_000) throw new RequestError(400, 'invalid_guest_profile');
    const guest = decodeStage7Snapshot(input);
    // A snapshot that once held paid funds can contain assets bought with those funds.
    if (!guest || guest.paidBalance || guest.receipts?.length || guest.priorPurchaseDays)
      throw new RequestError(422, 'invalid_guest_profile');
    return this.transaction(() => {
      if (!this.profileFor(owner).mayImport) throw new RequestError(409, 'profile_exists');
      this.write(owner, guest);
      return guest;
    });
  }

  command(owner: string, input: unknown) {
    const command = parseCommand(input);
    return this.transaction(() => {
      const state = this.read(owner);
      if (command.expectedRevision !== revision(state)) return { kind: 'stale' as const, state };
      const next = command.type === 'restart' ? withRevision(restartProfile(state), revision(state) + 1)
        : applyCommand(state, command);
      if (next === state) return { kind: 'ignored' as const, state };
      if (revision(next) <= revision(state)) throw Error('Invalid revision transition');
      this.write(owner, next);
      return { kind: 'saved' as const, state: this.grantPending(owner, next) };
    });
  }

  intent(owner: string, product: unknown, playerSignature: unknown, expectedRevision: unknown): string {
    if (!this.checkoutAllowed(owner)) throw new RequestError(403, 'checkout_disabled');
    if (!isSaleProduct(product)) throw new RequestError(400, 'unknown_product');
    const now = this.time();
    this.confirmAccount(owner, playerSignature);
    return this.transaction(() => {
      const state = this.read(owner);
      if (revision(state) !== expectedRevision || !canSettle(state) ||
          entitlement(state.receipts ?? [], product, purchaseDay(state))) throw new RequestError(409, 'checkout_unavailable');
      const open = this.db.prepare(`
        SELECT 1 FROM purchase_intents i LEFT JOIN purchases p ON i.intent_hash=p.intent_hash
        WHERE i.app_id=? AND i.owner=? AND i.product=?
        AND ((i.expires_at>? AND p.intent_hash IS NULL) OR p.state='pending') LIMIT 1
      `).get(this.config.appId, owner, product, now);
      if (open) throw new RequestError(409, 'checkout_pending');
      const intent = randomBytes(32).toString('hex');
      this.db.prepare('INSERT INTO purchase_intents VALUES (?, ?, ?, ?, ?, ?)')
        .run(digest(intent), this.config.appId, owner, product, now, now + INTENT_SECONDS);
      return intent;
    });
  }

  releaseIntent(owner: string, intent: unknown): void {
    if (typeof intent !== 'string' || !/^[a-f0-9]{64}$/.test(intent)) throw new RequestError(400, 'invalid_intent');
    // Keep ownership proof for a delayed receipt. Only the reservation ends here.
    this.db.prepare(`UPDATE purchase_intents SET expires_at=MIN(expires_at, ?) WHERE app_id=? AND owner=? AND intent_hash=?`)
      .run(this.time(), this.config.appId, owner, digest(intent));
  }

  settle(owner: string, signature: unknown, kind: 'checkout' | 'reconcile', expectedIntent?: unknown): Settlement {
    const verified = verifyPurchases(signature, kind, owner, this.config, this.time());
    if (kind === 'checkout' && verified.purchases[0]?.intent !== expectedIntent)
      throw new RequestError(409, 'purchase_conflict');
    return this.transaction(() => {
      let unresolved = verified.unresolved;
      const candidates = new Map<string, string>();
      for (const purchase of verified.purchases) {
        const tokenHash = digest(purchase.token);
        const intentHash = digest(purchase.intent);
        const prior = this.db.prepare('SELECT owner, product, intent_hash FROM purchases WHERE app_id=? AND token_hash=?')
          .get(this.config.appId, tokenHash);
        const intent = this.db.prepare('SELECT owner, product, created_at FROM purchase_intents WHERE app_id=? AND intent_hash=?')
          .get(this.config.appId, intentHash);
        const bound = this.db.prepare('SELECT token_hash FROM purchases WHERE intent_hash=?').get(intentHash);
        const conflict = prior && (prior.owner !== owner || prior.product !== purchase.id || prior.intent_hash !== intentHash);
        if (conflict || (bound && bound.token_hash !== tokenHash) || intent?.owner !== owner ||
            intent.product !== purchase.id || typeof intent.created_at !== 'number' || purchase.issuedAt < intent.created_at - 30) {
          if (kind === 'checkout') throw new RequestError(409, 'purchase_conflict');
          unresolved++;
          continue;
        }
        if (!prior) this.db.prepare(`INSERT INTO purchases(app_id, token_hash, owner, product, intent_hash, state)
          VALUES (?, ?, ?, ?, ?, 'pending')`).run(this.config.appId, tokenHash, owner, purchase.id, intentHash);
        if (purchase.id !== 'remove_forced_ads') candidates.set(tokenHash, purchase.token);
      }
      const state = this.grantPending(owner, this.read(owner));
      const consume: string[] = [];
      for (const [hash, token] of candidates) {
        const processed = this.db.prepare(`SELECT state FROM purchases WHERE app_id=? AND owner=? AND token_hash=?`)
          .get(this.config.appId, owner, hash);
        if (processed?.state === 'granted') consume.push(token);
      }
      const pending = this.db.prepare(`SELECT COUNT(*) AS count FROM purchases WHERE app_id=? AND owner=? AND state='pending'`)
        .get(this.config.appId, owner)?.count;
      return { state, consume, pending: Number(pending), unresolved };
    });
  }

  acknowledge(owner: string, token: unknown): void {
    if (typeof token !== 'string' || !token || token.length > 4096) throw new RequestError(400, 'invalid_token');
    this.db.prepare(`UPDATE purchases SET consumed_at=COALESCE(consumed_at, ?) WHERE app_id=? AND owner=? AND token_hash=?
      AND state='granted' AND product!='remove_forced_ads'`).run(this.time(), this.config.appId, owner, digest(token));
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  checkoutAllowed(owner: string): boolean {
    if (this.config.provider) return this.config.provider === 'vk' && this.config.realm !== 'production' &&
      this.config.allowCheckout && this.testers.has(owner);
    return this.config.allowCheckout && (this.config.realm === 'local' || this.testers.has(owner));
  }

  private read(owner: string): Stage7State {
    const row = this.db.prepare('SELECT snapshot FROM profiles WHERE app_id=? AND owner=?').get(this.config.appId, owner);
    const state = typeof row?.snapshot === 'string' ? decodeStage7Snapshot(row.snapshot) : null;
    if (!state) throw Error('Stored profile cannot be loaded');
    return state;
  }

  private write(owner: string, state: Stage7State): void {
    this.db.prepare('UPDATE profiles SET snapshot=?, event_count=event_count+1 WHERE app_id=? AND owner=?')
      .run(snapshot(state), this.config.appId, owner);
  }

  private profileFor(owner: string) {
    const state = this.grantPending(owner, this.read(owner));
    if (this.config.provider) {
      const pending = this.db.prepare(`SELECT COUNT(*) AS count FROM social_orders
        WHERE app_id=? AND owner=? AND granted_at IS NULL`).get(this.config.appId, owner);
      return { state, mayImport: false, pendingSocialOrders: Number(pending?.count ?? 0) };
    }
    const row = this.db.prepare(`SELECT event_count, (SELECT COUNT(*) FROM purchase_intents i
        WHERE i.app_id=p.app_id AND i.owner=p.owner) AS intents FROM profiles p WHERE app_id=? AND owner=?`)
      .get(this.config.appId, owner);
    return { state, mayImport: row?.event_count === 0 && row.intents === 0 };
  }

  private grantPending(owner: string, state: Stage7State): Stage7State {
    if (!canSettle(state)) return state;
    const social = this.config.provider;
    const rows = this.db.prepare(social ? `SELECT external_id, product FROM social_orders
      WHERE app_id=? AND owner=? AND granted_at IS NULL ORDER BY id` : `SELECT token_hash, product FROM purchases
      WHERE app_id=? AND owner=? AND state='pending' ORDER BY rowid`).all(this.config.appId, owner);
    const mark = this.db.prepare(social
      ? 'UPDATE social_orders SET granted_at=? WHERE app_id=? AND external_id=?'
      : 'UPDATE purchases SET state=? WHERE app_id=? AND token_hash=?');
    let active = state;
    for (const row of rows) {
      const id = social ? row.external_id : row.token_hash;
      if (!isProduct(row.product) || typeof id !== 'string') throw Error('Invalid purchase record');
      const token = social ? digest(JSON.stringify([social, this.config.realm, this.config.appId, id])) : id;
      const day = purchaseDay(active);
      if (entitlement(active.receipts ?? [], row.product, day)) {
        if (row.product === 'remove_forced_ads' && !social) mark.run('owned', this.config.appId, id);
        continue;
      }
      const next = applyCommand(active, { type: 'grantPurchase', expectedRevision: revision(active),
        receipt: { productID: row.product, purchaseToken: token, day } });
      if (next === active) continue;
      active = next;
      mark.run(social ? this.time() : 'granted', this.config.appId, id);
    }
    if (active !== state) this.write(owner, active);
    return active;
  }
}
