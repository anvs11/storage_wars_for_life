import { expect, it } from 'vitest';
import { initialRound, offerAt } from './open-bidding';
import { draw } from './random';
import { findSize, instantSalePrice } from './stage5-engine';
import { advanceGaragePrice, stage6AuctionPricing, stage15Economy, stage16Economy } from './stage6-auctions';

for (const tier of ['ordinary', 'selected', 'antique'] as const) {
  it(`measures signed returns for repeat ${tier} auctions`, () => {
    let wins = 0, positive = 0, profit = 0, blindPositive = 0;
    const count = 1200;
    for (let i = 1; i <= count; i++) {
      const seed = draw(Math.imul(i, 2654435761)).word;
      const lot = stage16Economy.lot(tier, seed, 2);
      expect(lot.openingBid).toBe(stage16Economy.openingBid(tier, seed, 2));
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
        const instant = instantSalePrice(item.hint.estimatedSalePrice?.max ?? item.salePrice);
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
    expect(positive / wins).toBeGreaterThanOrEqual(0.65);
    expect(positive / wins).toBeLessThanOrEqual(0.80);
    expect(positive / wins).toBeGreaterThan(blindPositive / count);
  });
}
