import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isProduct, type Product } from '../src/game/purchases';

type Fields = Record<string, unknown>;
export const record = (value: unknown): value is Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export interface SigningConfig {
  secret: string;
  appId: string;
  playerIdPath: readonly string[];
  playerAuthorizedPath: readonly string[];
  purchaseOwnerPath: readonly string[];
  paidStatus: string;
}

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalBase64(value: string): Buffer {
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.toString('base64') !== value) throw new RequestError(400, 'invalid_signature');
  return bytes;
}

function envelope(signature: unknown, secret: string, now: number): Fields & { issuedAt: number } {
  if (typeof signature !== 'string' || signature.length > 512_000) throw new RequestError(400, 'invalid_signature');
  const [signature64, document64, extra] = signature.split('.', 3);
  if (!signature64 || !document64 || extra !== undefined) throw new RequestError(400, 'invalid_signature');
  const signed = canonicalBase64(signature64);
  const document = canonicalBase64(document64);
  const expected = createHmac('sha256', secret).update(document).digest();
  if (signed.length !== expected.length || !timingSafeEqual(signed, expected)) throw new RequestError(403, 'invalid_signature');
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(document)); }
  catch { throw new RequestError(400, 'invalid_payload'); }
  if (!record(payload) || payload.algorithm !== 'HMAC-SHA256' || typeof payload.issuedAt !== 'number' ||
      !Number.isSafeInteger(payload.issuedAt) || payload.issuedAt <= 0 || payload.issuedAt > now + 30 ||
      !Object.hasOwn(payload, 'data')) throw new RequestError(400, 'invalid_payload');
  return { ...payload, issuedAt: payload.issuedAt };
}

function claim(value: unknown, path: readonly string[]): unknown {
  for (const key of path) {
    if (!record(value) || !Object.hasOwn(value, key)) return;
    value = value[key];
  }
  return value;
}

export function accountKey(id: unknown, config: SigningConfig, provider = 'yandex'): string {
  if (typeof id !== 'string' || id.length < 1 || id.length > 256 || !/^[\x21-\x7e]+$/.test(id))
    throw new RequestError(403, 'unverified_account');
  return createHmac('sha256', config.secret).update(JSON.stringify([provider + '-account', config.appId, id])).digest('hex');
}

export function verifyPlayer(signature: unknown, config: SigningConfig, now: number): string {
  const signed = envelope(signature, config.secret, now);
  if (now - signed.issuedAt > 300 || claim(signed, config.playerAuthorizedPath) !== true)
    throw new RequestError(403, 'unverified_account');
  return accountKey(claim(signed, config.playerIdPath), config);
}

export interface VerifiedPurchase {
  id: Product;
  token: string;
  intent: string;
  issuedAt: number;
}

export interface VerifiedPurchases { purchases: VerifiedPurchase[]; unresolved: number }

export function verifyPurchases(signature: unknown, kind: 'checkout' | 'reconcile', owner: string,
  config: SigningConfig, now: number): VerifiedPurchases {
  const signed = envelope(signature, config.secret, now);
  if (kind === 'reconcile' ? !Array.isArray(signed.data) : !record(signed.data))
    throw new RequestError(400, 'invalid_purchase_payload');
  const entries: unknown[] = Array.isArray(signed.data) ? signed.data : [signed.data];
  if (entries.length > 2000) throw new RequestError(400, 'invalid_purchase_payload');
  const purchases: VerifiedPurchase[] = [];
  let unresolved = 0;
  for (const entry of entries) {
    try {
      if (!record(entry) || !record(entry.product) || !isProduct(entry.product.id) ||
          !record(entry.product.price) || entry.product.price.code !== 'TST' ||
          typeof entry.token !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(entry.token) ||
          typeof entry.developerPayload !== 'string' || !/^[a-f0-9]{64}$/.test(entry.developerPayload) ||
          entry.status === 'waiting' || entry.status !== config.paidStatus ||
          (entry.errorCode !== undefined && entry.errorCode !== '') ||
          accountKey(claim({ ...signed, data: entry }, config.purchaseOwnerPath), config) !== owner) {
        throw new RequestError(422, 'unverified_purchase');
      }
      purchases.push({ id: entry.product.id, token: entry.token, intent: entry.developerPayload, issuedAt: signed.issuedAt });
    } catch (error) {
      if (kind === 'checkout' || !(error instanceof RequestError)) throw error;
      unresolved++;
    }
  }
  return { purchases, unresolved };
}
