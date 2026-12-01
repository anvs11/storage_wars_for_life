import type { GarageLot, LotFind } from './catalog';
import { draw, seededRandom } from './random';
import { generateLot, opponentLimits } from './repeat-auctions';
import type { AuctionTier, Stage3Scene } from './stage3-contract';
import { rubleAuctionPricing, rubleEconomy } from './stage5-economy';
import { smallBoxFind, collectionJewel, galleryFind, everydayFor, jewelryFor, tablewareFor } from './stage6-catalog';

const visibleStream = 0x2144a1d9;
const hiddenStream = 0x9e3779b9;
export const stage6AuctionPricing = {
  ...rubleAuctionPricing,
  tiers: {
    ...rubleAuctionPricing.tiers,
    antique: { ...rubleAuctionPricing.tiers.antique, boxEstimate: 16500, bidFactor: [0.42, 1.36] as const },
  },
};

// The legacy generator verifies Stage 5 snapshots. New saved lots must opt in to this version.
export function generateStage6Lot(tier: AuctionTier, seed: number, lotNumber: number, distinct = false): GarageLot<Stage3Scene> {
  const tutorial = lotNumber === 1 && tier === 'ordinary';
  const base = distinct && !tutorial ? generateLot(tier, seed, lotNumber, rubleAuctionPricing,
    rubleEconomy.openingBid(tier, seed, lotNumber), true) : rubleEconomy.lot(tier, seed, lotNumber);
  if (base.sceneId === 'tutorial') return distinct
    ? { ...base, opponents: base.opponents.map(opponent => ({ ...opponent, limit: base.openingBid })) } : base;

  const visibleRoll = draw(seed ^ visibleStream);
  const showTableware = base.sceneId !== 'workshop' && visibleRoll.value < 0.4;
  const visibleFinds = base.visibleFinds.map((item, index) =>
    showTableware && index === 0 ? tablewareFor(tier, item.id, visibleRoll.word) : item);
  const hiddenRandom = seededRandom(seed ^ hiddenStream);
  const boxes = base.boxes.map((box, index) => ({
    ...box,
    name: !distinct && index === 0 && draw(seed ^ 0x5a1f83bc).value < 0.35 ? 'Вещи за ширмой' : box.name,
    contents: box.contents.map((item) => {
      const slotSeed = Math.floor(hiddenRandom() * 0x100000000);
      return jewelryFor(tier, item.id, slotSeed) ?? everydayFor(item.id, slotSeed ^ 0x743adb91) ?? item;
    }),
  }));
  const opponents = opponentLimits(
    tier, visibleFinds.map(({ hint }) => hint), boxes.length, base.opponents.map(({ name }) => name),
    seededRandom(seed ^ 0x41c6ce57), stage6AuctionPricing,
  );
  return { ...base, visibleFinds, boxes, opponents, ...(distinct ? { layoutSeed: draw(seed ^ 0x63a27e19).word } : {}), ...(distinct && draw(seed ^ 0x5a1f83bc).value < 0.35
    ? { screenId: `lot-${lotNumber}-decor-screen` } : {}) };
}

export const stage6Economy = { ...rubleEconomy, lot: generateStage6Lot };

export const stage12Economy = { ...stage6Economy, openBidding: true, lot: (tier: AuctionTier, seed: number, number: number) =>
  generateStage6Lot(tier, seed, number, true) };

export function advanceGaragePrice(price: number): number {
  return price + (price < 5000 ? 200 : price < 10000 ? 500 : price < 30000 ? 1000 : 2000);
}

export const stage13Economy = {
  ...stage12Economy,
  advancePrice: advanceGaragePrice,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage12Economy.lot(tier, seed, number);
    const opponents = tier === 'ordinary' && number > 1
      ? lot.opponents.map(buyer => ({ ...buyer, limit: Math.floor(buyer.limit * 0.8) }))
      : lot.opponents;
    return { ...lot, opponents, bidIncrement: advanceGaragePrice(lot.openingBid) - lot.openingBid };
  },
};

export const firstAuctionEconomy = {
  ...stage6Economy,
  lot: (...args: Parameters<typeof generateStage6Lot>) => {
    const lot = generateStage6Lot(...args);
    return lot.sceneId === 'tutorial'
      ? { ...lot, opponents: lot.opponents.map(opponent => ({ ...opponent, limit: lot.openingBid })) }
      : lot;
  },
};

export const stage14Economy = {
  ...stage13Economy,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage13Economy.lot(tier, seed, number);
    const roll = draw(seed ^ 0x74b43a29);
    if (lot.sceneId === 'tutorial') return lot;
    const hidden = seededRandom(seed ^ 0x331da06e);
    const boxes = lot.boxes.map(box => ({ ...box, contents: box.contents.map(item => {
      const ticket = hidden();
      if (ticket >= 0.22 || 'storage' in item) return item;
      return galleryFind(tier, item.id, Math.floor(hidden() * 0x100000000));
    }) }));
    if (roll.value >= 0.42) return { ...lot, boxes };
    const slot = draw(roll.seed);
    const index = Math.floor(slot.value * lot.visibleFinds.length);
    const visibleFinds = lot.visibleFinds.map((item, i) => i === index ? galleryFind(tier, item.id, slot.seed) : item);
    const opponents = opponentLimits(tier, visibleFinds.map(item => item.hint), lot.boxes.length,
      lot.opponents.map(o => o.name), seededRandom(seed ^ 0x41c6ce57), stage6AuctionPricing);
    return { ...lot, visibleFinds, boxes, opponents: tier === 'ordinary'
      ? opponents.map(o => ({ ...o, limit: Math.floor(o.limit * 0.8) })) : opponents };
  },
};

export const stage15Economy = {
  ...stage14Economy,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage14Economy.lot(tier, seed, number);
    if (!lot.screenId) return lot;
    const behind = draw(seed ^ 0x2e7d41af);
    const contents = behind.value < 0.55
      ? [galleryFind(tier, `${lot.screenId}-item`, behind.seed)]
      : [];
    return { ...lot, boxes: [...lot.boxes, { id: lot.screenId, name: 'Складная ширма', contents }] };
  },
};

function openingBid16(tier: AuctionTier, seed: number, number: number) {
  if (tier === 'selected') return 8000;
  if (tier === 'antique') return 30000;
  return stage15Economy.openingBid(tier, seed, number);
}

export const stage16Economy = {
  ...stage15Economy,
  openingBid: openingBid16,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage15Economy.lot(tier, seed, number);
    if (tier === 'ordinary') return lot;
    const openingBid = openingBid16(tier, seed, number);
    return { ...lot, openingBid, bidIncrement: advanceGaragePrice(openingBid) - openingBid };
  },
};

export const collectiblePercent = { ordinary: 3, selected: 5, antique: 7 } as const;

const bidders = ['Ирина', 'Лев', 'Марина', 'Олег', 'Семён', 'Виктор', 'Виктория', 'Артём', 'Алла', 'Никита', 'Софья', 'Денис'];
export function biddersFor(seed: number) {
  const random = seededRandom(seed ^ 0x7698ac12);
  const available = [...bidders];
  return Array.from({ length: 3 }, () => available.splice(Math.floor(random() * available.length), 1)[0]!);
}

function fillerFind(boxId: string, value: number): LotFind {
  return {
    id: boxId + '-item-1', name: 'Упаковка носков', condition: 'worn', salePrice: value,
    hint: { text: 'На обёртке следы сырости, внутри несколько целых пар.', estimatedSalePrice: { min: 50, max: 600 } },
  };
}

export const stage18Economy = {
  ...stage16Economy,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage17Economy.lot(tier, seed, number);
    const random = seededRandom(seed ^ 0x3a71985);
    const opponents = biddersFor(seed).map((name, index) => {
      const existing = lot.opponents[index];
      return { name, id: existing?.id ?? `guest-${index}`, limit: existing?.limit ?? lot.openingBid };
    });
    if (lot.sceneId === 'tutorial') return { ...lot, opponents };
    const id = `lot-${number}-box-${lot.boxes.length + 1}`;
    const value = 50 + Math.floor(random() * 551);
    const contents = random() < .55 ? [] : [fillerFind(id, value)];
    return { ...lot, opponents, boxes: [...lot.boxes, { id, name: 'Картонная коробка', contents }] };
  },
};

export const stage19Economy = {
  ...stage18Economy,
  auctionStatus: { ordinary: 0, selected: 15, antique: 30 },
  lot(tier: AuctionTier, seed: number, number: number): GarageLot<Stage3Scene> {
    const lot = stage18Economy.lot(tier, seed, number);
    const boxes = lot.boxes.map(box => {
      if (box.id === lot.screenId || box.contents.length) return box;
      const value = 50 + Math.floor(draw(seed ^ 0x3a71985).value * 551);
      return { ...box, contents: [fillerFind(box.id, value)] };
    });
    return { ...lot, boxes };
  },
};

export const stage20Economy = {
  ...stage19Economy,
  lot(tier: AuctionTier, seed: number, number: number): GarageLot<Stage3Scene> {
    const lot = stage18Economy.lot(tier, seed, number);
    if (lot.sceneId === 'tutorial') return lot;
    // Edition 18 appended one extra cardboard box after the original boxes and screen.
    const boxes = lot.boxes.map((box, index) => {
      if (box.id === lot.screenId || (index < lot.boxes.length - 1 && box.contents.length)) return box;
      const item = smallBoxFind(box.id + '-item-1', seed ^ Math.imul(index + 1, 0x85ebca6b));
      return { ...box, contents: [item] };
    });
    return { ...lot, boxes };
  },
};

export const stage17Economy = {
  ...stage16Economy,
  lot(tier: AuctionTier, seed: number, number: number) {
    const lot = stage16Economy.lot(tier, seed, number);
    if (lot.sceneId === 'tutorial') return lot;
    const roll = draw(seed ^ 0xaa427f08);
    const slots = lot.boxes.flatMap(box => box.contents);
    const selected = roll.value * 100 < collectiblePercent[tier]
      ? slots[draw(roll.seed).word % slots.length]?.id : undefined;
    const boxes = lot.boxes.map(box => ({ ...box, contents: box.contents.map((item, index) => {
      if (item.id === selected) return collectionJewel(item.id, roll.word);
      if ('storage' in item && item.storage === 'jewelryBox') return galleryFind(tier, item.id, roll.word + index);
      return item;
    }) }));
    return { ...lot, boxes };
  },
};
