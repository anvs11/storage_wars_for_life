import { lifeStats } from './life';

export type Scores = Record<typeof lifeStats[number], number>;
const weights: Scores = { trust: 35, interest: 25, reliability: 25, memories: 15 };
export const affinityDailyLimit = 375;
export const affinitySources = ['talk', 'walk', 'cinema', 'drive', 'home', 'visit', 'story', 'reconcile'] as const;
type Source = typeof affinitySources[number];
export interface AffinityProgress {
  readonly day: number;
  readonly earned: number;
  readonly last: Partial<Record<Source, number>>;
}

export function weightedScore(scores: Scores): number {
  return lifeStats.reduce((score, key) => score + weights[key] * scores[key], 0);
}

const gainLimit: Record<Source, number> = {
  talk: 150, walk: 300, cinema: 325, drive: 325, home: 300, visit: 250, story: 375, reconcile: 100,
};
const repeatedOuting = new Set<Source>(['walk', 'cinema', 'drive', 'home']);

export function changeAffinity<T extends { scores: Scores; affinityProgress?: AffinityProgress }>(
  phone: T, effect: Partial<Scores>, day: number, source: Source,
): T {
  const scores = { ...phone.scores };
  const requested = { trust: 0, interest: 0, reliability: 0, memories: 0 };
  const applied = { ...requested };
  for (const key of lifeStats) {
    const change = effect[key] ?? 0;
    if (change < 0) scores[key] = Math.max(0, scores[key] + change);
    else requested[key] = Math.min(100 - scores[key], change);
  }
  const previous = phone.affinityProgress;
  const last = previous?.last ?? {};
  const earned = previous?.day === day ? previous.earned : 0;
  const repeats = repeatedOuting.has(source) && last[source] === day - 1;
  let budget = last[source] === day ? 0
    : Math.min(affinityDailyLimit - earned, repeats ? Math.floor(gainLimit[source] * .55) : gainLimit[source]);
  // Scores are whole numbers. Distribute the budget in proportion to the requested changes.
  let gained = 0;
  for (;;) {
    const eligible = lifeStats.filter(key => applied[key] < requested[key] && weights[key] <= budget);
    const key = eligible.sort((a, b) => applied[a] / requested[a] - applied[b] / requested[b])[0];
    if (!key) break;
    applied[key] += 1;
    scores[key] += 1;
    budget -= weights[key];
    gained += weights[key];
  }
  const outing = repeatedOuting.has(source) && weightedScore(requested) > 0;
  return { ...phone, scores, ...(gained || outing ? {
    affinityProgress: { day, earned: earned + gained, last: { ...last, [source]: day } },
  } : {}) };
}
