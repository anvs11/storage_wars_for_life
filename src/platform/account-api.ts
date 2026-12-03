import type { ProfileFrame } from '../game/profile-frame';
import type { Product } from '../game/purchases';
import type { Stage7Command } from '../game/stage7-engine';
import type { SignedPayments } from './purchases';

export interface ProfileReply { frame: ProfileFrame; mayImport: boolean; pendingSocialOrders?: number }
export interface Account extends ProfileReply {
  session: string;
  expiresAt: number;
  canCheckout: boolean;
}

interface Settlement {
  frame: ProfileFrame;
  consume: string[];
  pending: number;
  unresolved: number;
}

export class AccountError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export function accountApi(setting: string | undefined, provider: 'yandex' | 'vk' | 'ok' = 'yandex') {
  if (!setting) return;
  let url: URL;
  try { url = new URL(setting); } catch { return; }
  const loopback = import.meta.env.DEV && ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) return;
  const base = url.href.replace(/\/$/, '');

  async function request<T>(path: string, session?: string, data?: object): Promise<T> {
    const headers = new Headers();
    if (session) headers.set('Authorization', 'Bearer ' + session);
    if (data) headers.set('Content-Type', 'application/json');
    let response: Response;
    try {
      response = await fetch(base + path, {
        method: data ? 'POST' : 'GET', headers, cache: 'no-store', credentials: 'omit',
        redirect: 'error', signal: AbortSignal.timeout(6000),
        ...(data ? { body: JSON.stringify(data) } : {}),
      });
    } catch { throw new AccountError(0, 'temporarily_unavailable'); }
    if (!response.ok) {
      const error = await response.json().catch(() => undefined);
      throw new AccountError(response.status, typeof error?.error === 'string' ? error.error : 'request_failed');
    }
    if (response.status === 204) return undefined as T;
    return response.json();
  }

  return {
    authenticate: (signature: string) => request<Account>('/auth/' + provider, undefined, { signature }),
    catalog: (session: string) => request<{ id: Product; item: string; amount: number; currency: string }[]>('/social/catalog', session),
    order: (session: string, order: string) => request<ProfileReply & { status: 'granted' | 'pending' | 'unknown' }>(
      '/social/orders/' + encodeURIComponent(order), session),
    profile: (session: string) => request<ProfileReply>('/profile', session),
    signOut: (session: string) => request<void>('/auth/sign-out', session, {}),
    confirmAccount: (session: string, signature: string) => request<void>('/auth/check', session, { signature }),
    command: (session: string, command: Stage7Command | { type: 'restart'; expectedRevision: number }) =>
      request<{ kind: 'ignored' | 'stale' | 'saved'; frame: ProfileFrame }>('/profile/commands', session, { command }),
    importGuest: (session: string, snapshot: string) => request<{ frame: ProfileFrame }>('/profile/import', session, { snapshot }),
    intent: (session: string, product: Product, signature: string, expectedRevision: number) =>
      request<{ intent: string }>('/purchase-intents', session, { product, signature, expectedRevision }),
    releaseIntent: (session: string, intent: string) => request<void>('/purchase-intents/release', session, { intent }),
    settle: (session: string, signature: string, intent?: string) => request<Settlement>(
      intent ? '/purchases/settle' : '/purchases/reconcile', session, intent ? { signature, intent } : { signature }),
    acknowledge: (session: string, token: string) => request<void>('/purchases/acknowledge', session, { token }),
  };
}

export async function finishConsumption(
  payments: Pick<SignedPayments, 'consumePurchase'>, tokens: readonly string[], acknowledge: (token: string) => Promise<void>,
): Promise<boolean> {
  let complete = true;
  for (const token of tokens) {
    try {
      await payments.consumePurchase(token);
      await acknowledge(token);
    } catch { complete = false; }
  }
  return complete;
}
