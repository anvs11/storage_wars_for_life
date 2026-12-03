import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { products, type Product } from '../src/game/purchases';
import { RequestError } from './signatures';

export const vkSkus = ['coins_25000', 'coins_70000', 'coins_150000'] as const;
export type VkSku = typeof vkSkus[number];
export type SocialProvider = 'vk' | 'ok';
export interface VkOffer { id: VkSku; item: string; itemId: number; amount: number; currency: 'VOTE' }
export interface VkOrder { orderId: string; user: string; offer: VkOffer }

const numericId = /^[1-9]\d{0,19}$/;
function same(expected: string, actual: string): boolean {
  return expected.length === actual.length && Buffer.byteLength(actual) === expected.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

function strictParams(raw: string) {
  const entries = [...new URLSearchParams(raw)];
  if (new Set(entries.map(([name]) => name)).size !== entries.length)
    throw new RequestError(400, 'duplicate_parameters');
  return new URLSearchParams(entries);
}

export function verifyVkLaunch(raw: unknown, config: { provider: SocialProvider; appId: string; secret: string }, now: number) {
  if (typeof raw !== 'string' || raw.length > 8192) throw new RequestError(403, 'unverified_account');
  const params = strictParams(raw);
  const signature = params.get('sign') ?? '';
  const signed = new URLSearchParams([...params].filter(([key]) => key.startsWith('vk_')));
  signed.sort();
  const expected = createHmac('sha256', config.secret).update(signed.toString()).digest('base64url');
  const user = signed.get('vk_user_id') ?? '';
  const issued = signed.get('vk_ts') ?? '';
  if (!same(expected, signature) || signed.get('vk_app_id') !== config.appId || !numericId.test(user) ||
      !/^\d{10}$/.test(issued) || Number(issued) < now - 3600 || Number(issued) > now + 30 ||
      (signed.get('vk_client') === 'ok' ? 'ok' : 'vk') !== config.provider)
    throw new RequestError(403, 'unverified_account');
  return user;
}

export function vkCatalog(setting: string | undefined): readonly VkOffer[] {
  if (!setting) return [];
  const data: unknown = JSON.parse(setting);
  if (!Array.isArray(data) || data.length !== vkSkus.length) throw Error('Configure three VK products');
  const offers: VkOffer[] = [];
  for (const value of data) {
    const { id, item, itemId, amount, currency } = value ?? {};
    if (!vkSkus.includes(id) || typeof item !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item) ||
        !Number.isSafeInteger(itemId) || itemId < 1 || !Number.isSafeInteger(amount) || amount < 1 ||
        currency !== 'VOTE' || offers.some(offer => offer.id === id || offer.item === item || offer.itemId === itemId))
      throw Error('Invalid VK product catalog');
    offers.push({ id, item, itemId, amount, currency });
  }
  return offers;
}

export function handleVkTestNotice(raw: string, appId: string, secret: string, catalog: readonly VkOffer[],
  allowed: (user: string) => boolean, accept: (order: VkOrder) => number) {
  const params = strictParams(raw);
  const signature = params.get('sig') ?? '';
  params.delete('sig');
  params.sort();
  const signed = [...params].map(([key, value]) => key + '=' + value).join('');
  const expected = createHash('md5').update(signed + secret).digest('hex');
  if (!same(expected, signature)) throw new RequestError(403, 'unverified_purchase');
  const user = params.get('user_id') ?? '';
  const receiver = params.get('receiver_id') ?? user;
  if (params.get('app_id') !== appId || user !== receiver || !numericId.test(user) || !allowed(user))
    throw new RequestError(403, 'unverified_purchase');
  const offer = catalog.find(candidate => candidate.item === params.get('item'));
  if (!offer) throw new RequestError(400, 'unknown_product');
  switch (params.get('notification_type')) {
    case 'get_item_test':
      return { response: { item_id: offer.itemId, title: products[offer.id as Product], price: offer.amount } };
    case 'order_status_change_test': {
      const orderId = params.get('order_id') ?? '';
      const id = Number(orderId);
      const currency = params.get('currency');
      if (!numericId.test(orderId) || !Number.isSafeInteger(id) || params.get('status') !== 'chargeable' ||
          params.get('item_price') !== String(offer.amount) || (currency !== null && currency !== offer.currency) ||
          (params.has('item_id') && params.get('item_id') !== String(offer.itemId)))
        throw new RequestError(422, 'unverified_purchase');
      return { response: { order_id: id, app_order_id: accept({ orderId, user, offer }) } };
    }
    default: throw new RequestError(403, 'checkout_disabled');
  }
}
