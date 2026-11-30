import { draw } from './random';

export function instantSalePrice(maximum: number, lotNumber: number, itemId: string): number {
  // The same item keeps its quote in the garage, in the vehicle, and after reload.
  let seed = lotNumber ^ Math.imul(maximum, 0x9e3779b1);
  for (const character of itemId) seed = Math.imul(seed ^ character.charCodeAt(0), 0x01000193);
  const percent = 20 + draw(seed).word % 11;
  return Math.floor(maximum * percent / 100);
}
