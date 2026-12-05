import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { profileFrame } from '../src/game/profile-frame';
import type { Stage7State } from '../src/game/stage7-engine';
import { PurchaseStore, type ServerConfig } from './store';
import { RequestError, record } from './signatures';
import { handleVkTestNotice, vkCatalog } from './vk-payments';

const env = process.env;
const realm = env.MONETIZATION_REALM;
const provider = env.MONETIZATION_PROVIDER ?? 'yandex';
if (provider !== 'yandex' && provider !== 'vk' && provider !== 'ok') throw Error('Invalid monetization provider');
if (realm !== 'local' && realm !== 'tst' && !(realm === 'production' && provider !== 'yandex'))
  throw Error('Invalid monetization realm for this provider');

function required(key: string): string {
  const value = env[key];
  if (!value) throw Error(`Missing configuration: ${key}`);
  return value;
}

function path(key: string, localDefault: string): string[] {
  const configured = realm === 'local' ? env[key] ?? localDefault : required(key);
  if (!/^[a-zA-Z_][\w]*(\.[a-zA-Z_][\w]*){0,5}$/.test(configured)) throw Error(`Invalid claim path: ${key}`);
  return configured.split('.');
}

const social = provider !== 'yandex';
const prefix = provider.toUpperCase();
const testIds = (env[social ? 'VK_TST_PLAYER_IDS' : 'YANDEX_TST_PLAYER_IDS'] ?? '').split(',').map(id => id.trim()).filter(Boolean);
const catalog = provider === 'vk' && realm !== 'production' ? vkCatalog(env.VK_TST_CATALOG) : [];
const config: ServerConfig = {
  realm,
  ...(provider === 'yandex' ? {} : { provider }),
  appId: required(prefix + '_APP_ID'),
  secret: required(prefix + '_SIGNING_SECRET'),
  allowCheckout: social ? provider === 'vk' && realm !== 'production' && env.VK_TST_CHECKOUT === '1'
    : env.YANDEX_TST_CHECKOUT === '1',
  testAccountIds: testIds,
  playerIdPath: social ? [] : path('YANDEX_PLAYER_ID_CLAIM', 'data.id'),
  playerAuthorizedPath: social ? [] : path('YANDEX_PLAYER_AUTHORIZED_CLAIM', 'data.authorized'),
  purchaseOwnerPath: social ? [] : path('YANDEX_PURCHASE_OWNER_CLAIM', 'data.owner'),
  paidStatus: social || realm === 'local' ? env.YANDEX_PAID_STATUS ?? 'paid' : required('YANDEX_PAID_STATUS'),
};
if (social && config.allowCheckout && (!catalog.length || !testIds.length))
  throw Error('Set the VK test catalog and tester IDs before enabling checkout');
if (realm === 'tst' && config.allowCheckout && !config.testAccountIds?.length)
  throw Error('Configure the approved list of signed test player IDs');
if (!/^\d+$/.test(config.appId) || !/^[a-zA-Z_][\w-]{0,40}$/.test(config.paidStatus) ||
    ['waiting', 'pending', 'failed', 'canceled', 'cancelled'].includes(config.paidStatus.toLowerCase()))
  throw Error('Invalid app ID or confirmed payment status');
const origins = new Set(required('MONETIZATION_ALLOWED_ORIGINS').split(',').map(value => value.trim()));
for (const origin of origins) {
  const url = new URL(origin);
  if (origin !== url.origin || (url.protocol !== 'https:' &&
      !(realm === 'local' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))))
    throw Error('Invalid allowed origin');
}
const port = Number(env.MONETIZATION_PORT ?? '8787');
const host = env.MONETIZATION_HOST ?? '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535 || !isIP(host) ||
    (realm === 'local' && host !== '127.0.0.1' && host !== '::1')) throw Error('Invalid server address');
const store = new PurchaseStore(required('MONETIZATION_DB_PATH'), config);

function publicProfile<T extends { state: Stage7State }>({ state, ...data }: T) {
  return { ...data, frame: profileFrame(state) };
}

function send(response: ServerResponse, status: number, data?: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(data === undefined ? undefined : JSON.stringify(data));
}

async function readBody(request: IncomingMessage, type: string, limit: number) {
  if (request.headers['content-type']?.split(';')[0] !== type) throw new RequestError(415, 'unsupported_content_type');
  if (Number(request.headers['content-length']) > limit) throw new RequestError(413, 'request_too_large');
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk) || (length += chunk.length) > limit) throw new RequestError(413, 'request_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function body(request: IncomingMessage) {
  const raw = await readBody(request, 'application/json', 640_000);
  try {
    const data: unknown = JSON.parse(raw);
    if (!record(data)) throw Error('Expected object');
    return data;
  } catch { throw new RequestError(400, 'invalid_json'); }
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const method = request.method;
  const url = request.url;
  if (method === 'GET' && url === '/health') {
    const ok = store.health();
    return send(response, ok ? 200 : 503, { ok });
  }
  if (method === 'POST' && url === '/callbacks/vk' && provider === 'vk' && config.allowCheckout) {
    try {
      const input = await readBody(request, 'application/x-www-form-urlencoded', 24_000);
      return send(response, 200, handleVkTestNotice(input, config.appId, config.secret, catalog,
        user => testIds.includes(user), order => store.socialOrder(order)));
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      return send(response, 200, { error: { error_code: error.status === 403 ? 10 : error.code === 'unknown_product' ? 20 : 100,
        error_msg: error.code, critical: true } });
    }
  }
  const origin = request.headers.origin;
  if (typeof origin !== 'string' || !origins.has(origin)) throw new RequestError(403, 'origin_forbidden');
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  if (method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    return send(response, 204);
  }
  if (method === 'POST' && url === '/auth/' + provider)
    return send(response, 200, publicProfile(store.authenticate((await body(request)).signature)));
  const session = request.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!session) throw new RequestError(401, 'session_required');
  const owner = store.ownerFor(session);
  if (method === 'GET' && url === '/profile') return send(response, 200, publicProfile(store.profile(owner)));
  if (method === 'GET' && url === '/social/catalog' && social)
    return send(response, 200, store.checkoutAllowed(owner) ? catalog : []);
  const orderId = url?.match(/^\/social\/orders\/([1-9]\d{0,19})$/)?.[1];
  if (method === 'GET' && orderId && social) {
    const profile = store.profile(owner);
    return send(response, 200, publicProfile({ ...profile, status: store.socialOrderStatus(owner, orderId) }));
  }
  if (method !== 'POST') throw new RequestError(404, 'not_found');
  const data = await body(request);
  // Recheck the session after reading the request body, which can suspend across a revoke.
  if (store.ownerFor(session) !== owner) throw new RequestError(401, 'session_required');
  if (social && (url?.startsWith('/purchases/') || url?.startsWith('/purchase-intents')))
    throw new RequestError(404, 'not_found');
  switch (url) {
    case '/auth/sign-out':
      store.revoke(session);
      return send(response, 204);
    case '/auth/check':
      store.confirmAccount(owner, data.signature);
      return send(response, 204);
    case '/profile/commands': return send(response, 200, publicProfile(store.command(owner, data.command)));
    case '/profile/import': return send(response, 200, { frame: profileFrame(store.importGuest(owner, data.snapshot)) });
    case '/purchase-intents':
      return send(response, 200, { intent: store.intent(owner, data.product, data.signature, data.expectedRevision) });
    case '/purchase-intents/release':
      store.releaseIntent(owner, data.intent);
      return send(response, 204);
    case '/purchases/settle': return send(response, 200, publicProfile(store.settle(owner, data.signature, 'checkout', data.intent)));
    case '/purchases/reconcile': return send(response, 200, publicProfile(store.settle(owner, data.signature, 'reconcile')));
    case '/purchases/acknowledge':
      store.acknowledge(owner, data.token);
      return send(response, 204);
    default: throw new RequestError(404, 'not_found');
  }
}

const server = createServer({ requestTimeout: 15_000 }, (request, response) => {
  void handle(request, response).catch((error: unknown) => {
    if (error instanceof RequestError) send(response, error.status, { error: error.code });
    else {
      console.error('Monetization API operation failed');
      send(response, 503, { error: 'temporarily_unavailable' });
    }
  });
});
server.headersTimeout = 10_000;
server.listen(port, host, () => { console.info(`Monetization API listening on ${host}:${port} (${provider}/${realm})`); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { server.close(() => store.close()); });
}
