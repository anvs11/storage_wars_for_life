export const adPacks = {
  small: { views: 1, amount: 1000 },
  medium: { views: 3, amount: 5000 },
  large: { views: 5, amount: 10000 },
} as const;

export type AdPack = keyof typeof adPacks;
export type AdPackProgress = Readonly<Record<AdPack, number>>;
export const emptyAdPacks: AdPackProgress = { small: 0, medium: 0, large: 0 };

export function validAdPacks(value: unknown): value is AdPackProgress {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false;
  const counts = value as Partial<AdPackProgress>;
  return (Object.keys(adPacks) as AdPack[]).every(id => {
    const count = counts[id];
    return typeof count === 'number' && Number.isInteger(count) && count >= 0 && count < adPacks[id].views;
  });
}
