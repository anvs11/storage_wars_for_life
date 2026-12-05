import { BACKUP_KEY, SAVE_KEY, type SaveStorage } from './save';
import { decodeStage7Snapshot } from './stage7-save';

export interface VkStorage {
  readonly owner: string;
  read(keys: string[]): Promise<ReadonlyMap<string, string>>;
  write(key: string, value: string): Promise<void>;
}

export const savePreferences = ['storage-wars-language-v1', 'storage-wars.mute-sounds', 'storage-wars.hide-tips'] as const;
type Payload = { snapshot: string; preferences: (string | null)[] };
type Slot = { bank: 0 | 1; count: number; hash: string };
type Head = { current: Slot; previous?: Slot };
export type VkSaveStatus = 'ready' | 'saving' | 'saved' | 'offline' | 'conflict' | 'recovered' | 'limit';
export const vkSaveHead = 'swfl_save_v1';
const baselineKey = 'storage-wars.vk-cloud-v1';
const partSize = 2048;
const maxParts = 16;
const decodedLimit = 4 * 1024 * 1024;
const utf8 = new TextEncoder();
const partKey = (bank: number, part: number) => `${vkSaveHead}_${bank}_${part}`;

function preferencesValid(values: unknown): values is (string | null)[] {
  return Array.isArray(values) && values.length === savePreferences.length &&
    values.every((value, index) => value === null ||
      (index === 0 ? ['ru', 'en', 'auto'].includes(value) : ['0', '1'].includes(value)));
}

function localPayload(storage: SaveStorage): Payload | null {
  const snapshot = [storage.getItem(SAVE_KEY), storage.getItem(BACKUP_KEY)].find(value => decodeStage7Snapshot(value));
  if (!snapshot) return null;
  const preferences = savePreferences.map(key => storage.getItem(key) || null);
  return { snapshot, preferences: preferencesValid(preferences) ? preferences : savePreferences.map(() => null) };
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', utf8.encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function parseHead(raw: string): Head {
  const head = JSON.parse(raw) as Head;
  const valid = (slot: Slot | undefined): slot is Slot => Boolean(slot &&
    (slot.bank === 0 || slot.bank === 1) && Number.isInteger(slot.count) &&
    slot.count > 0 && slot.count <= maxParts && typeof slot.hash === 'string' && /^[0-9a-f]{64}$/.test(slot.hash));
  if (!valid(head?.current) || (head.previous !== undefined &&
      (!valid(head.previous) || head.previous.bank === head.current.bank))) throw Error('Invalid VK save index');
  return head;
}

async function compress(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unpack(value: string) {
  const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > decodedLimit) throw Error('VK save exceeds decoded limit');
      text += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel(); }
}

export async function openVkSave(remote: VkStorage, local: SaveStorage, report: (status: VkSaveStatus) => void) {
  let head: Head | undefined;
  let raw: string;
  let synced = '';
  let startup = false;
  const readHead = async () => (await remote.read([vkSaveHead])).get(vkSaveHead) ?? '';
  const serialize = (payload: Payload) => JSON.stringify({ ...payload, owner: remote.owner });
  const readSlot = async (slot: Slot) => {
    const keys = Array.from({ length: slot.count }, (_, index) => partKey(slot.bank, index));
    const values = await remote.read(keys);
    const parts = keys.map(key => values.get(key));
    if (parts.some(part => !part || part.length > partSize)) throw Error('Incomplete VK save');
    const text = await unpack(parts.join(''));
    if (await digest(text) !== slot.hash) throw Error('Damaged VK save');
    const payload = JSON.parse(text);
    if (payload?.owner !== remote.owner || typeof payload.snapshot !== 'string' ||
        !decodeStage7Snapshot(payload.snapshot) || !preferencesValid(payload.preferences)) throw Error('Invalid VK save');
    return payload as Payload;
  };
  const restore = (payload: Payload) => {
    const previous = localPayload(local);
    const rawLocal = local.getItem(SAVE_KEY);
    if (rawLocal && !decodeStage7Snapshot(rawLocal) && !local.getItem(SAVE_KEY + '.before-vk-restore'))
      local.setItem(SAVE_KEY + '.before-vk-restore', rawLocal);
    if (previous && previous.snapshot !== payload.snapshot) local.setItem(BACKUP_KEY, previous.snapshot);
    savePreferences.forEach((key, index) => local.setItem(key, payload.preferences[index] ?? ''));
    local.setItem(SAVE_KEY, payload.snapshot);
  };

  try {
    const cached = localPayload(local);
    const baseline = local.getItem(baselineKey);
    const cachedHash = cached ? await digest(serialize(cached)) : '';
    raw = await readHead();
    if (raw) {
      head = parseHead(raw);
      let payload: Payload;
      try { payload = await readSlot(head.current); }
      catch {
        if (!head.previous) throw Error('No VK backup');
        payload = await readSlot(head.previous);
        if (cached && cachedHash === head.current.hash) { report('offline'); return; }
        if (raw !== await readHead() || (cached && cachedHash !== baseline && cachedHash !== head.previous.hash)) {
          report('conflict');
          return;
        }
        restore(payload);
        local.setItem(baselineKey, head.previous.hash);
        report('recovered');
        return;
      }
      if (raw !== await readHead()) { report('conflict'); return; }
      synced = head.current.hash;
      if (!cached || cachedHash === baseline && synced !== baseline) restore(payload);
      else if (cachedHash !== synced && baseline !== synced) { report('conflict'); return; }
      local.setItem(baselineKey, synced);
      startup = Boolean(cached && cachedHash !== synced && baseline === synced);
    } else {
      if (baseline) { report('conflict'); return; }
      startup = Boolean(cached);
    }
  } catch {
    report('offline');
    return;
  }

  let pending = false;
  let writing = false;
  let blocked = false;
  let due = 0;
  let firstPending = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let task: Promise<void> | undefined;
  let settle: (() => void) | undefined;
  let limited = false;
  function schedule() {
    clearTimeout(timer);
    if (writing) return;
    if (pending && !blocked) {
      if (due <= Date.now()) void flush();
      else timer = setTimeout(() => { void flush(); }, due - Date.now());
    }
    else {
      task = undefined;
      settle?.();
      settle = undefined;
    }
  }
  async function flush() {
    if (writing || blocked) return;
    writing = true;
    try {
      while (pending && due <= Date.now()) {
        pending = false;
        const payload = localPayload(local);
        if (!payload) continue;
        limited = false;
        const text = serialize(payload);
        const hash = await digest(text);
        if (hash === synced) continue;
        const bytes = await compress(text);
        if (utf8.encode(text).length > decodedLimit || Math.ceil(bytes.length / 3) * 4 > partSize * maxParts) {
          limited = true;
          continue;
        }
        const encoded = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
        const parts = encoded.match(new RegExp(`.{1,${partSize}}`, 'g'))!;
        const bank = head?.current.bank === 0 ? 1 : 0;
        const current: Slot = { bank, count: parts.length, hash };
        if (raw !== await readHead()) { blocked = true; report('conflict'); return; }
        for (const [index, part] of parts.entries()) await remote.write(partKey(bank, index), part);
        await readSlot(current);
        if (raw !== await readHead()) { blocked = true; report('conflict'); return; }
        const next: Head = { current, ...(head ? { previous: head.current } : {}) };
        const nextRaw = JSON.stringify(next);
        await remote.write(vkSaveHead, nextRaw);
        if (nextRaw !== await readHead()) { blocked = true; report('conflict'); return; }
        await readSlot(current);
        raw = nextRaw;
        head = next;
        synced = hash;
        local.setItem(baselineKey, hash);
      }
      if (!pending) report(limited ? 'limit' : synced ? 'saved' : 'ready');
    } catch {
      blocked = true;
      report('offline');
    } finally {
      writing = false;
      schedule();
    }
  }

  function queue(immediate = false) {
    if (blocked) return Promise.resolve();
    const now = Date.now();
    if (!pending) firstPending = now;
    due = immediate || (pending && due <= now) ? now : Math.min(now + 1250, firstPending + 4000);
    pending = true;
    if (!task) {
      task = new Promise(resolve => { settle = resolve; });
      report('saving');
    }
    const result = task;
    schedule();
    return result;
  }
  report(synced ? 'saved' : 'ready');
  if (startup) void queue();
  return { queue };
}
