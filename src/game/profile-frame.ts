import { firstTip, type Tip } from './first-steps';
import { weekOf } from './life';
import { entitlement } from './purchases';
import { getView, purchaseDay, type Stage7State, type Stage7View } from './stage7-engine';

export interface ProfileFrame {
  view: Stage7View;
  phase: Stage7State['base']['base']['game']['phase'];
  opening: boolean;
  auctionBids: number | null;
  paidBalance: number;
  videoRemaining: number;
  reviewDays: number;
  noNightAds: boolean;
  tip: Tip | null;
}

export function profileFrame(state: Stage7State, indoorTutorialBike = false, allowPaidBids = false): ProfileFrame {
  const view = getView(state, indoorTutorialBike, allowPaidBids);
  const today = purchaseDay(state);
  const week = weekOf(state.calendar.day);
  let reviewDays = 0;
  for (const receipt of state.receipts ?? []) {
    if (receipt.productID === 'review_protection_7d')
      reviewDays = Math.max(reviewDays, receipt.day + 7 - today);
  }
  return {
    view, phase: state.base.base.game.phase, opening: state.base.opening !== null,
    auctionBids: state.round?.bids.length ?? null,
    paidBalance: state.paidBalance ?? 0,
    videoRemaining: Math.max(0, 3 - (state.videoWallet?.week === week ? state.videoWallet.count : 0)),
    reviewDays, noNightAds: entitlement(state.receipts ?? [], 'remove_forced_ads', today), tip: firstTip(state, view),
  };
}
