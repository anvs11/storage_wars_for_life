import { expect, it } from 'vitest';
import type { GarageLot } from './catalog';
import { garageBoxFind, garageFinds } from './garage-finds';
import { stage21Economy } from './garage-variety';
import { instantSalePrice } from './instant-sale';
import { initialRound, offerAt } from './open-bidding';
import { draw, seededRandom } from './random';
import { opponentLimits } from './repeat-auctions';
import type { AuctionTier } from './stage3-contract';
import { findSize } from './stage5-engine';
import { advanceGaragePrice, stage19Economy, stage6AuctionPricing } from './stage6-auctions';

type Lot = GarageLot<string>;
type Profile = 'open' | 'packed' | 'mystery';
const groups = new Map(garageFinds.map(item => [item.name as string, item.group]));
const tiers = ['ordinary', 'selected', 'antique'] as const;
const publicFillerEstimate = { ordinary: 325, selected: 500, antique: 700 };
const capacity = { ordinary: 2, selected: 6, antique: 10 };
const bank = { ordinary: 16000, selected: 60000, antique: 240000 };

function assigned(seed: number): Profile {
  const ticket = draw(seed ^ 0xb95f9727).value;
  return ticket < .40 ? 'open' : ticket < .85 ? 'packed' : 'mystery';
}

// Test-only density experiment. Only the open profile is enabled in the released generator.
function pilot(open: Lot, profile: Profile, tier: AuctionTier, seed: number, number: number): Lot {
  if (profile === 'open') return open;
  const id = 'lot-' + number + '-extra-filler';
  const premiumUsed = groups.get(open.boxes.at(-1)!.contents[0]!.name) !== 'everyday';
  const { item } = garageBoxFind(tier, seed, id, premiumUsed);
  const boxes = [...open.boxes, { id, name: 'Малая картонная коробка', contents: [item] }];
  if (profile === 'packed') return { ...open, boxes };
  const relocatable = open.visibleFinds.filter(find => findSize(find) === 1);
  if (!relocatable.length) return { ...open, boxes };
  const moved = relocatable[draw(seed ^ 0xd4e97d68).word % relocatable.length]!;
  const visibleFinds = open.visibleFinds.filter(find => find.id !== moved.id);
  boxes.push({ id: 'lot-' + number + '-storage-carton', name: 'Упаковка для хранения', contents: [moved] });
  const publicBoxes = boxes.filter(box => box.id !== open.screenId && box.name !== 'Малая картонная коробка');
  const limits = opponentLimits(tier, visibleFinds.map(item => item.hint), publicBoxes.length,
    open.opponents.map(op => op.name), seededRandom(seed ^ 0x41c6ce57), stage6AuctionPricing);
  return { ...open, boxes, visibleFinds, opponents: open.opponents.map((op, i) => ({
    ...op, limit: op.id.startsWith('guest-') ? open.openingBid : Math.floor(limits[i]!.limit * (tier === 'ordinary' ? .8 : 1)),
  })) };
}

function estimate(lot: Lot, tier: AuctionTier, legacy: boolean) {
  const standard = stage6AuctionPricing.tiers[tier].boxEstimate;
  return lot.visibleFinds.reduce((sum, item) => sum + (item.hint.estimatedSalePrice?.max ?? 0), 0)
    + lot.boxes.reduce((sum, box) => sum + (box.id === lot.screenId ? 0
      : !legacy && box.name === 'Малая картонная коробка' ? publicFillerEstimate[tier] : standard), 0);
}

// A player bids whenever outbid. A ceiling below the eventual winning ask means a pass:
// the previous bid was overtaken, and the player cannot owe that amount.
function winningBid(lot: Lot, seed: number) {
  const bids: string[] = [];
  for (;;) {
    const offer = offerAt(lot, seed, { ...initialRound, bids }, advanceGaragePrice);
    if (offer.leader === 'player' && !offer.next) return offer.standing;
    bids.push(offer.leader === 'player' ? offer.next!.id : 'player');
  }
}

function proceeds(lot: Lot, tier: AuctionTier, number: number) {
  const hidden = lot.boxes.flatMap(box => box.contents);
  const items = [...lot.visibleFinds, ...hidden].map(item => {
    const range = item.hint.estimatedSalePrice!;
    const instant = instantSalePrice(range.max, number, item.id);
    return { instant, nominal: item.salePrice, gain: item.salePrice - instant,
      midpointGain: (range.min + range.max) / 2 - instant, size: findSize(item) };
  });
  const instant = items.reduce((sum, i) => sum + i.instant, 0);
  function transport(sort: 'gain' | 'midpointGain') {
    let money = instant, space = capacity[tier];
    for (const item of [...items].sort((a, b) => b[sort] / b.size - a[sort] / a.size)) {
      if (item.size <= space && item[sort] > 0) { space -= item.size; money += item.gain; }
    }
    return money;
  }
  return { instant, oracle: transport('gain'), informed: transport('midpointGain'),
    hidden: hidden.reduce((sum, i) => sum + i.salePrice, 0),
    visible: lot.visibleFinds.reduce((sum, i) => sum + i.salePrice, 0),
    total: items.reduce((sum, i) => sum + i.nominal, 0) };
}

const modes = ['blind', 'cautious', 'informed', 'aggressive', 'oracle', 'retail'] as const;
type Mode = typeof modes[number];
function deal(mode: Mode, cap: number, ask: number, values: ReturnType<typeof proceeds>, funds: number) {
  const limit = mode === 'blind' ? Infinity : cap * (mode === 'cautious' ? .80 : mode === 'aggressive' ? 1.30 : 1);
  if (ask > Math.min(funds, limit)) return null;
  const revenue = mode === 'blind' ? values.instant : mode === 'oracle' ? values.oracle : mode === 'retail' ? values.total : values.informed;
  return revenue - ask;
}

const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
const pct = (n: number) => +(n * 100).toFixed(2);
const q = (sorted: number[], p: number) => sorted[Math.floor((sorted.length - 1) * p)]!;
const sign = (p: number | null) => p === null ? 'pass' : p < 0 ? 'loss' : p === 0 ? 'zero' : 'profit';

for (const tier of tiers) {
  it('audits paired returns, container contents and risk in ' + tier, () => {
    const seen = new Set<string>();
    const sample = new Map<string, { count: number; asks: number[]; profits: number[]; rois: number[] }>();
    const total = { old: 0, next: 0, pilot: 0, hidden: 0, visible: 0, filler: 0, instantFiller: 0, rare: 0 };
    const counts = { open: 0, packed: 0, mystery: 0 };
    const pairs = new Map<string, number>();
    const seeds: Record<string, number> = {};
    function add(key: string, profit: number | null, ask: number) {
      const row = sample.get(key) ?? { count: 0, asks: [], profits: [], rois: [] };
      sample.set(key, row);
      row.count++;
      if (profit !== null) { row.asks.push(ask); row.profits.push(profit); row.rois.push(profit / ask); }
    }

    for (let i = 1; i <= 11200; i++) {
      const short = i <= 1200;
      const seed = draw(Math.imul(short ? i : i - 1200, 2654435761)).word;
      const number = short ? 2 : [4, 7, 20][i % 3]!;
      const old = stage19Economy.lot(tier, seed, number);
      const open = stage21Economy.lot(tier, seed, number);
      const profile = assigned(seed);
      const candidate = pilot(open, profile, tier, seed, number);
      const oldPrice = winningBid(old, seed);
      const pilotPrice = candidate.opponents === open.opponents ? oldPrice : winningBid(candidate, seed);
      const bounds = [old, open, candidate].map(l => estimate(l, tier, false));
      const [oldValue, newValue, pilotValue] = [proceeds(old, tier, number), proceeds(open, tier, number), proceeds(candidate, tier, number)];
      if (short) {
        add('1200/v19', deal('oracle', bounds[0]!, oldPrice, oldValue, Infinity), oldPrice);
        add('1200/v21-matched', deal('oracle', bounds[0]!, oldPrice, newValue, Infinity), oldPrice);
        add('1200/v21-public', deal('oracle', bounds[1]!, oldPrice, newValue, Infinity), oldPrice);
        add('1200/v21-old-limit', deal('oracle', estimate(open, tier, true), oldPrice, newValue, Infinity), oldPrice);
        add('1200/blind', deal('blind', Infinity, oldPrice, newValue, Infinity), oldPrice);
        continue;
      }
      counts[profile]++;
      const filler = open.boxes.at(-1)!.contents[0]!;
      const entry = garageFinds.find(item => item.name === filler.name);
      if (!entry || entry.group === 'antique' && tier !== 'antique' || entry.group === 'selected' && tier === 'ordinary' ||
          filler.salePrice < entry.range[0] || filler.salePrice > entry.range[1] || findSize(filler) !== 1)
        throw Error('Invalid filler at seed ' + seed);
      seen.add(entry.key);
      const items = [...candidate.visibleFinds, ...candidate.boxes.flatMap(b => b.contents)];
      const ids = [...items.map(x => x.id), ...candidate.boxes.map(b => b.id)];
      if (new Set(ids).size !== ids.length || !candidate.visibleFinds.length ||
        candidate.boxes.some(b => b.id !== candidate.screenId && !b.contents.length)) throw Error('Invalid lot ' + seed);
      const rare = items.filter(x => 'storage' in x && x.storage === 'jewelryBox');
      if (rare.length > 1) throw Error('Duplicate jewel');
      total.rare += rare.length;
      total.old += oldValue.total; total.next += newValue.total; total.pilot += pilotValue.total;
      total.visible += newValue.visible; total.hidden += newValue.hidden; total.filler += filler.salePrice;
      total.instantFiller += instantSalePrice(entry.range[1], number, filler.id);
      if (i <= 1220) {
        expect(open.visibleFinds).toEqual(old.visibleFinds);
        expect(open.opponents).toEqual(old.opponents);
        expect(open.boxes.slice(0, -1)).toEqual(old.boxes.slice(0, -1));
        expect(stage21Economy.lot(tier, seed, number)).toEqual(open);
      }
      for (const mode of modes) {
        const before = deal(mode, bounds[0]!, oldPrice, oldValue, bank[tier]);
        const after = deal(mode, bounds[1]!, oldPrice, newValue, bank[tier]);
        const trial = deal(mode, bounds[2]!, pilotPrice, pilotValue, bank[tier]);
        add('v19/' + mode, before, oldPrice);
        add('v21/' + mode, after, oldPrice);
        add('v21-matched/' + mode, deal(mode, bounds[0]!, oldPrice, newValue, bank[tier]), oldPrice);
        add('pilot-' + profile + '/' + mode, trial, pilotPrice);
        add('pilot-all/' + mode, trial, pilotPrice);
        if (mode === 'oracle') {
          const transition = sign(before) + '→' + sign(after);
          pairs.set(transition, (pairs.get(transition) ?? 0) + 1);
          seeds[sign(after)] ??= seed;
        }
      }
    }
    const rows = [...sample].map(([key, row]) => {
      const profits = row.profits.sort((a,b) => a-b), asks = row.asks.sort((a,b) => a-b);
      return { key, count: row.count, wins: profits.length, positive: profits.filter(x => x > 0).length,
        zero: profits.filter(x => x === 0).length, loss: profits.filter(x => x < 0).length,
        rate: pct(profits.filter(x => x > 0).length / profits.length), ask: Math.round(mean(asks)),
        medianAsk: q(asks,.5), mean: Math.round(mean(profits)), median: q(profits,.5), p10: q(profits,.1),
        p90: q(profits,.9), roi: pct(mean(row.rois)) };
    });
    console.info('AUDIT ' + JSON.stringify({ tier, rows, counts, pairs: Object.fromEntries(pairs), seeds, total }));
    for (const prefix of ['1200', 'long']) {
      const [oldKey, newKey, comparableKey] = prefix === '1200'
        ? ['1200/v19', '1200/v21-public', '1200/v21-matched']
        : ['v19/oracle', 'v21/oracle', 'v21-matched/oracle'];
      const old = rows.find(row => row.key === oldKey)!, next = rows.find(row => row.key === newKey)!;
      const comparable = rows.find(row => row.key === comparableKey)!;
      expect(next.wins).toBeGreaterThan(.1 * next.count);
      expect(next.rate).toBeGreaterThanOrEqual(63); expect(next.rate).toBeLessThanOrEqual(80);
      expect(Math.abs(comparable.rate - old.rate)).toBeLessThanOrEqual(5);
      expect(next.loss).toBeGreaterThan(0);
      expect(next.rate).toBeGreaterThan(rows.find(row => row.key === (prefix === '1200' ? '1200/blind' : 'v21/blind'))!.rate);
      expect(Math.abs(comparable.mean - old.mean)).toBeLessThan(old.ask * .05);
    }
    expect(seen.size).toBe(tier === 'ordinary' ? 13 : tier === 'selected' ? 17 : 21);
    expect((total.next - total.old) / 10000).toBeLessThan({ordinary:300,selected:650,antique:1000}[tier]);
    expect(Math.abs(total.next / total.old - 1)).toBeLessThan(.05);
    expect(stage21Economy.lot('ordinary', 1, 1)).toEqual(stage19Economy.lot('ordinary', 1, 1));
  }, 30000);
}
