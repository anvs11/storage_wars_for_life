import { garageBoxFind } from './garage-finds';
import type { AuctionTier } from './stage3-contract';
import { stage19Economy } from './stage6-auctions';

export const smallCartonName = 'Малая картонная коробка';

/** Edition 20 already shipped. Each save replays the edition that created its lot. */
export const stage21Economy = {
  ...stage19Economy,
  lot(tier: AuctionTier, seed: number, lotNumber: number) {
    const lot = stage19Economy.lot(tier, seed, lotNumber);
    if (lot.sceneId === 'tutorial') return lot;
    // The final box was appended in edition 18, after every core box and the screen.
    const extra = lot.boxes.at(-1)!;
    const { item } = garageBoxFind(tier, seed, extra.id, false);
    return { ...lot, boxes: [...lot.boxes.slice(0, -1), { ...extra, name: smallCartonName, contents: [item] }] };
  },
};
