import { expect, it } from 'vitest';
import { initialRound, offerAt } from './open-bidding';
import { draw } from './random';
import { findSize } from './stage5-engine';
import { instantSalePrice } from './instant-sale';
import { advanceGaragePrice, stage6AuctionPricing, stage15Economy, stage19Economy, stage20Economy } from './stage6-auctions';

for (const tier of ['ordinary', 'selected', 'antique'] as const) {
  it(`measures signed returns for repeat ${tier} auctions`, () => {
    let wins = 0, positive = 0, profit = 0, blindPositive = 0;
    const count = 1200;
    for (let i = 1; i <= count; i++) {
      const seed = draw(Math.imul(i, 2654435761)).word;
      const lot = stage20Economy.lot(tier, seed, 2);
      expect(lot.openingBid).toBe(stage20Economy.openingBid(tier, seed, 2));
      expect(lot.boxes.filter(box => box.id !== lot.screenId).every(box => box.contents.length)).toBe(true);
      if (tier !== 'ordinary') {
        expect(lot.openingBid).toBe(tier === 'selected' ? 8000 : 30000);
        expect(stage15Economy.openingBid(tier, seed, 2)).toBe(tier === 'selected' ? 6500 : 14000);
      }
      const estimate = lot.visibleFinds.reduce((sum, item) => sum + (item.hint.estimatedSalePrice?.max ?? 0), 0)
        + lot.boxes.filter(box => box.id !== lot.screenId).length * stage6AuctionPricing.tiers[tier].boxEstimate;
      const bids: string[] = [];
      let price: number;
      for (;;) {
        const offer = offerAt(lot, seed, { ...initialRound, bids }, advanceGaragePrice);
        if (offer.leader === 'player' && !offer.next) {
          price = offer.standing;
          break;
        }
        bids.push(offer.leader === 'player' ? offer.next!.id : 'player');
      }
      const items = [...lot.visibleFinds, ...lot.boxes.flatMap(box => box.contents)].map(item => {
        const instant = instantSalePrice(item.hint.estimatedSalePrice?.max ?? item.salePrice, 2, item.id);
        return { instant, gain: item.salePrice - instant, size: findSize(item) };
      });
      let revenue = items.reduce((sum, item) => sum + item.instant, 0);
      if (revenue > price) blindPositive++;
      if (price > estimate) continue;
      wins++;
      let space = { ordinary: 2, selected: 6, antique: 10 }[tier];
      for (const item of items.sort((a, b) => b.gain / b.size - a.gain / a.size)) {
        if (item.size > space || item.gain <= 0) continue;
        revenue += item.gain;
        space -= item.size;
      }
      if (revenue > price) positive++;
      profit += revenue - price;
    }
    console.info({ tier, count, wins, positive, avgProfit: Math.round(profit / wins), blindPositive });
    expect(wins).toBeGreaterThan(count / 10);
    // With a 20–30% instant payout, a little under 65% is expected in the costlier tiers.
    expect(positive / wins).toBeGreaterThanOrEqual(0.63);
    expect(positive / wins).toBeLessThanOrEqual(0.80);
    expect(positive / wins).toBeGreaterThan(blindPositive / count);
  });
}

for (const [tier, percent] of [['ordinary',3], ['selected',5], ['antique',7]] as const) {
  it(`draws one collectible per winning roll for ${tier}`, () => {
    let rare = 0;
    const values:number[] = [];
    const jewelry = new Map<string,number>();
    for (let i = 1; i <= 100000; i++) {
      const lot = stage20Economy.lot(tier, Math.imul(i, 2654435761) >>> 0, 4);
      const contents = [...lot.visibleFinds, ...lot.boxes.flatMap(box=>box.contents)];
      values.push(contents.reduce((sum,item)=>sum + item.salePrice,0));
      const jewels = contents.filter(item => 'storage' in item && item.storage === 'jewelryBox');
      const count = jewels.length;
      for (const jewel of jewels) jewelry.set(jewel.name,(jewelry.get(jewel.name) ?? 0) + 1);
      if (count > 1) throw Error('Два украшения в одном лоте');
      rare += count;
    }
    values.sort((a,b)=>a-b);
    console.info({ tier, rare, count:values.length, min:values[0], max:values.at(-1),
      median:(values[49999]! + values[50000]!)/2, mean:Math.round(values.reduce((sum,v)=>sum+v,0)/values.length),
      jewelry:Object.fromEntries(jewelry) });
    expect(Math.abs(rare / 1000 - percent)).toBeLessThan(0.3);
  }, 30000);
}

it('varies only the added box across repeat garages and keeps the tutorial intact', () => {
  const names = new Set<string>();
  for (let seed = 0; seed < 100; seed++) {
    const old = stage19Economy.lot('ordinary', seed, 3);
    const lot = stage20Economy.lot('ordinary', seed, 3);
    expect(lot.opponents).toEqual(old.opponents);
    expect(lot.visibleFinds).toEqual(old.visibleFinds);
    const box = lot.boxes.at(-1)!;
    const find = box.contents[0]!;
    expect(box.contents).toHaveLength(1);
    expect(find.salePrice).toBeGreaterThanOrEqual(100);
    expect(find.salePrice).toBeLessThanOrEqual(600);
    expect(old.boxes.at(-1)!.contents[0]!.name).toBe('Упаковка носков');
    expect(stage20Economy.lot('ordinary', seed, 3)).toEqual(lot);
    names.add(find.name);
  }
  expect(names.size).toBe(5);
  expect(stage20Economy.lot('ordinary', 1, 1)).toEqual(stage19Economy.lot('ordinary', 1, 1));
});
