import { draw } from './random';
import { openCargoItems } from './stage5-engine';
import type { OwnedItem, Stage5State } from './stage5-engine';
import type { CalendarState } from './stage7-calendar';

export const fleaCapacity = 15;

export interface FleaSale {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly size?: OwnedItem['size'];
}

export interface FleaReceipt {
  readonly phase: 'receipt';
  readonly day: number;
  readonly sold: readonly FleaSale[];
  readonly revenue: number;
  readonly bankBefore?: number;
}

export interface FleaState {
  readonly items: readonly OwnedItem[];
  readonly baggageSelection: readonly string[];
  readonly seed: number;
  readonly visit: { readonly phase: 'offer' } | FleaReceipt | null;
}

export function initialFlea(base: Stage5State): FleaState {
  return { items: [], baggageSelection: [], seed: draw(base.base.game.nextSeed ^ 0x464c4541).word, visit: null };
}

export function fleaMorning({ day, period }: CalendarState): boolean {
  return period === 'morning' && (day - 1) % 7 >= 5;
}

export const boxVolume = (items: readonly OwnedItem[]): number => items.reduce((sum, item) => sum + item.size, 0);

export function baggageItems(base: Stage5State): readonly OwnedItem[] {
  const game = base.base.game;
  return game.phase === 'baggageInventory' && base.baggageArrived ? openCargoItems(game) : [];
}
