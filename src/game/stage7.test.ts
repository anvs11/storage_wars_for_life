import { stage12Economy, stage13Economy, stage18Economy, stage19Economy, stage20Economy } from './stage6-auctions';
import { expect, it } from 'vitest';
import { BACKUP_KEY, SAVE_KEY } from '../platform/save';
import { save as saveStage5 } from '../platform/stage5-save';
import { applySavedCommand, load, save } from '../platform/stage7-save';
import { outingAvailable } from './stage7-calendar';
import { marketOffers } from './market-dialogue';
import { applyCommand, getView, migrateStage5, newGame } from './stage7-engine';
import { applyCommand as actStage5, newGame as newStage5 } from './stage5-engine';
import type { Stage7Command, Stage7State } from './stage7-engine';
import type { OwnedItem } from './stage5-engine';
import type { LifeChoice } from './life';
import { canMoveIn, initialPhone, phoneChoices, phoneFor, relationshipTier } from './phone';
import { affinityDailyLimit, weightedScore } from './affinity';
import { phoneTopics } from './phone-dialogue';
import type { PhoneChoice } from './phone';

type Action<C = Stage7Command> = C extends Stage7Command ? Omit<C, 'expectedRevision'> : never;
const revision = (state: Stage7State) => getView(state).screen.revision;
const send = (state: Stage7State, action: Action) => applyCommand(state, { ...action, expectedRevision: revision(state) });

function play(state: Stage7State, ...actions: Action[]): Stage7State {
  for (const action of actions) {
    const next = send(state, action);
    expect(next, action.type).not.toBe(state);
    state = next;
  }
  return state;
}

function buy(state: Stage7State): Stage7State {
  let current = play(state, enter);
  for (let turn = 0; turn < 1000 && current.base.base.game.phase !== 'reveal'; turn += 1) {
    current = play(current, { type: getView(current).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
  }
  expect(current.base.base.game.phase).toBe('reveal');
  return current;
}

function legacyBase({ legacyExcess: _version9, ...base }: Stage7State['base']) { return base; }

function memory() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
}

function reload(state: Stage7State): Stage7State {
  const storage = memory();
  expect(save(storage, state)).toEqual({ ok: true });
  const restored = load(storage);
  if (restored.kind !== 'loaded') throw new Error(`Загрузка снимка: ${restored.kind}`);
  expect(restored.state).toEqual({ ...state, base: { legacyExcess: 0, ...state.base } });
  return restored.state;
}

const starter = () => play(migrateStage5(newStage5(64)), { type: 'skipStory' });

function funded(bank: number, status = 0): Stage7State {
  const state = starter();
  const { base } = state;
  if (base.base.relationshipOpen || base.base.game.phase !== 'hub') throw new Error('Ожидается профиль дома');
  return { ...state, base: { ...base, base: { ...base.base, game: { ...base.base.game, bank, status } } } };
}

const auctions = { type: 'navigate', room: 'auctions' } as const;
const enter = { type: 'enterAuction', tier: 'ordinary' } as const;
const pass = { type: 'pass' } as const;
const homeFromLot = { type: 'nextLot' } as const;
const wait = { type: 'waitUntilNextPeriod' } as const;
const home = { type: 'navigate', room: 'home' } as const;
const closePhoto = { type: 'closeVisitPhoto' } as const;
const neighbor = { type: 'openRelationship' } as const;
const leaveNeighbor = { type: 'returnToHub' } as const;
const lifeChoice = (choice: LifeChoice) => ({ type: 'chooseLife', choice } as const);
const phoneChoice = (choice: PhoneChoice, target?: number) => ({ type: 'phone', choice, ...(target === undefined ? {} : { target }) } as const);
const discuss = (sceneId: 'friendship' | 'dating' | 'separation') => ({ ...phoneChoice('discussRelationship'), sceneId });
const uniformScores = (score: number) => ({ trust: score, interest: score, reliability: score, memories: score });

it('keeps the three inherited items and stores the auction bicycle indoors after delivery in VK DEV', () => {
  const initial = newGame(64);
  const command = { type: 'skipStory', expectedRevision: revision(initial) } as const;
  const state = reload(applyCommand(initial, command, true));
  expect(getView(state).screen).toMatchObject({ phase: 'garage', garage: { used: 3 } });
  expect(state.base.items.map(item => item.id)).toEqual(['home-kettle', 'home-lamp', 'home-tools']);
  let won = buy(play(funded(25_000), auctions));
  expect(getView(won, true).screen).toMatchObject({ phase: 'cargo', items: expect.arrayContaining([
    expect.objectContaining({ id: 'bicycle', size: 3, storedIndoors: true }),
  ]) });
  for (const cmd of [{ type: 'openBox', boxId: 'box' }, { type: 'toggleCargo', itemId: 'bicycle' },
    { type: 'toggleCargo', itemId: 'tool' }, { type: 'finishCargo', leaveRemaining: false }] as const) {
    const next = applyCommand(won, { ...cmd, expectedRevision: revision(won) }, true);
    expect(next).not.toBe(won);
    won = next;
  }
  expect(getView(reload(won)).screen).toMatchObject({ phase: 'garage', garage: { used: 7 }, items: expect.arrayContaining([
    expect.objectContaining({ id: 'owned-1-bicycle', size: 3, position: 'floor', storedIndoors: true }),
    expect.objectContaining({ id: 'owned-1-tool', size: 1 }),
  ]) });
});

it('skips directly to the night while preserving elapsed market updates and the next day', () => {
  const morning = play(funded(10_000), home);
  const rush = { type: 'waitUntilNight' } as const;
  const oldNight = play(morning, wait, wait, wait, { type: 'sleep' });
  const night = reload(play(morning, rush));
  expect(night.calendar).toEqual(oldNight.calendar);
  expect(getView(night)).toMatchObject({ calendar: { day: 1, period: 'night', time: '23:00' }, screen: { bank: 10_000 } });
  expect(night.base.base.game.revision).toBe(revision(oldNight));
  expect(send(night, rush)).toBe(night);
  expect(send(play(morning, wait, wait, wait), rush).calendar.period).toBe('evening');
  expect(send(play(morning, auctions), rush).calendar.period).toBe('morning');
  expect(getView(reload(play(night, { type: 'wakeUp' }))).calendar)
    .toMatchObject({ day: 2, period: 'morning', time: '08:00', remainingOutings: 3 });
});

for (const [tier, openingBid, requiredStatus] of [['selected', 8000, 15], ['antique', 30000, 30]] as const) {
  it(`quotes the actual ${tier} entry and enforces the last ruble`, () => {
    const below = play(reload(funded(openingBid, requiredStatus - 1)), auctions);
    const locked = getView(below).screen;
    if (locked.phase !== 'hub') throw new Error(locked.phase);
    expect(locked.nextUnlock?.requiredStatus).toBe(requiredStatus);
    expect(locked.auctions.find(a => a.tier === tier)).toMatchObject({ requiredStatus, availability: 'statusLocked' });
    expect(send(below, { type: 'enterAuction', tier })).toBe(below);
    for (const bank of [openingBid - 1, openingBid]) {
      const state = funded(bank, requiredStatus);
      const hub = play({ ...state, base: { ...state.base, legacyExcess: 0 } }, auctions);
      const screen = getView(hub).screen;
      if (screen.phase !== 'hub') throw new Error(screen.phase);
      expect(screen.auctions.find(a => a.tier === tier)).toMatchObject({
        openingBid, availability: bank < openingBid ? 'fundsLocked' : 'ready',
      });
      const entered = send(hub, { type: 'enterAuction', tier });
      if (bank < openingBid) expect(entered).toBe(hub);
      else {
        const game = reload(entered).base.base.game;
        expect(game).toMatchObject({ phase: 'inspection', lot: { openingBid } });
        if (game.phase !== 'inspection' || game.lotSeed === null) throw new Error(game.phase);
        const oldLot = stage18Economy.lot(tier, game.lotSeed, game.lotNumber);
        const oldStatus = tier === 'selected' ? 8 : 18;
        const savedEarlier: Stage7State = { ...entered, base: { ...entered.base, lotEdition: 18, base: {
          ...entered.base.base, relationshipOpen: false, game: { ...game, status: oldStatus, lot: oldLot },
        } } };
        expect(reload(savedEarlier).base.base.game).toMatchObject({ phase: 'inspection', status: oldStatus });
      }
    }
  });
}

it('мигрирует показатели v7, сохраняет отсчёт и поднимает резерв при повреждении телефона', () => {
  const legacy = lifeProfile();
  const original = { ...legacy, life: { ...initialLegacyLife, seen: [] as const } };
  const storage = memory();
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 7, state: original }));
  const decoded = load(storage);
  if (decoded.kind !== 'loaded') throw new Error(decoded.kind);
  expect(decoded.state.base).toEqual({ ...original.base, legacyExcess: 0 });
  expect(decoded.state.phone?.scores).toEqual({ trust: 44, interest: 58, reliability: 72, memories: 86 });
  expect(decoded.state.phone?.consent).toBe('friends');
  const active = play(decoded.state, auctions, neighbor, lifeChoice('talk'), leaveNeighbor);
  expect(save(storage, active).ok).toBe(true);
  const value = JSON.parse(storage.getItem(SAVE_KEY)!);
  value.state.phone.scores.trust = 101;
  storage.setItem(SAVE_KEY, JSON.stringify(value));
  expect(load(storage)).toMatchObject({ kind: 'recovered', state: { base: original.base } });
});

const initialLegacyLife = { trust: 1, interest: 2, reliability: 3, memories: 4 };

it('активирует входящий звонок после выхода со сцены и штрафует только за нарушенное обещание', () => {
  const scene = play(funded(0, 8), home, neighbor, lifeChoice('leave'));
  const queued = reload(scene);
  expect(getView(queued).phone).toMatchObject({ available: false, call: { due: null } });
  const hub = reload(play(queued, leaveNeighbor));
  const { id, due } = getView(hub).phone.call!;
  expect(due).toBe(2);
  const hidden = reload(play(hub, phoneChoice('skipCall', id)));
  expect(getView(hidden).phone.call).toMatchObject({ id, hidden: true, due });
  expect(send(hidden, phoneChoice('answer', id + 1))).toBe(hidden);
  const received = play(hidden, phoneChoice('answer', id));
  expect(send(received, phoneChoice('answer', id))).toBe(received);
  const ignored = reachMorning(play(hidden, home), 3);
  expect(getView(ignored).phone.score).toBe(getView(hidden).phone.score);
  const promised = play(hidden, phoneChoice('callBackLater', id), home);
  const missed = reachMorning(promised, 3);
  expect(getView(missed).phone.conflict).toBe(true);
  expect(getView(missed).phone.score).toBeLessThan(getView(promised).phone.score);
  expect(missed.base.base.game.status).toBe(promised.base.base.game.status);
  const reconciled = reload(play(missed, phoneChoice('apologize')));
  expect(getView(reconciled).phone.conflict).toBe(false);
  expect(send(reconciled, phoneChoice('apologize'))).toBe(reconciled);
});

it('даёт бесплатную прогулку при нулевом банке и уменьшает награду за ежедневное повторение', () => {
  const start = play(funded(0, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor);
  expect(getView(start).phone).toMatchObject({ score: 30, tier: 'Дружба', canBook: true, canCinema: false });
  const scheduled = play(start, phoneChoice('bookWalk'));
  const { id } = getView(scheduled).phone.meeting!;
  const moved = play(scheduled, phoneChoice('reschedule', id));
  expect(send(moved, phoneChoice('reschedule', id))).toBe(moved);
  expect(send(moved, phoneChoice('attend', id))).toBe(moved);
  const canceled = play(moved, phoneChoice('cancel', id));
  expect(getView(canceled).phone.score).toBe(30);
  let day = play(canceled, home);
  for (let index = 0; index < 5; index++) {
    const plan = play(day, phoneChoice('bookWalk'));
    day = play(plan, phoneChoice('attend', getView(plan).phone.meeting!.id));
    if (index < 4) day = reachMorning(day, day.calendar.day + 1);
  }
  expect(day.base.base.game.bank).toBe(0);
  expect(getView(day).phone.score).toBe(39);
  expect(getView(day).phone.tier).toBe('Дружба');
  expect(send(day, phoneChoice('commit'))).toBe(day);
  expect(send(day, discuss('dating'))).toBe(day);
  expect(day.base.base.game.status).toBe(start.base.base.game.status + 2);
});

it('разрешает ответить на вечерний входящий после дневной переписки, сохранив дневной лимит симпатии', () => {
  const met = play(funded(0, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor, phoneChoice('text'), home);
  const evening = reload(play(met, wait, wait, wait));
  expect(evening.calendar.period).toBe('evening');
  const phone = getView(evening).phone;
  expect(phone.canAnswer).toBe(true);
  const received = reload(play(evening, phoneChoice('answer', phone.call!.id)));
  expect(received.phone?.call).toBeUndefined();
  const mood = play(received, { ...phoneChoice('callMood', 0), sceneId: String(received.phone!.session!.id) });
  expect(mood.phone?.scores).toEqual(evening.phone?.scores);
  expect(send(mood, phoneChoice('answer', phone.call!.id))).toBe(mood);
});

it('расширяет шкатулку от 4 до 8 слотов вместе с домом и сохраняет украшения v15', () => {
  const start = play(funded(5000000), home);
  const jewel = (index: number): OwnedItem => ({
    ...start.base.items[0]!, id: 'stored-jewel-' + index, name: 'Серебряное кольцо', size: 1, position: 'jewelryBox',
  });
  const original = { ...start, base: { ...start.base, legacyExcess: 0,
    items: [...start.base.items, ...Array.from({ length: 4 }, (_, index) => jewel(index))] } };
  const storage = memory();
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 15, state: original }));
  const loaded = load(storage);
  if (loaded.kind !== 'loaded') throw Error(loaded.kind);
  let state = loaded.state;
  expect(getView(state).screen).toMatchObject({ jewelry: { used: 4, limit: 4 } });
  for (const level of [2, 3, 4, 5] as const) {
    state = play(state, { type: 'buyHouse', level });
    state = reload({ ...state, base: { ...state.base, items: [...state.base.items, jewel(level + 2)] } });
    expect(getView(state).screen).toMatchObject({ jewelry: { used: level + 3, limit: level + 3 } });
  }
  expect(save(storage, { ...state, base: { ...state.base, items: [...state.base.items, jewel(8)] } }).ok).toBe(false);
});

it('открывает предложение встречаться на 14-й день при ежедневном общении и чередовании встреч', () => {
  let state = play(funded(50000, 8), home, neighbor, lifeChoice('talk'), leaveNeighbor);
  for (let day = 1; day <= 14; day++) {
    const topic = getView(state).phone.conversations.find(entry => entry.channel === 'neighbor')!.scene!;
    state = play(state, { ...phoneChoice('sceneReply', 1), channel: 'neighbor', sceneId: topic.id },
      phoneChoice(day % 2 ? 'bookWalk' : 'bookCinema'));
    state = play(state, phoneChoice('attend', getView(state).phone.meeting!.id));
    if (getView(state).paidVisit?.open) state = play(state, closePhoto, home);
    expect(state.phone!.affinityProgress!.earned).toBeLessThanOrEqual(affinityDailyLimit);
    if (day < 14) {
      expect(getView(state).phone.score).toBeLessThan(80);
      expect(getView(state).phone.tier).toBe('Дружба');
      expect(send(state, discuss('dating'))).toBe(state);
      state = reachMorning(state, day + 1);
    }
  }
  expect(getView(state).phone).toMatchObject({ tier: 'Дружба', relationship: { next: { topic: 'dating' } } });
  const talking = reload(play(state, discuss('dating')));
  const active = getView(talking).phone.relationship.active!;
  expect(active.prompt).toContain('после кино');
  expect(active.prompt).not.toContain('встречаться');
  expect(active.answers.find(reply => reply.choice === 'commit')?.answer)
    .toBe('Мне очень хорошо с тобой. Я долго думал и решил, что не хочу быть тебе просто другом. Давай встречаться?');
  expect(send(talking, discuss('dating'))).toBe(talking);
  expect(send(talking, phoneChoice('commit', active.id + 1))).toBe(talking);
  const couple = reload(play(talking, phoneChoice('commit', active.id), phoneChoice('introduce')));
  expect(getView(couple).phone).toMatchObject({ tier: 'Встречаетесь', contact: true, relationship: { daysUntil: 1 } });
  expect(getView(couple).phone.relationship.active).toBeUndefined();
  expect(send(couple, phoneChoice('commit', active.id))).toBe(couple);
  expect(couple.phone!.datingSince).toBe(14);
  const morning = reachMorning(couple, 15);
  expect(getView(morning).phone.conversations.find(entry => entry.channel === 'neighbor')!.scene?.group).toBe('dating');
  const higher = { ...phoneFor(morning), scores: uniformScores(90) };
  expect(canMoveIn(higher)).toBe(false);
  expect(canMoveIn({ ...higher, meetDay: 15 })).toBe(true);
});

it('восстанавливает v13 с 74 очками и хранит вопрос, ответ и паузу в переписке', () => {
  const met = reachMorning(play(funded(0, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor), 7);
  const legacy = { ...met, base: { ...met.base, legacyExcess: 0 }, phone: { ...phoneFor(met), scores: uniformScores(74),
    consent: 'mutual' as const, milestone: true,
    relationshipLog: [{ day: 7, revision: revision(met), choice: 'mutual' as const }] } };
  const storage = memory();
  const old = JSON.stringify({ version: 13, state: legacy });
  storage.setItem(SAVE_KEY, old);
  const loaded = load(storage);
  if (loaded.kind !== 'loaded') throw Error(loaded.kind);
  expect(getView(loaded.state).phone).toMatchObject({ score: 74, tier: 'Дружба', relationship: { next: { topic: 'friendship' } } });
  const afterOpen = applySavedCommand(storage, loaded.state, { ...discuss('friendship'), expectedRevision: revision(loaded.state) });
  if (afterOpen.kind !== 'saved') throw Error(afterOpen.kind);
  expect(storage.getItem(SAVE_KEY + '.before-v14')).toBe(old);
  const active = reload(afterOpen.state);
  const question = getView(active).phone.relationship.active!;
  expect(question.prompt).toContain('как ты себя чувствуешь');
  expect(send(active, discuss('friendship'))).toBe(active);
  const finished = reload(play(active, phoneChoice('mutual', question.id)));
  expect(getView(finished).phone).toMatchObject({ score: 74, tier: 'Дружба' });
  expect(getView(finished).phone.relationshipHistory.filter(entry => entry.prompt === question.prompt)).toHaveLength(1);
  expect(getView(reachMorning(finished, 8)).phone.relationship.next).toBeUndefined();
});

it('разблокирует разговор при 80, уважает отказ три дня и позволяет отложить его до завтра', () => {
  const met = reachMorning(play(funded(0, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor), 7);
  const profile = { ...met, phone: { ...phoneFor(met), scores: uniformScores(79), milestone: true } };
  expect(send(profile, discuss('dating'))).toBe(profile);
  const ready = { ...profile, phone: { ...profile.phone, scores: uniformScores(80) } };
  const pending = reload(play(ready, discuss('dating')));
  const id = getView(pending).phone.relationship.active!.id;
  const declined = reload(play(pending, phoneChoice('stayFriends', id)));
  expect(getView(declined).phone).toMatchObject({ tier: 'Дружба', score: 80, relationship: { daysUntil: 3 } });
  expect(getView(reachMorning(declined, 9)).phone.relationship.next).toBeUndefined();
  const later = reload(play(pending, phoneChoice('relationshipLater', id)));
  expect(getView(later).phone.relationship.next).toBeUndefined();
  const resumed = play(reachMorning(later, 8), discuss('dating'));
  expect(getView(resumed).phone.relationship.active?.prompt).toContain('Мы отложили разговор');
  const expired = reachMorning(declined, 10);
  expect(getView(expired).phone.relationship).toMatchObject({ daysUntil: 0, needsSharedEvent: true });
  expect(send(expired, discuss('dating'))).toBe(expired);
  const walk = play(expired, phoneChoice('bookWalk'));
  const reopened = play(walk, phoneChoice('attend', walk.phone!.meeting!.id), discuss('dating'));
  expect(getView(reopened).phone.relationship.active?.prompt).toContain('остаться друзьями');
  const freshId = getView(reopened).phone.relationship.active!.id;
  expect(send(reopened, phoneChoice('commit', id))).toBe(reopened);
  const accepted = reload(play(reopened, phoneChoice('commit', freshId)));
  const history = getView(accepted).phone.relationshipHistory;
  expect(history.filter(entry => entry.answer).map(entry => entry.answer))
    .toEqual(['Мне важно сохранить дружбу.', 'Мне очень хорошо с тобой. Я долго думал и решил, что не хочу быть тебе просто другом. Давай встречаться?']);
  expect(history.at(-1)?.incoming).toContain('Да, я тоже этого хочу.');
  const split = play(reachMorning(accepted, 11), discuss('separation'));
  const friends = reload(play(split, phoneChoice('friendship', getView(split).phone.relationship.active!.id)));
  expect(getView(friends).phone).toMatchObject({ tier: 'Дружба', relationship: { daysUntil: 3, needsSharedEvent: true } });
  expect(weightedScore(friends.phone!.scores)).toBe(weightedScore(accepted.phone!.scores));
});

function datingProfile() {
  const met = play(funded(50000, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor, home);
  const ready = { ...met, phone: { ...phoneFor(met), scores: uniformScores(80), milestone: true } };
  const asking = play(ready, discuss('dating'));
  return play(asking, phoneChoice('commit', asking.phone!.relationshipDiscussion!.id));
}

it.each([0, 1, 2])('приглашение Василисы создаёт только выбранную встречу (%i)', answer => {
  const day = reachMorning(datingProfile(), 3);
  const offered = getView(day).phone.conversations.find(entry => entry.channel === 'neighbor')!.scene!;
  expect(offered.group).toBe('initiative');
  const reply = { ...phoneChoice('sceneReply', answer), channel: 'neighbor', sceneId: offered.id } as const;
  const answered = reload(play(day, reply));
  expect(send(answered, reply)).toBe(answered);
  if (answer === 2) {
    expect(answered.phone?.meeting).toBeUndefined();
    expect(getView(answered).phone.score).toBe(getView(day).phone.score);
  } else {
    const meeting = answered.phone!.meeting!;
    expect(meeting.day).toBe(day.calendar.day + answer + 1);
    expect(getView(answered).phone.meetingName).toBeTruthy();
    expect(send(answered, phoneChoice('reschedule', meeting.id))).toBe(answered);
    const ready = reachMorning(answered, meeting.day);
    const attended = reload(play(ready, phoneChoice('attend', meeting.id)));
    expect(attended.phone?.meetDay).toBe(meeting.day);
    expect(getView(attended).phone.meeting).toBeUndefined();
  }
});

it('предупреждает о паузе, снижает симпатию по дням и сохраняет разрыв до нового набора 80 очков', () => {
  const couple = reload(datingProfile());
  const quiet = reachMorning(couple, 3);
  expect(getView(quiet).phone.score).toBe(80);
  const warned = reload(reachMorning(quiet, 4));
  expect(getView(warned).phone.score).toBe(80);
  expect(warned.phone?.messages.filter(message => message.topic === 'distance')).toHaveLength(1);
  const cooler = reload(reachMorning(warned, 5));
  expect(getView(cooler).phone.score).toBe(76);
  expect(getView(cooler).phone.tier).toBe('Встречаетесь');
  const breakup = reload(reachMorning(cooler, 12));
  expect(getView(breakup).phone).toMatchObject({ score: 50, tier: 'Дружба' });
  expect(breakup.phone?.messages.at(-1)?.topic).toBe('breakup');
  expect(breakup.phone?.datingSince).toBeUndefined();
  expect(send(breakup, discuss('dating'))).toBe(breakup);
  let backOnTrack = reachMorning(breakup, 13);
  expect(getView(backOnTrack).phone.score).toBe(50);
  expect(backOnTrack.phone?.messages.filter(message => message.topic === 'breakup')).toHaveLength(1);
  for (let day = 13; day <= 24 && getView(backOnTrack).phone.score < 80; day++) {
    backOnTrack = reachMorning(backOnTrack, day);
    backOnTrack = play(backOnTrack, phoneChoice('text'), phoneChoice(day % 2 ? 'bookWalk' : 'bookCinema'));
    backOnTrack = play(backOnTrack, phoneChoice('attend', backOnTrack.phone!.meeting!.id));
    if (getView(backOnTrack).paidVisit?.open) backOnTrack = play(backOnTrack, closePhoto, home);
  }
  expect(getView(backOnTrack).phone.relationship.next?.topic).toBe('dating');
  const tryingAgain = reload(play(backOnTrack, discuss('dating')));
  expect(getView(tryingAgain).phone.relationship.active?.prompt).toContain('После нашего расставания');
  expect(getView(play(tryingAgain, phoneChoice('commit', tryingAgain.phone!.relationshipDiscussion!.id))).phone.tier).toBe('Встречаетесь');
});

it('повседневная тема сохраняет переписку, прерывает молчание и оставляет обычные сюжетные реплики', () => {
  const warned = reachMorning(datingProfile(), 4);
  const view = getView(warned).phone;
  expect(view.smallTalk).toHaveLength(6);
  const films = { ...phoneChoice('smallTalk', 0), sceneId: 'casual-films' };
  const chatted = reload(play(warned, films));
  expect(chatted.phone?.relationshipContactDay).toBe(4);
  expect(getView(chatted).phone.neighborHistory.at(-1)).toMatchObject({
    opening: view.smallTalk[0]!.starter, answer: view.smallTalk[0]!.answers[0], reaction: view.smallTalk[0]!.reactions[0],
  });
  expect(getView(chatted).phone.conversations).toEqual(view.conversations);
  expect(send(chatted, films)).toBe(chatted);
  const tomorrow = reachMorning(chatted, 5);
  expect(getView(tomorrow).phone.score).toBeGreaterThanOrEqual(80);
  expect(getView(tomorrow).phone.smallTalk).toHaveLength(5);
  expect(send(tomorrow, films)).toBe(tomorrow);
});

it('проводит платное кино через досуг и сохраняет фото', () => {
  const start = play(funded(900, 8), home, neighbor, lifeChoice('talk'), leaveNeighbor, phoneChoice('bookCinema'));
  const paid = reload(play(start, phoneChoice('attend', getView(start).phone.meeting!.id)));
  expect(getView(paid)).toMatchObject({ screen: { bank: 0 },
    paidVisit: { open: true, record: { venue: 'cinema', together: true, spent: 900 } }, calendar: { period: 'afternoon' } });
  expect(paid.base.base.game.status).toBe(start.base.base.game.status + 2);
});

it('закрывает запрос Леры и объявление одной транзакцией при независимом доступе по рейтингу', () => {
  const fixture = lifeProfile();
  const { base } = fixture;
  const profile = base.base;
  if (profile.relationshipOpen || profile.game.phase !== 'hub') throw new Error('Ожидается гараж');
  const start = play({ ...fixture, base: { ...base, base: { ...profile,
    game: { ...profile.game, status: 45 } } } }, home, phoneChoice('introduce'));
  const order = getView(start).phone.order!;
  expect(order.price).toBe(4600);
  const withListing = play(start, { type: 'navigate', room: 'market' }, { type: 'publish', itemId: order.itemId, price: 5000 });
  expect(withListing.base.listings.some(listing => listing.itemId === order.itemId)).toBe(true);
  const sold = reload(play(withListing, phoneChoice('sell', order.id)));
  expect(sold.base.items.some(item => item.id === order.itemId)).toBe(false);
  expect(sold.base.listings.some(listing => listing.itemId === order.itemId)).toBe(false);
  expect(sold.base.base.game.bank).toBe(withListing.base.base.game.bank + 4600);
  expect(send(sold, phoneChoice('sell', order.id))).toBe(sold);
});

it('держит схему локальных реплик полной и проверяет точные пороги', () => {
  expect(Object.values(phoneTopics).flat()).toHaveLength(41);
  expect(new Set(Object.values(phoneTopics).flat()).size).toBe(41);
  expect(new Set(phoneChoices).size).toBe(phoneChoices.length);
  const phone = initialPhone(funded(0));
  expect(relationshipTier({ ...phone, scores: uniformScores(24) })).toBe('Охлаждение');
  expect(relationshipTier({ ...phone, scores: uniformScores(25) })).toBe('Дружба');
  expect(relationshipTier({ ...phone, scores: uniformScores(79), consent: 'mutual' })).toBe('Дружба');
  expect(relationshipTier({ ...phone, scores: uniformScores(80) })).toBe('Дружба');
  expect(relationshipTier({ ...phone, scores: uniformScores(80), consent: 'dating' })).toBe('Встречаетесь');
  expect(relationshipTier({ ...phone, scores: uniformScores(80), consent: 'close' })).toBe('Близкие отношения');
  expect(phone.scores).toEqual(uniformScores(30));
});

it('витрина разрешает перепрыгнуть ступень и сохраняет владение, зачёт и независимые цели', () => {
  const van = { category: 'work', model: 'van' } as const;
  const pickup = { category: 'work', model: 'pickup' } as const;
  const heavy = { category: 'work', model: 'heavy' } as const;
  const mini = { category: 'personal', model: 'mini' } as const;
  const range = { category: 'personal', model: 'range' } as const;
  const start = play(funded(12000000, 48), home);
  expect(getView(start).showroom).toMatchObject({ work: [{}, {}, {}, {}, {}], personal: [{}, {}, {}, {}, {}] });
  expect(send(start, { type: 'buyVehicle', target: van, tradeIn: false })).toBe(start);
  expect(send(start, { type: 'buyVehicle', target: range, tradeIn: false })).toBe(start);
  const opened = play(start, auctions, enter, pass, homeFromLot, auctions, { type: 'spend', offerId: 'cinema' },
    closePhoto, home, { type: 'toggleVehicleGoal', target: range }, { type: 'toggleVehicleGoal', target: heavy });
  const purchased = reload(play(opened, { type: 'buyVehicle', target: van, tradeIn: false },
    { type: 'buyVehicle', target: pickup, tradeIn: false },
    { type: 'activateVehicle', target: van }, { type: 'buyVehicle', target: mini, tradeIn: false }));
  const before = purchased.base.base.game.bank;
  const trades = reload(play(purchased, { type: 'buyVehicle', target: range, tradeIn: true },
    { type: 'buyVehicle', target: heavy, tradeIn: true }));
  expect(trades.base.base.game.bank).toBe(before - 5170000 - 582000);
  expect(trades.fleet).toMatchObject({ work: [{ model: 'scooter' }, { model: 'zhiguli' }, { model: 'pickup' }, { model: 'heavy' }],
    personal: ['range'], personalGoal: 'range', workGoal: 'heavy' });
  expect(send(trades, { type: 'activateVehicle', target: mini })).toBe(trades);
  const alternate = reload(play(trades, { type: 'activateVehicle', target: pickup }));
  expect(getView(alternate)).toMatchObject({ personalCar: 'range', vehicle: { model: 'pickup', capacity: 6 } });
  expect(alternate.base.base.game.bank).toBe(trades.base.base.game.bank);
  expect(alternate.base.base.game.status).toBe(trades.base.base.game.status);
});

it('сохраняет тюнинг и использованный вечерний выезд при смене активной машины', () => {
  const heavy = { category: 'work', model: 'heavy' } as const;
  const scooter = { category: 'work', model: 'scooter' } as const;
  const start = play(funded(2000000), auctions, enter, pass, homeFromLot, { type: 'buyVehicle', target: heavy, tradeIn: false },
    { type: 'navigate', room: 'car' }, { type: 'upgradeTransport', upgrade: 'reinforceSuspension' },
    { type: 'upgradeTransport', upgrade: 'tuneEngine' }, { type: 'buyVehicle', target: { category: 'trailers', model: 2 }, tradeIn: false },
    home, wait, wait, auctions, enter, pass, homeFromLot);
  expect(start.bonusAuctionUsed).toBe(true);
  const switched = reload(play(start, { type: 'activateVehicle', target: scooter }));
  expect(getView(switched).vehicle).toMatchObject({ model: 'scooter', capacity: 2 });
  const reactivated = reload(play(switched, { type: 'activateVehicle', target: heavy }));
  expect(getView(reactivated)).toMatchObject({ vehicle: { model: 'heavy', capacity: 16, trailer: 2 },
    calendar: { bonusAuction: 'used' } });
  const hub = play(reactivated, auctions);
  expect(send(hub, enter)).toBe(hub);
});

it('открывает пять отдельных прицепов после покупки RAM и сохраняет выбор без повторной оплаты', () => {
  const truck = { category: 'work', model: 'heavy' } as const;
  const platform = { category: 'trailers', model: 3 } as const;
  const reinforced = { category: 'trailers', model: 4 } as const;
  const atHome = play(funded(2000000), auctions, enter, pass, homeFromLot);
  expect(getView(atHome).showroom?.trailers).toHaveLength(5);
  expect(getView(atHome).showroom?.trailers.every(card => card.blocked.length === 1)).toBe(true);
  expect(send(atHome, { type: 'buyVehicle', target: reinforced, tradeIn: false })).toBe(atHome);
  const owned = reload(play(atHome, { type: 'buyVehicle', target: truck, tradeIn: false }));
  expect(getView(owned).vehicle).toEqual({ model: 'heavy', capacity: 8 });
  const delivered = reload(play(owned, { type: 'buyVehicle', target: platform, tradeIn: false },
    { type: 'buyVehicle', target: reinforced, tradeIn: false }));
  expect(delivered.base.base.game.bank).toBe(owned.base.base.game.bank - 28000 - 80000);
  expect(getView(delivered).vehicle).toEqual({ model: 'heavy', capacity: 14, trailer: 4 });
  expect(send(delivered, { type: 'buyVehicle', target: reinforced, tradeIn: false })).toBe(delivered);
  const detached = reload(play(delivered, { type: 'detachTrailer', target: reinforced }));
  expect(getView(detached).vehicle).toEqual({ model: 'heavy', capacity: 8 });
  const attached = reload(play(detached, { type: 'activateVehicle', target: platform }));
  expect(getView(attached).vehicle).toEqual({ model: 'heavy', capacity: 9, trailer: 3 });
  expect(attached.base.base.game.bank).toBe(delivered.base.base.game.bank);
});

function lifeProfile(): Stage7State {
  const state = funded(85000, 18);
  const item = state.base.items[0]!;
  const finds: OwnedItem[] = [
    { ...item, id: 'turntable-test', name: 'Проигрыватель', size: 2, value: 4000, estimate: { min: 3000, max: 5000 } },
    { ...item, id: 'camera-test', name: 'Плёночный фотоаппарат', value: 12000, estimate: { min: 9000, max: 15000 } },
    { ...item, id: 'damaged-test', name: 'Электрический чайник', condition: 'damaged' },
  ];
  return { ...state, base: { ...state.base, items: [...state.base.items, ...finds] } };
}

it('отделяет социальный рейтинг от ответа соседке и сохраняет обещание', () => {
  const initial = play(lifeProfile(), auctions, neighbor);
  const introduced = reload(play(initial, lifeChoice('talk')));
  const reservedIntro = reload(play(initial, lifeChoice('leave')));
  expect(introduced.base.base.game.status).toBe(19);
  expect(reservedIntro.base.base.game.status).toBe(19);
  expect(getView(introduced).life.score).toBe(2);
  expect(getView(reservedIntro).life.score).toBe(0);
  const sold = reload(play(introduced, lifeChoice('sell')));
  const repaired = reload(play(introduced, lifeChoice('repair')));
  const promised = reload(play(introduced, lifeChoice('keep')));
  for (const reply of [sold, repaired, promised]) {
    expect(reply.base.base.game.status).toBe(20);
    expect(reply.base.base.game.bank).toBe(85000);
    expect(reply.base.reviews).toEqual(introduced.base.reviews);
  }
  expect(getView(sold).life.score).toBe(2);
  expect(getView(repaired).life.score).toBe(3);
  expect(getView(promised).life.promise).toMatchObject({ kind: 'listening', due: 1, itemId: 'turntable-test' });
  expect(send(promised, lifeChoice('keep'))).toBe(promised);
});

it('меняет только личный показатель после пропуска и позволяет восстановить доверие', () => {
  const before = play(lifeProfile(), auctions, neighbor, lifeChoice('talk'), lifeChoice('keep'), leaveNeighbor, home, wait, wait, wait);
  const missed = reload(play(before, { type: 'sleep' }, { type: 'wakeUp' }));
  expect(missed.base.base.game.status).toBe(before.base.base.game.status);
  expect(getView(missed).life).toMatchObject({ score: 2, last: 'missed' });
  const reconciliation = reload(play(missed, neighbor, lifeChoice('apologize')));
  expect(getView(reconciliation).life.score).toBe(3);
  expect(reconciliation.life?.broken).toBeUndefined();
  expect(send(reconciliation, lifeChoice('apologize'))).toBe(reconciliation);
});

it('сохраняет обещание при публикации и отмечает нарушение при фактической продаже', () => {
  const listed = play(lifeProfile(), auctions, neighbor, lifeChoice('talk'), lifeChoice('keep'), leaveNeighbor,
    { type: 'navigate', room: 'market' }, { type: 'publish', itemId: 'turntable-test', price: 4000 },
    { type: 'navigate', room: 'inbox' });
  expect(listed.life?.promise?.itemId).toBe('turntable-test');
  const listing = listed.base.listings[0]!;
  expect(listing.offer?.price).toBe(4000);
  const sold = reload(play(listed, { type: 'acceptOffer', listingId: listing.id, offerId: listing.offer!.id }));
  expect(sold.base.base.game.status).toBe(20);
  expect(sold.base.base.game.bank).toBe(89000);
  expect(sold.life?.broken).toBe(true);
  expect(sold.life?.last).toBe('soldPromise');
  expect(sold.life?.promise).toBeUndefined();
});

it('предлагает частную продажу через чат и начисляет цену один раз', () => {
  const evening = play(lifeProfile(), auctions, neighbor, lifeChoice('talk'), lifeChoice('keep'), leaveNeighbor, home, wait, wait, wait, neighbor);
  const shared = reload(play(evening, lifeChoice('listen')));
  expect(getView(shared).life.score).toBe(7);
  expect(getView(shared).life.referral).toEqual({ itemName: 'Проигрыватель', price: 4600, day: 7 });
  const inbox = reload(play(shared, { type: 'openReferral' }));
  expect(inbox.base.base.game.bank).toBe(85000);
  const listing = inbox.base.listings[0]!;
  const sale = { type: 'acceptOffer', listingId: listing.id, offerId: listing.offer!.id } as const;
  const sold = reload(play(inbox, sale));
  expect(sold.base.base.game.bank).toBe(89600);
  expect(sold.base.items.some(({ id }) => id === 'turntable-test')).toBe(false);
  expect(send(sold, sale)).toBe(sold);
  const again = play(sold, auctions, neighbor);
  expect(send(again, { type: 'openReferral' })).toBe(again);
  const gift = reload(play(again, lifeChoice('acceptRequest'), lifeChoice('giveCamera')));
  expect(gift.base.base.game.bank).toBe(89600);
  expect(gift.base.items.some(({ id }) => id === 'camera-test')).toBe(false);
  expect(gift.life?.promise).toBeUndefined();
});

it('хранит проигрыватель дома и применяет цену мастерской в карточке и при ремонте', () => {
  const remodeled = play(lifeProfile(), home, { type: 'buyHouse', level: 2 });
  expect(getView(remodeled).life.home.level).toBe(2);
  const oldGarage = getView(play(remodeled, { type: 'navigate', room: 'garage' })).screen;
  expect(oldGarage).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({
    id: 'damaged-test', repair: expect.objectContaining({ price: 500 }),
  })]) });
  const workshop = reload(play(remodeled, { type: 'buyHouse', level: 3 }, { type: 'displayTurntable' }));
  expect(getView(workshop).life.home).toMatchObject({ level: 3, display: 'Проигрыватель' });
  expect(workshop.base.base.game.bank).toBe(7000);
  expect(send(workshop, { type: 'buyHouse', level: 3 })).toBe(workshop);
  const garage = play(workshop, { type: 'navigate', room: 'garage' });
  const view = getView(garage).screen;
  if (view.phase !== 'garage') throw new Error('Ожидается гараж');
  expect(view.items.find(({ id }) => id === 'damaged-test')?.repair?.price).toBe(375);
  expect(view.items.some(({ id }) => id === 'turntable-test')).toBe(false);
  expect(send(garage, { type: 'discardItem', itemId: 'turntable-test' })).toBe(garage);
  const repaired = reload(play(garage, { type: 'repairItem', itemId: 'damaged-test' }, home, { type: 'retrieveTurntable' }));
  expect(repaired.base.base.game.bank).toBe(6625);
  expect(getView(repaired).life.home.displayCandidate).toBe('Проигрыватель');
});

it('меняет двор и вместимость при переезде и отклоняет старую покупку стеллажей', () => {
  const start = lifeProfile();
  const rich = { ...start, base: { ...start.base, base: { ...start.base.base, game: { ...start.base.base.game, bank: 4000000 } } } } as Stage7State;
  const estate = reload(play(rich, home, { type: 'buyHouse', level: 5 }, { type: 'displayTurntable' }));
  expect(estate.base.base.game.bank).toBe(1200000);
  expect(getView(estate)).toMatchObject({ screen: { house: 5, workshop: true, garage: { limit: 32 } },
    life: { home: { level: 5, display: 'Проигрыватель' } } });
  expect(send(estate, { type: 'buyHouse', level: 5 })).toBe(estate);
  expect(send(estate, { type: 'buyHouse', level: 4 })).toBe(estate);
  expect(send(estate, { type: 'buyCapacity', target: 'garage' })).toBe(estate);
  const garage = play(estate, { type: 'navigate', room: 'garage' });
  expect(send(garage, { type: 'buyCapacity', target: 'shelves' })).toBe(garage);
  expect(send(garage, { type: 'buyCapacity', target: 'garage' })).toBe(garage);
  expect(getView(reload(garage)).screen).toMatchObject({ garage: { limit: 32 } });
});

it('покупает дом только со двора за указанную цену и начисляет очки один раз', () => {
  const buy = { type: 'buyHouse', level: 2 } as const;
  const bank = 23000;
  const garage = funded(bank, 4);
  expect(send(garage, buy)).toBe(garage);
  const hub = play(garage, auctions);
  expect(send(hub, { type: 'spend', offerId: 'home' })).toBe(hub);
  const view = getView(hub).screen;
  expect(view.phase === 'hub' && view.offers.some(({ id }) => id === 'home')).toBe(false);
  const tooPoor = play(funded(bank - 1, 4), home);
  expect(send(tooPoor, buy)).toBe(tooPoor);
  const yard = play(garage, home);
  const bought = reload(play(yard, buy));
  expect(getView(bought).life.home.level).toBe(2);
  expect(bought.base.base.game).toMatchObject({ bank: 0, status: 4, assets: ['home'] });
  expect(applyCommand(bought, { ...buy, expectedRevision: revision(yard) })).toBe(bought);
  expect(send(bought, buy)).toBe(bought);
});

it('продаёт личные машины после городского выезда с зачётом прежней, не трогая рабочий транспорт', () => {
  const start = funded(15000000, 48);
  const atHome = play(start, home);
  const mini = { type: 'buyPersonalCar', car: 'mini' } as const;
  expect(send(atHome, mini)).toBe(atHome);
  const afterFilm = play(atHome, auctions, { type: 'spend', offerId: 'cinema' }, { type: 'closeVisitPhoto' }, home);
  const acquired = reload(play(afterFilm, mini));
  expect(acquired.base.base.game.bank).toBe(afterFilm.base.base.game.bank - 550000);
  expect(getView(acquired)).toMatchObject({ personalCar: 'mini', vehicle: { model: 'zhiguli', capacity: 4 },
    personalOffer: { id: 'q3', tradeIn: 330000, total: 820000 } });
  expect(send(acquired, { type: 'buyPersonalCar', car: 'cayenne' })).toBe(acquired);
  const q3 = { type: 'buyPersonalCar', car: 'q3', expectedRevision: revision(acquired) } as const;
  const replaced = reload(applyCommand(acquired, q3));
  expect(replaced.base.base.game.bank).toBe(acquired.base.base.game.bank - 820000);
  expect(applyCommand(replaced, q3)).toBe(replaced);
  const flagship = reload(play(replaced, { type: 'buyPersonalCar', car: 'cayenne' },
    { type: 'buyPersonalCar', car: 'amg' }, { type: 'buyPersonalCar', car: 'range' }));
  expect(getView(flagship)).toMatchObject({ personalCar: 'range', personalOffer: null, vehicle: { model: 'zhiguli' } });
  expect(flagship.base.base.game.status).toBe(afterFilm.base.base.game.status);
});

it('везёт велосипед отдельно от сумки скутера и ремонтирует седан один раз', () => {
  const fresh = play(newGame(64), { type: 'skipStory' });
  const garage = { ...fresh, base: { ...funded(18000).base, transport: fresh.base.transport! } };
  expect(getView(garage).vehicle).toEqual({ model: 'scooter', capacity: 2 });
  const beforeFirstAuction = play(garage, { type: 'navigate', room: 'car' });
  expect(send(beforeFirstAuction, { type: 'upgradeTransport', upgrade: 'restoreZhiguli' })).toBe(beforeFirstAuction);
  const inspection = reload(play(garage, auctions, enter));
  expect(getView(inspection).auctionTransport).toMatchObject({ tutorialDelivery: true, garageFree: 5 });
  const selected = reload(play(inspection, { type: 'bid' }, { type: 'openBox', boxId: 'box' },
    { type: 'toggleCargo', itemId: 'bicycle' }, { type: 'toggleCargo', itemId: 'tool' }));
  expect(getView(selected).screen).toMatchObject({ phase: 'cargo', car: { used: 1, limit: 2 }, garage: { used: 4, limit: 8 },
    items: [{ id: 'bicycle', selected: true, tutorialDelivery: true }, { id: 'tool', selected: true }] });
  const delivered = reload(play(selected, { type: 'finishCargo', leaveRemaining: false }));
  expect(delivered.base.items.map(item => item.id)).toContain('owned-1-bicycle');

  const car = play(delivered, { type: 'navigate', room: 'car' });
  const game = car.base.base.game;
  if (game.phase !== 'hub') throw Error(game.phase);
  const short = { ...car, base: { ...car.base, base: { ...car.base.base, relationshipOpen: false, game: { ...game, bank: 14999 } } } };
  expect(send(short, { type: 'upgradeTransport', upgrade: 'restoreZhiguli' })).toBe(short);
  const command = { type: 'upgradeTransport', upgrade: 'restoreZhiguli', expectedRevision: revision(car) } as const;
  const repaired = reload(applyCommand(car, command));
  expect(getView(repaired)).toMatchObject({ vehicle: { model: 'zhiguli', capacity: 4 }, screen: { phase: 'car', bank: 1000 } });
  expect(repaired.base.base.game.status).toBe(5);
  expect(applyCommand(repaired, command)).toBe(repaired);
  expect(send(repaired, { type: 'upgradeTransport', upgrade: 'restoreZhiguli' })).toBe(repaired);
});

it('покупает машины по порядку и открывает один вечерний аукцион независимо от прицепа', () => {
  const fresh = play(newGame(64), { type: 'skipStory' });
  const garage = { ...fresh, base: { ...funded(1600000).base, transport: fresh.base.transport! } };
  let car = play(garage, auctions, enter, pass, homeFromLot, { type: 'navigate', room: 'car' });
  for (const [upgrade, model, capacity] of [
    ['restoreZhiguli', 'zhiguli', 4], ['buyPickup', 'pickup', 6], ['buyVan', 'van', 8], ['buyHeavy', 'heavy', 10],
    ['highSideTrailer', 'heavy', 12], ['containerTrailer', 'heavy', 16],
  ] as const) {
    car = reload(play(car, { type: 'upgradeTransport', upgrade }));
    expect(getView(car).vehicle).toMatchObject({ model, capacity });
  }
  expect(car.base.base.game.status).toBe(5);
  const evening = reload(play(car, auctions, enter, pass, homeFromLot, auctions, enter, pass, homeFromLot));
  expect(getView(evening).calendar).toMatchObject({ period: 'evening', remainingOutings: 0 });
  const closedHub = play(evening, auctions);
  expect(send(closedHub, enter)).toBe(closedHub);
  const tuned = reload(play(evening, { type: 'navigate', room: 'car' },
    { type: 'upgradeTransport', upgrade: 'reinforceSuspension' }, { type: 'upgradeTransport', upgrade: 'tuneEngine' }));
  expect(getView(tuned)).toMatchObject({ vehicle: { capacity: 16, trailer: 2 }, calendar: { bonusAuction: 'available' } });
  const fourth = reload(play(tuned, auctions, enter));
  expect(getView(fourth)).toMatchObject({ screen: { phase: 'inspection', lotNumber: 4 }, calendar: { bonusAuction: 'used' } });
  const closed = reload(play(fourth, pass, homeFromLot, auctions));
  expect(send(closed, enter)).toBe(closed);
  expect(send(closed, { type: 'spend', offerId: 'cinema' })).toBe(closed);
  const morning = reload(play(closed, home, { type: 'sleep' }, { type: 'wakeUp' }));
  expect(morning.bonusAuctionUsed).toBeUndefined();
  expect(getView(morning).calendar).toMatchObject({ day: 2, remainingOutings: 3 });
  const nextEvening = play(morning, wait, wait, wait);
  expect(getView(nextEvening).calendar.bonusAuction).toBe('available');
});

it('покупает два гаража за день и разбирает их после перезагрузки без повторного расхода выезда', () => {
  let state = play(funded(50000), auctions);
  state = reload(play(buy(state), { type: 'parkLot' }));
  expect(getView(state).parkedLots.map(lot => lot.lotNumber)).toEqual([1]);
  state = reload(play(buy(state), { type: 'parkLot' }));
  const bank = state.base.base.game.bank;
  expect(getView(state).parkedLots.map(lot => lot.lotNumber)).toEqual([1, 2]);
  const evening = play(state, home, wait);
  const opened = reload(play(evening, { type: 'resumeLot', lotNumber: 1 }, { type: 'openBox', boxId: 'box' },
    { type: 'toggleCargo', itemId: 'tool' }));
  const packed = reload(play(opened, { type: 'finishCargo', leaveRemaining: true }));
  expect(getView(packed)).toMatchObject({ screen: { phase: 'garage', bank }, calendar: { remainingOutings: 0 },
    parkedLots: [{ lotNumber: 2 }] });
  const second = reload(play(packed, { type: 'resumeLot', lotNumber: 2 }, { type: 'finishCargo', leaveRemaining: true }));
  expect(getView(second)).toMatchObject({ screen: { phase: 'garage', bank }, parkedLots: [], calendar: { remainingOutings: 0 } });
});

it('сохраняет параллельные чаты, даёт сторговаться, закрывает грубый чат и начисляет один отзыв', () => {
  const open = play(starter(), { type: 'navigate', room: 'market' },
    { type: 'publish', itemId: 'home-kettle', price: 2300 },
    { type: 'publish', itemId: 'home-lamp', price: 750 }, { type: 'navigate', room: 'inbox' });
  const [first, second] = open.base.listings;
  if (!first || !second) throw new Error('Нужны два объявления');
  const [offer, rude] = marketOffers(first);
  if (!offer || !rude) throw new Error('Нужны два покупателя на чайник');
  expect(new Set(open.base.listings.flatMap(marketOffers).map(thread => thread.buyer)).size).toBe(3);
  const answered = reload(play(open, { type: 'messageBuyer', listingId: first.id, offerId: offer.id, text: 'Можете дать 2 100?' },
    { type: 'messageBuyer', listingId: first.id, offerId: rude.id, text: 'Ты идиот.' }));
  const [agreed, closed] = marketOffers(answered.base.listings[0]!);
  expect(agreed).toMatchObject({ price: 2100, closed: false });
  expect(closed).toMatchObject({ closed: true });
  expect(send(answered, { type: 'acceptOffer', listingId: first.id, offerId: closed!.id })).toBe(answered);
  const sale = { type: 'acceptOffer', listingId: first.id, offerId: agreed!.id } as const;
  const sold = reload(play(answered, sale));
  expect(getView(sold)).toMatchObject({ screen: { bank: 2100, reviews: [{ stars: 5 }] } });
  expect(sold.base.listings).toEqual([second]);
  expect(send(sold, sale)).toBe(sold);
});

it('завершает три выезда при возвращении и отклоняет четвёртый вечером', () => {
  const inspection = play(funded(3350), auctions, enter);
  expect(getView(inspection).calendar).toMatchObject({ day: 1, weekday: 'Понедельник', outing: 'утренний выезд', remainingOutings: 3 });
  const passed = reload(play(inspection, pass));
  expect(getView(passed).calendar.period).toBe('morning');
  const afternoon = play(passed, homeFromLot);
  expect(getView(afternoon)).toMatchObject({ screen: { phase: 'home', bank: 3350 }, calendar: { period: 'afternoon', remainingOutings: 2 } });
  expect(applyCommand(afternoon, { ...homeFromLot, expectedRevision: revision(passed) })).toBe(afternoon);
  const late = reload(play(afternoon, auctions, enter, pass, homeFromLot));
  expect(getView(late).calendar).toMatchObject({ period: 'lateAfternoon', remainingOutings: 1 });
  const evening = play(late, auctions, enter, pass, homeFromLot, auctions);
  expect(getView(evening)).toMatchObject({ screen: { phase: 'hub', bank: 3350 }, calendar: { period: 'evening', remainingOutings: 0 } });
  expect(send(evening, enter)).toBe(evening);
});

it('сохраняет купленный лот и тратит утро после подтверждения частичного вывоза', () => {
  const bought = play(funded(3350), auctions, enter, { type: 'bid' }, { type: 'bid' });
  const selected = reload(play(bought, { type: 'openBox', boxId: 'box' }, { type: 'toggleCargo', itemId: 'bicycle' }));
  expect(getView(selected)).toMatchObject({ screen: { phase: 'cargo', bank: 350, car: { used: 3 } }, calendar: { period: 'morning' } });
  expect(send(selected, { type: 'finishCargo', leaveRemaining: false })).toBe(selected);
  const delivered = reload(play(selected, { type: 'finishCargo', leaveRemaining: true }));
  expect(getView(delivered)).toMatchObject({
    screen: { phase: 'garage', bank: 350, items: expect.arrayContaining([{ id: 'owned-1-bicycle', name: 'Велосипед',
      size: 3, position: 'floor', condition: 'worn', clue: expect.any(String), estimate: expect.any(Object) }]) },
    calendar: { period: 'afternoon', remainingOutings: 2 },
  });
  expect(delivered.base.items.some(({ id }) => id === 'owned-1-tool')).toBe(false);
  expect(send(delivered, { type: 'finishCargo', leaveRemaining: true })).toBe(delivered);
});

it('проводит с понедельника до следующей субботы и восстанавливает сон после загрузки', () => {
  let state = play(starter(), home);
  for (let day = 1; day <= 12; day++) {
    expect(getView(state).calendar).toMatchObject({ day, period: 'morning', remainingOutings: 3 });
    if (day === 6) expect(getView(state).calendar).toMatchObject({ weekday: 'Суббота' });
    if (day === 7) expect(getView(state).calendar).toMatchObject({ weekday: 'Воскресенье' });
    if (day === 8) expect(getView(state).calendar).toMatchObject({ weekday: 'Понедельник' });
    const evening = play(state, wait, wait, wait);
    expect(getView(evening).calendar).toMatchObject({ day, period: 'evening', remainingOutings: 0 });
    expect(send(evening, wait)).toBe(evening);
    const night = reload(play(evening, { type: 'sleep' }));
    expect(getView(night).calendar).toMatchObject({ day, period: 'night', remainingOutings: 0 });
    expect(send(night, auctions)).toBe(night);
    state = play(night, { type: 'wakeUp' });
    expect(send(state, { type: 'wakeUp' })).toBe(state);
  }
  expect(getView(state).calendar).toMatchObject({ day: 13, weekday: 'Суббота', period: 'morning' });
});

it.each(['market', 'home'] as const)('выдаёт гарантированный первый отклик после одного ожидания в %s', (room) => {
  const posted = play(starter(), { type: 'navigate', room: 'market' },
    { type: 'publish', itemId: 'home-kettle', price: 2000 });
  const origin = room === 'home' ? play(posted, home) : posted;
  const command = { type: room === 'home' ? 'waitUntilNextPeriod' : 'waitForBuyer', expectedRevision: revision(origin) } as const;
  const next = applyCommand(origin, command);
  expect(revision(next)).toBe(revision(origin) + 1);
  expect(next.calendar.period).toBe('afternoon');
  expect(applyCommand(next, command)).toBe(next);
  const listing = next.base.listings[0]!;
  expect(listing.offer?.price).toBe(2000);
  const sold = play(next, { type: 'navigate', room: 'inbox' },
    { type: 'acceptOffer', listingId: listing.id, offerId: listing.offer!.id });
  expect(getView(sold)).toMatchObject({ screen: { bank: 2000 }, calendar: { period: 'afternoon', remainingOutings: 2 } });
});

it('позволяет восстановить нулевой банк и продолжить тот же выезд', () => {
  const job = play(starter(), auctions, enter);
  expect(getView(job)).toMatchObject({ screen: { phase: 'job', bank: 0, reward: 2000 }, calendar: { period: 'morning' } });
  expect(send(job, { type: 'sortItem', station: 'floor' })).toBe(job);
  const authorized = reload(play(job, { type: 'authorizeJob' }));
  expect(send(authorized, { type: 'authorizeJob' })).toBe(authorized);
  const inspection = play(authorized, { type: 'sortItem', station: 'floor' }, { type: 'sortItem', station: 'shelf' },
    { type: 'sortItem', station: 'recycle' }, { type: 'claimJob' });
  expect(getView(inspection)).toMatchObject({ screen: { phase: 'inspection', bank: 2000 }, calendar: { period: 'morning' } });
  expect(play(inspection, pass, homeFromLot).calendar.period).toBe('afternoon');
});

it('списывает выезд за кино и ужин, сохраняет бесплатные шаги и разбор чемодана в текущем периоде', () => {
  const ready = play(funded(12000, 18), auctions, { type: 'openRelationship' }, { type: 'meetNeighbor' }, { type: 'buyFlowers' });
  expect(ready.calendar.period).toBe('morning');
  const cinema = reload(play(ready, { type: 'inviteToCinema' }));
  expect(getView(cinema)).toMatchObject({ screen: { bank: 10250, status: 20, step: 'cinemaVisited' }, calendar: { period: 'afternoon' } });
  const dinner = play(cinema, closePhoto, { type: 'inviteToDinner' });
  expect(getView(dinner)).toMatchObject({ screen: { bank: 7650, status: 24, step: 'dinnerVisited' }, calendar: { period: 'lateAfternoon' } });
  const hub = play(dinner, closePhoto, { type: 'returnToHub' });
  expect(send(hub,{type:'callAirport'})).toBe(hub);
  const oldAirport = { ...hub, base: actStage5(hub.base,{type:'callAirport',expectedRevision:revision(hub)}) };
  const baggage = reload(play(oldAirport, { type: 'buyBaggage' }, { type: 'receiveBaggage' },
    { type: 'openBox', boxId: 'suitcase' }, { type: 'toggleCargo', itemId: 'suitcase-find' }, { type: 'finishCargo', leaveRemaining: false }));
  expect(getView(baggage)).toMatchObject({ screen: { phase: 'garage', bank: 5250 }, calendar: { period: 'lateAfternoon' } });
});

it('подтверждает время вместе с оплатой и оставляет его прежним при отказе записи и нехватке денег', () => {
  const initial = play(funded(3000, 18), auctions);
  const storage = memory();
  expect(save(storage, initial)).toEqual({ ok: true });
  const command = { type: 'spend', offerId: 'restaurant', expectedRevision: revision(initial) } as const;
  const locked = { ...storage, setItem: (key: string, value: string) => {
    if (key === SAVE_KEY) throw new Error('Запись заблокирована');
    storage.setItem(key, value);
  } };
  expect(applySavedCommand(locked, initial, command)).toMatchObject({ kind: 'failed', state: initial });
  expect(load(storage)).toEqual({ kind: 'loaded', state: { ...initial, base: { legacyExcess: 0, ...initial.base } } });
  const advanced = applySavedCommand(storage, initial, command);
  expect(advanced.kind).toBe('saved');
  expect(getView(advanced.state)).toMatchObject({ screen: { bank: 400, status: 22 }, calendar: { period: 'afternoon' },
    paidVisit: { open: true, record: { venue: 'restaurant', together: false, day: 1, outing: 'morning', spent: 2600, statusGain: 4 } } });
  expect(load(storage)).toEqual({ kind: 'loaded', state: { ...advanced.state, base: { legacyExcess: 0, ...advanced.state.base } } });
  expect(applySavedCommand(storage, advanced.state, command).kind).toBe('ignored');
  const poor = play(funded(2599, 18), auctions);
  expect(send(poor, command)).toBe(poor);
});

it.each([2599, 3000])('совместный ужин при банке %i сохраняет итог ровно один раз', (bank) => {
  const ready = play(funded(bank + 1750, 16), auctions, { type: 'openRelationship' }, { type: 'meetNeighbor' },
    { type: 'buyFlowers' }, { type: 'inviteToCinema' }, closePhoto);
  expect(getView(ready)).toMatchObject({ screen: { bank, status: 18, step: 'cinemaVisited' }, calendar: { period: 'afternoon' } });
  const command = { type: 'inviteToDinner', expectedRevision: revision(ready) } as const;
  const dinner = applyCommand(ready, command);
  if (bank === 2599) {
    expect(dinner).toBe(ready);
    return;
  }
  const confirmed = reload(dinner);
  expect(getView(confirmed)).toMatchObject({ screen: { bank: 400, status: 22, step: 'dinnerVisited' },
    calendar: { period: 'lateAfternoon', remainingOutings: 1 }, paidVisit: { open: true, record: {
      venue: 'restaurant', together: true, spent: 2600, statusGain: 4, outing: 'afternoon',
    } } });
  expect(applyCommand(confirmed, command)).toBe(confirmed);
  expect(send(confirmed, { type: 'inviteToDinner' })).toBe(confirmed);
  const returned = play(confirmed, closePhoto, { type: 'returnToHub' }, home);
  const reopened = reload(play(returned, { type: 'openVisitPhoto' }));
  expect(reopened.paidVisit).toEqual(confirmed.paidVisit);
  expect(reopened.calendar).toEqual(confirmed.calendar);
  expect(getView(reopened).screen.bank).toBe(400);
  const closed = play(reopened, closePhoto);
  expect(closed.base.base.game.status).toBe(22);
  expect(closed.base.base.relationshipStep).toBe('dinnerVisited');
});

it('читает снимок v6 с барахолкой и восстанавливает резерв при повреждённой фотографии', () => {
  const storage = memory();
  const state = play(funded(3000, 18), auctions);
  const { paidVisit: _missing, ...old } = state;
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: old }));
  expect(load(storage)).toEqual({ kind: 'loaded', state: { ...state, base: { legacyExcess: 0, ...state.base } } });
  const visited = play(state, { type: 'spend', offerId: 'restaurant' });
  expect(save(storage, visited)).toEqual({ ok: true });
  const photo = visited.paidVisit!;
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: { ...visited,
    paidVisit: { ...photo, record: { ...photo.record, statusGain: 50 } },
  } }));
  expect(load(storage)).toMatchObject({ kind: 'recovered', state });
});

it('сохраняет открытую фотографию v6 вечером и оплачивает поездку в третий выезд', () => {
  const state = play(funded(10000, 18), home, wait, auctions);
  const secondVisit = play(state, { type: 'spend', offerId: 'restaurant' });
  const legacy = { ...secondVisit, calendar: { day: 1, period: 'evening' } };
  const storage = memory();
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: legacy }));
  const restored = load(storage);
  expect(restored).toMatchObject({ kind: 'loaded', state: legacy });
  if (restored.kind !== 'loaded') throw new Error('Ожидается сохранение v6');
  expect(getView(play(restored.state, closePhoto, home)).calendar.remainingOutings).toBe(0);

  const lastVisit = reload(play(secondVisit, closePhoto, { type: 'spend', offerId: 'restaurant' }));
  expect(getView(lastVisit)).toMatchObject({ screen: { bank: 4800 }, calendar: { period: 'evening', remainingOutings: 0 },
    paidVisit: { open: true, record: { outing: 'lateAfternoon', spent: 2600 } } });
});

it('переносит незавершённые торги v5 в утро и восстанавливает резерв при испорченном календаре', () => {
  const bidding = reload(play(funded(3350), auctions, enter, { type: 'bid' }));
  const storage = memory();
  expect(saveStage5(storage, legacyBase(bidding.base))).toEqual({ ok: true });
  const migrated = { ...migrateStage5(bidding.base), base: { ...bidding.base, legacyExcess: 0 } };
  expect(load(storage)).toEqual({ kind: 'loaded', state: migrated });
  const expectedRevision = revision(migrated);
  expect(applySavedCommand(storage, migrated, { type: 'pass', expectedRevision }).kind).toBe('saved');
  expect(JSON.parse(storage.getItem(SAVE_KEY)!).version).toBe(16);
  expect(JSON.parse(storage.getItem(BACKUP_KEY)!).version).toBe(5);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: { ...bidding, calendar: { day: 1, period: 'evening' } } }));
  expect(load(storage)).toMatchObject({ kind: 'recovered', state: migrated });
  expect(play(bidding, pass, homeFromLot).calendar).toEqual({ day: 1, period: 'afternoon' });
});


function reachMorning(state: Stage7State, day: number): Stage7State {
  if (state.base.room !== 'home') state = play(state, home);
  while (state.calendar.day < day) {
    while (outingAvailable(state.calendar.period)) state = play(state, wait);
    state = play(state, { type: 'sleep' }, { type: 'wakeUp' });
  }
  return state;
}

const meetNeighbor = { type: 'meetNeighbor' } as const;
const openStory = { type: 'openRelationship' } as const;
const leaveStory = { type: 'returnToHub' } as const;
const gift = { type: 'giveBirthdayFlowers' } as const;

it.each([[1, 7], [5, 7], [6, 14], [7, 14]])('после знакомства в день %i назначает дату %i с полным днём для напоминания', (day, birthday) => {
  const before = reachMorning(funded(2000, 12), day);
  expect(before.familyDate).toBeNull();
  expect(send(before, gift)).toBe(before);
  const met = reload(play(before, openStory, meetNeighbor));
  expect(getView(met)).toMatchObject({ familyDate: { day: birthday, outcome: 'pending', affection: 0, price: 850 },
    screen: { bank: 2000, step: 'met' } });
});

it('от одной субботы сохраняет поздравление с одним букетом или пропуск с одним изменением отношения', () => {
  const met = play(funded(1800, 12), home, openStory, meetNeighbor, leaveStory);
  const saturday = reload(reachMorning(met, 6));
  expect(getView(saturday)).toMatchObject({ calendar: { day: 6, weekday: 'Суббота' },
    familyDate: { day: 7, affection: 0, price: 850, advancesStory: true } });
  expect(send(saturday, gift)).toBe(saturday);
  const sunday = reload(reachMorning(saturday, 7));
  const command = { ...gift, expectedRevision: revision(sunday) };
  const celebrated = reload(play(sunday, gift));
  expect(getView(celebrated)).toMatchObject({ screen: { bank: 950, phase: 'home' },
    calendar: { day: 7, period: 'morning', remainingOutings: 3 },
    familyDate: { outcome: 'celebrated', affection: 1, status: 12, step: 'flowersGiven', nextGoal: { action: 'inviteToCinema' } } });
  expect(applyCommand(celebrated, command)).toBe(celebrated);
  expect(send(celebrated, gift)).toBe(celebrated);
  const storyGift = reload(play(sunday, openStory, { type: 'buyFlowers' }));
  expect(getView(storyGift)).toMatchObject({ screen: { bank: 950, status: 12, step: 'flowersGiven' },
    familyDate: { outcome: 'celebrated', affection: 1 } });
  expect(send(storyGift, { type: 'buyFlowers' })).toBe(storyGift);
  expect(reload(reachMorning(celebrated, 8)).familyDate).toEqual(celebrated.familyDate);

  const night = reload(play(sunday, wait, wait, wait, { type: 'sleep' }));
  expect(night.familyDate).toEqual(sunday.familyDate);
  expect(send(night, gift)).toBe(night);
  const wake = { type: 'wakeUp', expectedRevision: revision(night) } as const;
  const monday = reload(play(night, wake));
  expect(getView(monday)).toMatchObject({ screen: { bank: 1800 }, calendar: { day: 8, weekday: 'Понедельник' },
    familyDate: { outcome: 'missed', affection: -1, status: 12, step: 'met', nextGoal: { action: 'buyFlowers' } } });
  expect(applyCommand(monday, wake)).toBe(monday);
  const later = play(monday, openStory, { type: 'buyFlowers' });
  expect(getView(later)).toMatchObject({ screen: { bank: 950, step: 'flowersGiven' }, familyDate: { outcome: 'missed', affection: -1 } });
  expect(reload(reachMorning(play(later, leaveStory), 14)).familyDate).toEqual(monday.familyDate);
});

it('проверяет нехватку рубля и отдельно поздравляет после сюжетного букета', () => {
  const met = play(funded(849, 12), home, openStory, meetNeighbor, leaveStory);
  const poor = reachMorning(met, 7);
  expect(send(poor, gift)).toBe(poor);
  const poorStory = play(poor, openStory);
  expect(send(poorStory, { type: 'buyFlowers' })).toBe(poorStory);

  const flowers = play(funded(1700, 12), home, openStory, meetNeighbor, { type: 'buyFlowers' }, leaveStory);
  const birthday = reachMorning(flowers, 7);
  expect(getView(birthday).familyDate).toMatchObject({ advancesStory: false, affection: 0 });
  const paid = play(birthday, gift);
  expect(getView(paid)).toMatchObject({ screen: { bank: 0 }, familyDate: { step: 'flowersGiven', affection: 1, status: 12 } });
});

it('добавляет дату к сохранённому эпилогу v5 и прежнему v6 с сохранением текущей недели', () => {
  const beforeMove = play(funded(50000, 18), home, { type: 'buyHouse', level: 2 }, auctions, { type: 'spend', offerId: 'car' },
    openStory, meetNeighbor, { type: 'buyFlowers' }, { type: 'inviteToCinema' }, closePhoto,
    { type: 'inviteToDinner' }, closePhoto);
  expect(send(beforeMove, { type: 'confirmMoveIn' })).toBe(beforeMove);
  const { phone: _phone, ...legacy } = beforeMove;
  const moved = actStage5(legacy.base, { type: 'confirmMoveIn', expectedRevision: revision(beforeMove) });
  expect(moved).not.toBe(legacy.base);
  const finale = play({ ...legacy, base: moved }, leaveStory, home);
  const storage = memory();
  expect(saveStage5(storage, finale.base)).toEqual({ ok: true });
  const migrated = load(storage);
  if (migrated.kind !== 'loaded') throw new Error('Ожидается профиль с эпилогом');
  expect(getView(migrated.state)).toMatchObject({ familyDate: { day: 7, affection: 0, step: 'movedIn' } });
  expect(getView(play(migrated.state, openStory)).screen).toMatchObject({ phase: 'relationship', step: 'movedIn' });

  const { familyDate: _missing, phone: _social, ...old } = reachMorning(finale, 6);
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: old }));
  expect(load(storage)).toMatchObject({ kind: 'loaded', state: { calendar: { day: 6 }, familyDate: { day: 14, outcome: 'pending' } } });
});

it('поднимает v13 с 80, 90 и 100 очками, домом и совместным переездом', () => {
  const beforeMove = play(funded(50000, 18), home, { type: 'buyHouse', level: 2 }, auctions, { type: 'spend', offerId: 'car' },
    openStory, meetNeighbor, { type: 'buyFlowers' }, { type: 'inviteToCinema' }, closePhoto,
    { type: 'inviteToDinner' }, closePhoto);
  const storage = memory();
  for (const score of [80, 90, 100]) {
    const upgraded = { ...beforeMove, base: { ...beforeMove.base, legacyExcess: 0 }, phone: {
      ...phoneFor(beforeMove), scores: uniformScores(score), milestone: true,
      consent: score === 80 ? 'mutual' as const : 'close' as const,
    } };
    const moved = score === 100 ? play(upgraded, { type: 'confirmMoveIn' }, leaveStory, home) : play(upgraded, leaveStory);
    storage.setItem(SAVE_KEY, JSON.stringify({ version: 13, state: moved }));
    const restored = load(storage);
    if (restored.kind !== 'loaded') throw Error(restored.kind);
    expect(restored.state.base.base.game.bank).toBe(moved.base.base.game.bank);
    expect(getView(restored.state).life.home.level).toBe(2);
    expect(getView(restored.state).phone.score).toBe(score);
    if (score === 80) expect(getView(restored.state).phone.relationship.next?.topic).toBe('dating');
    if (score === 90) expect(getView(restored.state).phone.moveInReady).toBe(true);
    if (score === 100) {
      expect(restored.state.base.base.relationshipStep).toBe('movedIn');
      expect(getView(restored.state).phone.relationship.next).toBeUndefined();
      expect(send(restored.state, discuss('separation'))).toBe(restored.state);
      const inconsistent = { ...moved, phone: { ...moved.phone, consent: 'friends' as const } };
      storage.setItem(SAVE_KEY, JSON.stringify({ version: 14, state: inconsistent }));
      const repaired = load(storage);
      if (repaired.kind !== 'loaded') throw Error(repaired.kind);
      expect(getView(repaired.state).phone).toMatchObject({ score: 100, tier: 'Близкие отношения' });
      const afterSilence = reload(reachMorning(repaired.state, repaired.state.calendar.day + 12));
      expect(getView(afterSilence).phone.score).toBe(100);
      expect(afterSilence.base.base.relationshipStep).toBe('movedIn');
    }
  }
});

it('открывает отдельный экран Жигулей и сохраняет купленный фургон', () => {
  const car = reload(play(funded(24000), { type: 'navigate', room: 'home' }, { type: 'navigate', room: 'car' }));
  expect(getView(car)).toMatchObject({ screen: { phase: 'car', vehicle: { model: 'zhiguli', capacity: 4 } } });
  expect(send(car, { type: 'buyCapacity', target: 'garage' })).toBe(car);
  const replace = { type: 'buyCapacity', target: 'car' } as const;
  const purchased = reload(play(car, replace));
  expect(getView(purchased)).toMatchObject({ screen: { phase: 'car', bank: 6000 },
    vehicle: { model: 'van', capacity: 8 } });
  expect(send(purchased, replace)).toBe(purchased);
  const loaded = buy(play(purchased, auctions));
  expect(getView(loaded).screen).toMatchObject({ phase: 'cargo', car: { limit: 8 } });
});

it('отзывает старый отклик и закрывает лот после продажи и отказа от оставшейся вещи', () => {
  const garage = play(funded(25000), { type: 'buyCapacity', target: 'car' }, auctions, enter, { type: 'bid' }, { type: 'bid' },
    { type: 'openBox', boxId: 'box' }, { type: 'toggleCargo', itemId: 'bicycle' }, { type: 'toggleCargo', itemId: 'tool' },
    { type: 'finishCargo', leaveRemaining: false });
  const tool = 'owned-1-tool';
  const bike = 'owned-1-bicycle';
  const market = play(garage, { type: 'navigate', room: 'market' }, { type: 'publish', itemId: tool, price: 550 });
  const waiting = play(market, { type: 'waitForBuyer' });
  const listing = waiting.base.listings[0]!;
  if (!listing.offer) throw new Error('Ожидается отклик на инструмент');
  const updated = play(waiting, { type: 'cancelListing', listingId: listing.id }, { type: 'navigate', room: 'inbox' });
  expect(send(updated, { type: 'acceptOffer', listingId: listing.id, offerId: listing.offer.id })).toBe(updated);
  let listed = play(updated, { type: 'navigate', room: 'market' }, { type: 'publish', itemId: bike, price: 3500 });
  for (let day = 2; !listed.base.listings[0]?.offer && day <= 5; day++) {
    listed = play(reachMorning(listed, day), { type: 'navigate', room: 'market' }, { type: 'waitForBuyer' });
  }
  const bikeListing = listed.base.listings[0]!;
  const bikeOffer = bikeListing.offer!;
  const partial = reload(play(listed, { type: 'navigate', room: 'inbox' },
    { type: 'acceptOffer', listingId: bikeListing.id, offerId: bikeOffer.id }));
  expect(partial.base.deals).toEqual([{ lotNumber: 1, cost: 3000, revenue: bikeOffer.price }]);
  expect(partial.base.base.game.status).toBe(0);
  const discarded = reload(play(partial, { type: 'navigate', room: 'garage' }, { type: 'discardItem', itemId: tool }));
  expect(discarded.base.deals).toHaveLength(0);
  expect(discarded.base.lastDeal).toMatchObject({ lotNumber: 1, receipt: { revenue: bikeOffer.price, purchasePrice: 3000 } });
  expect(discarded.base.base.game.status).toBe(bikeOffer.price > 3000 ? 2 : 0);
});

it('читает v6 с одним календарём и отклоняет повтор одного ID в двух местах', () => {
  const current = reachMorning(starter(), 6);
  const storage = memory();
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: { base: current.base, calendar: current.calendar } }));
  expect(load(storage)).toEqual({ kind: 'loaded', state: { ...current, base: { legacyExcess: 0, ...current.base } } });
  const duplicated = { ...current, flea: { ...current.flea, items: [current.base.items[0]!] } };
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 6, state: duplicated }));
  expect(load(storage).kind).toBe('damaged');
});

it('продаёт запасной скутер один раз и сохраняет рабочий автомобиль после загрузки', () => {
  const market = { type: 'navigate', room: 'market' } as const;
  const sale = { type: 'sellVehicle', target: { category: 'work', model: 'scooter' } } as const;
  const start = play(funded(100000), home, auctions, enter, pass, homeFromLot,
    { type: 'buyVehicle', target: { category: 'work', model: 'pickup' }, tradeIn: false }, market);
  const sold = reload(play(start, sale));
  expect(sold.base.base.game.bank).toBe(start.base.base.game.bank + 7000);
  expect(send(sold, sale)).toBe(sold);
  expect(sold.fleet?.work.some(entry => entry.model === 'scooter')).toBe(false);
});

it('сохраняет открытую цену и отклоняет конкурирующее событие той же ревизии', () => {
  const start = play(reload(funded(6000)), auctions, enter, { type: 'startAuction' });
  const first = getView(start).auction!.ask;
  expect(send(start, { type: 'bid', auctionRef: { lotNumber: 2, offerIndex: 0 } })).toBe(start);
  expect(send(start, { type: 'bid', auctionRef: { lotNumber: 1, offerIndex: 1 } })).toBe(start);
  const clicked = play(start, { type: 'bid' });
  expect(applyCommand(clicked, { type: 'auctionTick', expectedRevision: revision(start) })).toBe(clicked);
  expect(send(clicked, pass)).toBe(clicked);
  expect(send(clicked, { type: 'bid' })).toBe(clicked);
  let current = reload(play(clicked, { type: 'auctionTick' }));
  while (getView(current).auction) current = play(current, { type: 'auctionTick' });
  expect(getView(reload(current)).screen).toMatchObject({ phase: 'cargo', purchasePrice: first, bank: 6000 - first });
  expect(send(current, { type: 'auctionTick' })).toBe(current);
});

it('после пропущенной цены соперник может выиграть, а игрок может перебить его до закрытия', () => {
  let state = play(reload(funded(6000)), auctions, enter, { type: 'skipAsk' });
  expect(send(state, { type: 'bid' })).toBe(state);
  while (!getView(state).auction!.leader) state = play(state, { type: 'auctionTick' });
  const outbid = reload(play(state, { type: 'bid' }));
  expect(getView(outbid).auction?.leader).toBe('player');
  while (getView(state).auction) state = play(state, { type: 'auctionTick' });
  expect(getView(reload(state)).closingCall).toContain('₽');
  expect(getView(state).screen.bank).toBe(6000);
  expect(getView(reload(play(state, homeFromLot))).closingCall).toBeUndefined();
});

it('выдерживает три секунды перед отсчётом и сбрасывает его после новой ставки', () => {
  const tick = { type: 'auctionTick' } as const;
  const start = play(reload(funded(6000)), auctions, enter, { type: 'startAuction' });
  let leader = start;
  while (!getView(leader).auction!.leader) leader = play(leader, tick);
  const secondCall = reload(play(leader, tick, tick, tick, tick));
  expect(getView(secondCall).auction).toMatchObject({ elapsed: 4, standing: 2000 });
  const raised = play(secondCall, { type: 'bid' });
  expect(getView(raised).auction).toMatchObject({ elapsed: 0, leader: 'player', standing: 2200 });
  let state = raised;
  for (let elapsed = 1; elapsed <= 5; elapsed++) {
    state = reload(play(state, tick));
    expect(getView(state).auction?.elapsed).toBe(elapsed);
    expect(getView(state).screen.bank).toBe(6000);
  }
  const won = reload(play(state, tick));
  expect(getView(won).screen).toMatchObject({ phase: 'cargo', bank: 3800, purchasePrice: 2200 });
});

it('сохраняет старые 20 мест и постепенно гасит превышение без повторной покупки стеллажа', () => {
  const old = play(funded(200000), { type: 'buyCapacity', target: 'garage' }, { type: 'buyCapacity', target: 'shelves' });
  const items = Array.from({ length: 20 }, (_, i) => ({ ...old.base.items[0]!, id: 'legacy-' + i }));
  const original = { ...old, base: { ...old.base, items } };
  const storage = memory();
  expect(save(storage, original).ok).toBe(true);
  const before = storage.getItem(SAVE_KEY);
  const migrated = load(storage);
  if (migrated.kind !== 'loaded') throw Error(migrated.kind);
  const over = migrated.state;
  expect(over.base.legacyExcess).toBe(12);
  expect(send(over, { type: 'buyCapacity', target: 'shelves' })).toBe(over);
  const reduced = play(over, { type: 'discardItem', itemId: 'legacy-0' });
  expect(reduced.base.legacyExcess).toBe(11);
  expect(save(storage, reduced).ok).toBe(true);
  expect(storage.getItem(SAVE_KEY + '.before-v9')).toBe(before);
  expect(load(storage)).toMatchObject({ state: reduced });
});

it('разделяет ширму и две коробки и сохраняет вторую после вскрытия первой', () => {
  const fundedHome = reload(funded(600000, 40));
  let snapshot: Stage7State | undefined;
  for (let seed = 1; seed < 200 && !snapshot; seed++) {
    const game = fundedHome.base.base.game;
    if (game.phase !== 'hub') throw Error(game.phase);
    const home = { ...fundedHome, base: { ...fundedHome.base, base: { ...fundedHome.base.base,
      game: { ...game, offerSeeds: { ...game.offerSeeds, antique: seed } } } } };
    const auction = play(home, auctions, { type: 'enterAuction', tier: 'antique' });
    const current = auction.base.base.game;
    if (current.phase === 'inspection' && current.lot.screenId && current.lot.boxes.filter(box => box.id !== current.lot.screenId).length >= 2) snapshot = auction;
  }
  if (!snapshot) throw Error('Нет тестового лота');
  let current = snapshot;
  while (getView(current).auction) {
    current = play(current, { type: getView(current).auction!.leader === 'player' ? 'auctionTick' : 'bid' });
  }
  const before = getView(reload(current)).screen;
  if (before.phase !== 'cargo') throw Error(before.phase);
  const first = before.boxes[0]!, second = before.boxes[1]!;
  expect(new Set([first.id, second.id, before.screenId]).size).toBe(3);
  const opened = reload(play(current, { type: 'openBox', boxId: first.id }));
  expect(getView(opened).screen).toMatchObject({ boxes: before.boxes.slice(1), screenId: before.screenId, bank: before.bank });
});

it.each([1, 2, 3, 4, 5])('мигрирует дом %i со всеми историческими вариантами стеллажей', (level) => {
  for (const flags of [[], ['garage'], ['garage', 'shelves']] as const) {
    const old = funded(5000000, 30);
    const game = old.base.base.game;
    if (game.phase !== 'hub') throw Error(game.phase);
    const fixture: Stage7State = { ...old, base: { ...old.base, capacityUpgrades: flags,
      ...(level >= 3 ? { workshop: true } : {}), ...(level === 4 || level === 5 ? { house: level } : {}),
      base: { ...old.base.base, game: { ...game, assets: level > 1 ? ['home'] : [] } } } };
    const storage = memory();
    storage.setItem(SAVE_KEY, JSON.stringify({ version: 8, state: fixture }));
    const loaded = load(storage);
    if (loaded.kind !== 'loaded') throw Error(loaded.kind);
    expect(loaded.state.base).toEqual({ ...fixture.base, legacyExcess: 0 });
    const garage = reload(send(loaded.state, { type: 'navigate', room: 'garage' }));
    expect(getView(garage).screen).toMatchObject({ garage: { limit: [8, 12, 16, 24, 32][level - 1] } });
  }
});

it('доставляет прежний выбор сверх лимита один раз, снятый выбор не восстанавливает исключение', () => {
  const old = play(funded(90000), { type: 'buyCapacity', target: 'garage' });
  const eight = { ...old, base: { ...old.base, items: Array.from({ length: 8 }, (_, i) =>
    ({ ...old.base.items[0]!, id: 'shelf-' + i })) } };
  const legacy = play(eight, auctions, enter, { type: 'bid' }, { type: 'bid' }, { type: 'openBox', boxId: 'box' },
    { type: 'toggleCargo', itemId: 'tool' });
  const store = memory();
  store.setItem(SAVE_KEY, JSON.stringify({ version: 8, state: legacy }));
  const loaded = load(store);
  if (loaded.kind !== 'loaded') throw Error(loaded.kind);
  const current = loaded.state;
  expect(current.base.legacyExcess).toBe(1);
  const removed = reload(play(current, { type: 'toggleCargo', itemId: 'tool' }));
  expect(removed.base.legacyExcess).toBe(0);
  expect(send(removed, { type: 'toggleCargo', itemId: 'tool' })).toBe(removed);
  const delivered = reload(play(current, { type: 'finishCargo', leaveRemaining: true }));
  expect(delivered.base.legacyExcess).toBe(1);
  expect(delivered.base.items.filter(i => i.id === 'owned-1-tool')).toHaveLength(1);
  expect(send(delivered, { type: 'finishCargo', leaveRemaining: true })).toBe(delivered);
});

it.each([
  ['Электрический чайник', false, 500, 3600, 5000, 4300],
  ['Электрический чайник', true, 375, 3600, 5000, 4300],
  ['Приёмник', false, 300, 1680, 2280, 1980],
  ['Приёмник', true, 225, 1680, 2280, 1980],
] as const)('проверяет предел бюджета для ремонта %s, мастерская %s', (name, workshop, price, min, max, value) => {
  function prepare(bank: number) {
    const old = funded(bank, 10);
    const game = old.base.base.game;
    if (game.phase !== 'hub') throw Error(game.phase);
    const item = { ...old.base.items[0]!, name, value: 1000, condition: 'damaged' as const, estimate: { min: 800, max: 1200 } };
    return reload({ ...old, base: { ...old.base, ...(workshop ? { workshop: true } : {}), items: [item],
      base: { ...old.base.base, game: { ...game, assets: workshop ? ['home'] : [] } } } });
  }
  const broke = prepare(price - 1), ready = prepare(price);
  const repair = { type: 'repairItem', itemId: 'home-kettle' } as const;
  expect(send(broke, repair)).toBe(broke);
  expect(getView(ready).screen).toMatchObject({ items: [{ repair: { price, available: true, estimate: { min, max } } }] });
  const fixed = reload(play(ready, repair));
  expect(fixed.base.base.game.bank).toBe(0);
  expect(fixed.base.items[0]).toMatchObject({ value, condition: 'good', estimate: { min, max } });
  expect(send(fixed, repair)).toBe(fixed);
});

it('при полном гараже доставляет велосипед и отклоняет новый внутренний груз', () => {
  const start = reload(funded(6000));
  const full = { ...start, base: { ...start.base, items: Array.from({ length: 8 }, (_, i) =>
    ({ ...start.base.items[0]!, id: 'indoor-' + i })) } };
  const cargo = buy(play(full, auctions));
  const chosen = reload(play(cargo, { type: 'openBox', boxId: 'box' }, { type: 'toggleCargo', itemId: 'bicycle' }));
  expect(send(chosen, { type: 'toggleCargo', itemId: 'tool' })).toBe(chosen);
  const delivered = reload(play(chosen, { type: 'finishCargo', leaveRemaining: true }));
  expect(getView(delivered).screen).toMatchObject({ garage: { used: 8, limit: 8 } });
  const bike = delivered.base.items.find(item => item.name === 'Велосипед')!;
  expect(bike.size).toBe(3);

});

it('после покупки дома помнит результат приглашения через загрузку', () => {
  const known = play(lifeProfile(), auctions, neighbor, lifeChoice('talk'), leaveNeighbor, home);
  const moved = reload(play(known, { type: 'buyHouse', level: 2 }));
  expect(getView(moved).phone.houseVisit).toBe('ring');
  const postponed = reload(play(moved, phoneChoice('laterHome')));
  expect(getView(postponed).phone.houseVisit).toBe('later');
  expect(getView(play(postponed, phoneChoice('pickUpHouse'))).phone.houseVisit).toBe('talk');
  const call = play(moved, phoneChoice('pickUpHouse'));
  expect(getView(reload(play(call, phoneChoice('declineHome')))).phone.houseVisit).toBe('declined');
  const invited = reload(play(call, phoneChoice('inviteHome')));
  const attended = reload(play(invited, phoneChoice('visitHome')));
  expect(getView(attended).phone.houseVisit).toBe('visited');
  expect(send(attended, phoneChoice('visitHome'))).toBe(attended);
});

it('выставляет заказ мастера за комплект и платит за оба экземпляра один раз', () => {
  const homeState = play(lifeProfile(), home, { type: 'buyHouse', level: 2 });
  const tool = { ...homeState.base.items[0]!, name: 'Дрель', condition: 'good' as const, value: 2000 };
  const stocked = { ...homeState, base: { ...homeState.base, items: [{ ...tool, id: 'drill-a' }, { ...tool, id: 'drill-b' }] } };
  const opened = reload(play(stocked, { type: 'buyHouse', level: 3 }));
  const quote = getView(opened).phone.conversations.find(c => c.channel === 'tools')?.offer;
  expect(quote?.price).toBe(4800);
  const cmd = { type: 'phone', choice: 'specialSale', channel: 'tools', itemId: 'drill-a' } as const;
  const sold = reload(play(opened, cmd));
  expect(sold.base.items).toHaveLength(0);
  expect(sold.base.base.game.bank).toBe(opened.base.base.game.bank + 4800);
  expect(send(sold, cmd)).toBe(sold);
});

it('в библиотеке 153 разные сцены с тремя ответами и репликой собеседника', async () => {
  const { sceneById } = await import('./phone');
  const groups = new Map<string,number>();
  for (const s of sceneById.values()) {
    expect(new Set(s.answers).size).toBe(3);
    expect(s.perspective.length).toBeGreaterThan(5);
    groups.set(s.group,(groups.get(s.group) ?? 0) + 1);
  }
  expect(Object.fromEntries(groups)).toEqual({ intro:10,daily:20,date:15,event:20,future:15,conflict:10,antique:15,tools:15,premium:15,dating:7,casual:6,initiative:5 });
  expect(new Set([...sceneById.values()].map(s => s.line)).size).toBe(153);
});

it('поднимает v9 без задних поздравлений и хранит его копию при обновлении', () => {
  const current = reload(funded(5000, 18));
  const store = memory();
  const old = JSON.stringify({ version: 9, state: current });
  store.setItem(SAVE_KEY, old);
  const migrated = load(store);
  if (migrated.kind !== 'loaded') throw Error(migrated.kind);
  expect(migrated.state).toEqual(current);
  expect(getView(migrated.state).phone.houseVisit).toBeUndefined();
  expect(save(store, migrated.state).ok).toBe(true);
  expect(store.getItem(SAVE_KEY + '.before-v10')).toBe(old);
  expect(JSON.parse(store.getItem(SAVE_KEY)!).version).toBe(16);
});

it('возвращает во двор до ставки и после принятой ставки с тем же банком и следующим номером лота', () => {
  const first = play(reload(funded(3485)), auctions, enter);
  for (const state of [first, play(first, { type: 'startAuction' }, { type: 'bid' })]) {
    const leave = { type: 'leaveAuction', expectedRevision: revision(state) } as const;
    const yard = reload(applyCommand(state, leave));
    expect(getView(yard).screen).toMatchObject({ phase: 'home', bank: 3485 });
    expect(yard.round).toBeUndefined();
    expect(yard.calendar.period).toBe('afternoon');
    expect(applyCommand(yard, leave)).toBe(yard);
    expect(getView(play(yard, auctions, enter)).screen).toMatchObject({ lotNumber: 2 });
  }
});

it('сохраняет разные шаги начатого лота Stage 12 и нового лота', () => {
  const fresh = play(reload(funded(3485)), auctions, enter);
  const game = fresh.base.base.game;
  if (game.phase !== 'inspection') throw Error('Ожидался осмотр');
  const lot = stage12Economy.lot(game.tier, game.lotSeed ?? 0, game.lotNumber);
  const old: Stage7State = { ...fresh, base: { ...fresh.base, lotEdition: 12, base: {
    ...fresh.base.base, relationshipOpen: false, game: { ...game, lot, activeOpponentIds: lot.opponents.map(bidder => bidder.id) },
  } } };
  for (const [start, ask] of [[fresh, 2200], [old, 2500]] as const) {
    const waiting = play(reload(start), { type: 'startAuction' });
    const leader = reload(play(waiting, { type: 'bid' }));
    expect(getView(leader).auction?.ask).toBe(ask);
  }
});

it.each([1, 1001])('позволяет выиграть шестой обычный лот с банком 3485 ₽ на выборке от seed %i', (firstSeed) => {
  const home = reload(funded(3485));
  const game = home.base.base.game;
  if (game.phase !== 'hub') throw Error(game.phase);
  let wins = 0;
  let multipleBidWins = 0;
  for (let seed = firstSeed; seed < firstSeed + 64; seed++) {
    const profile = { ...home, base: { ...home.base, base: { ...home.base.base, game: {
      ...game, revision: 30, lotNumber: 5, offerSeeds: { ...game.offerSeeds, ordinary: seed },
    } } } };
    let current = play(profile, auctions, enter);
    const entry = current.base.base.game;
    if (entry.phase === 'recovery') {
      expect(entry.bank).toBe(3485);
      continue;
    }
    expect(entry).toMatchObject({ phase: 'inspection', lotNumber: 6 });
    current = play(current, { type: 'startAuction' });
    let bids = 0;
    while (getView(current).auction) {
      const offer = getView(current).auction!;
      const raise = offer.leader !== 'player' && offer.ask <= 3485;
      if (raise) bids++;
      current = play(current, { type: raise ? 'bid' : 'auctionTick' });
    }
    const result = getView(current).screen;
    if (result.phase === 'cargo') {
      wins++;
      if (bids > 1) multipleBidWins++;
      expect(result.bank).toBe(3485 - result.purchasePrice);
    } else {
      expect(result.bank).toBe(3485);
    }
  }
  expect(multipleBidWins).toBeGreaterThan(0);
  expect(wins / 64).toBeGreaterThanOrEqual(0.30);
  expect(wins / 64).toBeLessThanOrEqual(0.50);
});

it('посещает три гаража за выезд и сохраняет купленный для разбора', () => {
  const start = play({ ...funded(90000), base: { ...funded(90000).base, legacyExcess: 0 } }, auctions);
  const bought = buy(start);
  const second = reload(play(bought, { type: 'nextGarageOnTour' }));
  expect(second.calendar).toEqual(start.calendar);
  expect(second.parkedLots).toHaveLength(1);
  expect(second.base.base.game.bank).toBe(bought.base.base.game.bank);
  const third = reload(play(second, { type: 'nextGarageOnTour' }));
  expect(getView(third).tour?.stop).toBe(3);
  expect(send(third, { type: 'nextGarageOnTour' })).toBe(third);
  const finished = reload(play(third, pass, homeFromLot));
  expect(finished.calendar.period).toBe('afternoon');
  expect(finished.tourStop).toBeUndefined();
  expect(play(finished, { type: 'resumeLot', lotNumber: 1 }).base.base.game.phase).toBe('reveal');
});

it('сохраняет контакт выставки и дробный бонус активного автомобиля', () => {
  const state = { ...funded(3000000, 40), personalCar: 'q3' as const, cityVisit: true as const };
  const first = reload(play(state, phoneChoice('motorEvent', 0)));
  expect(getView(first).phone.conversations.some(c => c.channel === 'antique')).toBe(true);
  expect(send(first, phoneChoice('motorEvent', 0))).toBe(first);
  const cinema = reload(play(first, auctions, { type: 'spend', offerId: 'cinema' }));
  expect(cinema.cityBonusTenths).toBe(4);
  const restaurant = reload(play(cinema, closePhoto, { type: 'spend', offerId: 'restaurant' }));
  expect(restaurant.cityBonusTenths).toBe(2);
  expect(restaurant.paidVisit?.record.statusGain).toBe(5);
  expect(restaurant.paidVisit?.record.car).toBe('q3');
});

it('сохраняет воспоминание о поездке и знакомство при продаже машины', () => {
  const state = play(funded(1700000, 30), home, neighbor, lifeChoice('talk'), leaveNeighbor);
  const active = { ...state, cityVisit: true as const, personalCar: 'q3' as const };
  const atExpo = play(active, phoneChoice('motorEvent', 0));
  const evening = play(atExpo, home, wait, wait);
  const booked = reload(play(evening, phoneChoice('bookDrive')));
  const drive = reload(play(booked, phoneChoice('attend', booked.phone!.meeting!.id)));
  expect(drive.phone?.lastDrive).toEqual({ day: drive.calendar.day, car: 'q3' });
  const market = play(drive, { type: 'navigate', room: 'market' });
  const sold = reload(play(market, { type: 'sellVehicle', target: { category: 'personal', model: 'q3' } }));
  expect(getView(sold).phone.conversations.some(c => c.channel === 'antique')).toBe(true);
  expect(sold.personalCar).toBeUndefined();
  expect(sold.phone?.lastDrive).toEqual(drive.phone?.lastDrive);
});

it('выигрывает все три гаража по очереди, оплачивает каждый и тратит один выезд', () => {
  const fundedState = funded(200000);
  let state = play({ ...fundedState, base: { ...fundedState.base, legacyExcess: 0 } }, auctions, enter);
  let bank = state.base.base.game.bank;
  for (let stop = 1; stop <= 3; stop++) {
    for (let tick = 0; tick < 1000 && state.base.base.game.phase === 'inspection'; tick++) {
      state = play(state, { type: getView(state).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
    }
    const game = state.base.base.game;
    if (game.phase !== 'reveal') throw new Error('Ожидалась покупка');
    bank -= game.purchasePrice;
    expect(game.bank).toBe(bank);
    expect(state.calendar.period).toBe('morning');
    state = reload(play(state, { type: 'advanceTour' }));
  }
  expect(state.parkedLots).toHaveLength(2);
  for (let number = 1; number <= 3; number++) {
    const lot = state.base.base.game;
    if (lot.phase !== 'reveal') throw Error(lot.phase);
    expect(lot.lotNumber).toBe(number);
    for (const box of lot.lot.boxes) state = play(state, { type: 'openBox', boxId: box.id });
    const cargo = getView(state).screen;
    if (cargo.phase !== 'cargo') throw Error(cargo.phase);
    for (const item of cargo.items) {
      if (number === 1 && item.id === 'tool') {
        state = play(state, { type: 'toggleCargo', itemId: item.id });
      } else {
        state = play(state, { type: 'instantSale', itemId: item.id });
      }
    }
    if (number === 2) {
      expect(cargo.car.used).toBeGreaterThan(0);
      const earlier = cargo.items.find(item => item.id === 'owned-1-tool');
      expect(earlier?.selected).toBe(true);
      expect(send(state, { type: 'instantSale', itemId: 'owned-1-tool' })).toBe(state);
    }
    state = reload(play(state, { type: 'finishCargo', leaveRemaining: false }));
  }
  expect(state.parkedLots).toHaveLength(0);
  expect(state.base.base.game.phase).toBe('hub');
  expect(state.calendar.period).toBe('afternoon');
});

it('продажа антиквару по знакомству проходит один раз и сохраняет выручку', () => {
  const state = funded(1600000, 40);
  const item: OwnedItem = { ...state.base.items[0]!, id: 'antique-test', name: 'Морской секстант', condition: 'good',
    value: 40000, size: 1, estimate: { min: 26000, max: 77000 } };
  const profile = { ...state, personalCar: 'cayenne' as const, cityVisit: true as const };
  const event = play(profile, phoneChoice('motorEvent', 1));
  // Delivery from a later auction supplies a matching lot.
  const stocked = { ...event, base: { ...event.base, items: [...event.base.items, item] } };
  const offered = play(stocked, auctions);
  const order = getView(offered).phone.conversations.find(c => c.channel === 'antique')?.offer;
  expect(order?.price).toBe(52000);
  const sale = { type: 'phone', choice: 'specialSale', channel: 'antique', itemId: item.id } as const;
  const sold = reload(play(offered, sale));
  expect(sold.base.base.game.bank).toBe(offered.base.base.game.bank + 52000);
  expect(send(sold, sale)).toBe(sold);
});

it('продолжает открытый гараж версии 13 и оставляет исходный снимок v10', () => {
  const state = funded(90000, 25);
  const auction = play({ ...state, base: { ...state.base, legacyExcess: 0 } }, auctions, enter);
  const game = auction.base.base.game;
  if (game.phase !== 'inspection') throw Error(game.phase);
  const lot = stage13Economy.lot(game.tier, game.lotSeed ?? 0, game.lotNumber);
  const old: Stage7State = { ...auction, base: { ...auction.base, lotEdition: 13, base: {
    ...auction.base.base, relationshipOpen: false, game: { ...game, lot, activeOpponentIds: lot.opponents.map(bidder => bidder.id) },
  } } };
  const storage = memory();
  const raw = JSON.stringify({ version: 10, state: old });
  storage.setItem(SAVE_KEY, raw);
  const restored = load(storage);
  if (restored.kind !== 'loaded') throw new Error(restored.kind);
  expect(restored.state.base.base.game).toEqual(old.base.base.game);
  const next = play(restored.state, pass, homeFromLot, auctions, enter);
  expect(next.base.lotEdition).toBe(21);
  expect(save(storage, next).ok).toBe(true);
  expect(storage.getItem(SAVE_KEY + '.before-v11')).toBe(raw);
});

it('фиксирует цену моментальной продажи и учитывает выручку в квитанции', () => {
  let bought = buy(play(reload(funded(200000)), auctions));
  const initial = getView(bought).screen;
  if (initial.phase !== 'cargo') throw Error(initial.phase);
  const hidden = bought.base.base.game;
  if (hidden.phase !== 'reveal') throw Error(hidden.phase);
  const toolId = hidden.lot.boxes[0]!.contents[0]!.id;
  expect(send(bought, { type: 'instantSale', itemId: toolId })).toBe(bought);
  bought = play(bought, { type: 'openBox', boxId: hidden.lot.boxes[0]!.id });
  const cargo = getView(bought).screen;
  if (cargo.phase !== 'cargo') throw Error(cargo.phase);
  let revenue = 0;
  for (const item of cargo.items) {
    const command = { type: 'instantSale', itemId: item.id, expectedRevision: revision(bought) } as const;
    const payout = item.instantPrice!;
    expect(payout).toBeGreaterThanOrEqual(Math.floor(item.estimate.max * 0.2));
    expect(payout).toBeLessThanOrEqual(Math.floor(item.estimate.max * 0.3));
    const loaded = reload(play(bought, { type: 'toggleCargo', itemId: item.id }));
    expect(getView(loaded).screen).toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ id: item.id, selected: true, instantPrice: payout }),
    ]) });
    expect(applyCommand(loaded, command)).toBe(loaded);
    bought = reload(play(loaded, { type: 'instantSale', itemId: item.id }));
    expect(bought.base.cargo).not.toContain(item.id);
    expect(applyCommand(bought, command)).toBe(bought);
    expect(send(bought, command)).toBe(bought);
    revenue += payout;
    expect(getView(bought).screen).toMatchObject({ bank: initial.bank + revenue, revenue });
  }
  expect(getView(bought).screen).toMatchObject({ items: [] });
  const done = reload(play(bought, { type: 'finishCargo', leaveRemaining: false }));
  expect(done.base.lastDeal?.receipt).toMatchObject({ revenue, profit: revenue - initial.purchasePrice });
});

it('сохраняет выручку от старой моментальной продажи в открытом лоте', () => {
  const state = buy(play(reload(funded(6000)), auctions));
  const game = state.base.base.game;
  if (game.phase !== 'reveal') throw Error(game.phase);
  const snapshot: Stage7State = { ...state, base: { ...state.base, base: { ...state.base.base, relationshipOpen: false,
    game: { ...game, bank: game.bank + 2500, instantSoldIds: ['bicycle'] },
  } } };
  const open = reload(play(reload(snapshot), { type: 'openBox', boxId: 'box' }));
  const cargo = getView(open).screen;
  if (cargo.phase !== 'cargo') throw Error(cargo.phase);
  expect(cargo.revenue).toBe(2500);
  expect(cargo.items.map(({ id }) => id)).toEqual(['tool']);
  const sold = reload(play(open, { type: 'instantSale', itemId: 'tool' }));
  expect(getView(sold).screen).toMatchObject({ revenue: 2500 + cargo.items[0]!.instantPrice! });
});

it.each([0, 1])('ширма с %i находками выглядит одинаково до удаления и открывается один раз', (count) => {
  const original = play(reload(funded(600000, 40)), auctions);
  const game = original.base.base.game;
  if (game.phase !== 'hub') throw Error(game.phase);
  let state: Stage7State | undefined;
  for (let seed = 1; seed < 200 && !state; seed++) {
    const seeded = { ...original, base: { ...original.base, base: { ...original.base.base,
      game: { ...game, offerSeeds: { ...game.offerSeeds, selected: seed } } } } };
    const candidate = play(seeded, { type: 'enterAuction', tier: 'selected' });
    const lot = candidate.base.base.game;
    if (lot.phase === 'inspection' && lot.lot.screenId &&
        lot.lot.boxes.find(box => box.id === lot.lot.screenId)?.contents.length === count) state = candidate;
  }
  if (!state) throw Error('Не найден лот с ширмой');
  const inspection = getView(state).screen;
  if (inspection.phase !== 'inspection') throw Error(inspection.phase);
  const screenId = inspection.screenId!;
  expect(inspection.visibleItems.some(item => item.id.startsWith(screenId))).toBe(false);
  for (let turn = 0; turn < 1000 && state.base.base.game.phase === 'inspection'; turn++) {
    state = play(state, { type: getView(state).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
  }
  const bought = getView(state).screen;
  if (bought.phase !== 'cargo') throw Error(bought.phase);
  expect(bought.items.some(item => item.id.startsWith(screenId))).toBe(false);
  const move = { type: 'openBox', boxId: screenId } as const;
  const opened = reload(play(state, move));
  const after = getView(opened).screen;
  if (after.phase !== 'cargo') throw Error(after.phase);
  expect(after.screenId).toBeUndefined();
  expect(after.items.filter(item => item.id.startsWith(screenId))).toHaveLength(count);
  expect(after.bank).toBe(bought.bank);
  expect(send(opened, move)).toBe(opened);
});

it('доставляет разобранный груз и продолжает серию в том же выезде', () => {
  const bought = buy(play(reload(funded(200000)), auctions));
  const loaded = play(bought, { type: 'openBox', boxId: 'box' },
    { type: 'toggleCargo', itemId: 'bicycle' }, { type: 'instantSale', itemId: 'tool' });
  expect(getView(loaded).tour?.possible).toBe(true);
  const next = reload(play(loaded, { type: 'nextGarageOnTour' }));
  expect(next.calendar.period).toBe('morning');
  expect(getView(next).tour?.stop).toBe(2);
  expect(next.base.cargo).toEqual([]);
  expect(next.base.items.some(item => item.name === 'Велосипед' && item.size === 3)).toBe(true);
});

it('уменьшает размер уже доставленной вещи в сохранении v11', () => {
  const bought = buy(play(reload(funded(200000)), auctions));
  const delivered = play(bought, { type: 'toggleCargo', itemId: 'bicycle' },
    { type: 'finishCargo', leaveRemaining: true });
  const items = delivered.base.items.map(item => item.name === 'Велосипед' ? { ...item, size: 4 } : item);
  const storage = memory();
  storage.setItem(SAVE_KEY, JSON.stringify({ version: 11, state: { ...delivered, base: { ...delivered.base, items } } }));
  const restored = load(storage);
  if (restored.kind !== 'loaded') throw Error(restored.kind);
  expect(restored.state.base.items.find(item => item.name === 'Велосипед')?.size).toBe(3);
  expect(restored.state.base.base.game.bank).toBe(delivered.base.base.game.bank);
});

it('сохраняет разговор после каждого ответа и бронирует завтрашнюю встречу один раз', () => {
  const start = play(funded(0, 8), home, neighbor, lifeChoice('leave'), leaveNeighbor);
  const ring = reload(play(start, phoneChoice('answer', getView(start).phone.call!.id)));
  expect(getView(ring).phone.score).toBe(getView(start).phone.score);
  const sceneId = String(ring.phone!.session!.id);
  const reply = (choice: PhoneChoice, target?: number) => ({...phoneChoice(choice, target), sceneId});
  const mood = reload(play(ring, reply('callMood', 2)));
  expect(send(mood, reply('callMood', 1))).toBe(mood);
  const topic = reload(play(mood, reply('callTopic', 1)));
  const booked = reload(play(topic, reply('callPlan', 1)));
  expect(booked.phone?.meeting?.day).toBe(start.calendar.day + 1);
  expect(send(booked, reply('callPlan', 0))).toBe(booked);
  expect(reload(play(booked, reply('endCall'))).phone?.session).toBeUndefined();
});

it('домашний вечер наследуется новым домом и оплачивается один раз при встрече', () => {
  const start = play(funded(500000, 8), home, neighbor, lifeChoice('talk'), leaveNeighbor, home, {type:'buyHouse', level:4});
  const view = getView(start).phone;
  expect(view.activities.filter(a => a.unlocked)).toHaveLength(8);
  expect(view.prestige).toBe(20);
  expect(send(start, phoneChoice('bookHome', 9))).toBe(start);
  const booked = reload(play(start, phoneChoice('bookHome', 7)));
  const attend = phoneChoice('attend', booked.phone!.meeting!.id);
  const done = reload(play(booked, attend));
  expect(done.base.base.game.bank).toBe(start.base.base.game.bank - 350);
  expect(done.phone?.homeHistory?.at(-1)?.activity).toBe(7);
  expect(send(done, attend)).toBe(done);
});

it('складывает бонусы дома и активной машины и сохраняет награду без смены рейтинга за покупку', async () => {
  const { cityRewardBonus } = await import('./houses');
  expect(cityRewardBonus(20,4,10)).toBe(5);
  expect(cityRewardBonus(20,4,0)).toBe(3);
  expect(cityRewardBonus(20,5,40)).toBe(12);
  const yard = reload(play(funded(390000, 18), home, {type:'buyHouse',level:4}));
  expect(yard.base.base.game.status).toBe(18);
  const visited = reload(play(yard, auctions, {type:'spend',offerId:'restaurant'}));
  expect(visited.paidVisit?.record).toMatchObject({ houseLevel:4,statusGain:5 });
});

it('ограничивает бонусные видео тремя за игровую неделю и пополняет банк', () => {
  let state = play(funded(5000), home);
  const claim = { type:'creditVideo', week:0 } as const;
  const stale = { ...claim, expectedRevision:revision(state) };
  state = reload(play(state, claim));
  expect(applyCommand(state, stale)).toBe(state);
  state = reload(play(state, claim, claim));
  expect(send(state, claim)).toBe(state);
  expect(send(state, {...claim, week:99})).toBe(state);
  const next = reload(play(reachMorning(state, 8), {...claim, week:1}));
  expect(next.videoWallet).toEqual({ coins:4000, count:1, week:1 });
  expect(next.base.base.game.bank).toBe(9000);
});

it('сохраняет поездку из приложения досуга во дворе после одной оплаты', () => {
  const yard = play(funded(450), home);
  const click = { type:'spend', offerId:'diner', expectedRevision:revision(yard) } as const;
  const paid = reload(applyCommand(yard, click));
  expect(paid.base.base.game.bank).toBe(0);
  expect(paid.paidVisit?.record.spent).toBe(450);
  expect(paid.calendar.period).toBe('afternoon');
  expect(applyCommand(paid, click)).toBe(paid);
});

it('разделяет недельный лимит монет и снятие выбранного отзыва', () => {
  const yard = play(funded(0), home);
  const review = { buyer:'Иван', item:'Лампа', stars:1 as const, text:'Не работает' };
  let current:Stage7State = {...yard,base:{...yard.base,reviews:Array.from({length:4},()=>review)}};
  for (const index of [0,1,2]) current = reload(play(current,{type:'excludeReview',index}));
  expect(send(current,{type:'excludeReview',index:3})).toBe(current);
  expect(current.base.reviews?.filter(r=>r.excluded)).toHaveLength(3);
  current = reload(play(current,{type:'creditVideo',week:0}));
  expect(current.base.base.game.bank).toBe(1000);
  const following = reload(reachMorning(current, 8));
  expect(getView(following).reviewRemaining).toBe(3);
  const removed = reload(play(following, { type: 'excludeReview', index: 3 }));
  expect(removed.reviewAllowance).toEqual({ week: 1, count: 1 });
  expect(removed.videoWallet).toEqual({ week: 0, count: 1, coins: 1000 });
});

it('выдаёт только недостающий капитал в пустом гараже без SDK', () => {
  const yard = funded(100);
  const state = reload(play({...yard,base:{...yard.base,items:[]}},auctions,enter));
  const restored = reload(play(state,{type:'recoverCapital'}));
  expect(restored.base.base.game).toMatchObject({phase:'inspection',bank:2000});
  expect(send(restored,{type:'recoverCapital'})).toBe(restored);
});

it('сохраняет пакеты по токену и отделяет оплату досуга от ставки', async () => {
  const { entitlement } = await import('./purchases');
  const yard = play(funded(0), home);
  const receipt = { productID:'coins_25000',purchaseToken:'test-coins',day:1 } as const;
  const richer = reload(play(yard,{type:'grantPurchase',receipt}));
  expect(richer.base.base.game.bank).toBe(25000);
  expect(send(richer,{type:'grantPurchase',receipt})).toBe(richer);
  const hub = play(richer,auctions);
  expect(send(hub,enter)).toBe(hub);
  const spent = reload(play(hub,{type:'spend',offerId:'diner'}));
  expect(spent.paidBalance).toBe(24550);
  const covered = reload(play(yard,{type:'grantPurchase',receipt:{...receipt,productID:'review_protection_7d'}}));
  expect(entitlement(covered.receipts!,'review_protection_7d',7)).toBe(true);
  expect(entitlement(covered.receipts!,'review_protection_7d',8)).toBe(false);
  const quiet = reload(play(yard,{type:'grantPurchase',receipt:{...receipt,productID:'remove_forced_ads'}}));
  expect(entitlement(quiet.receipts!,'remove_forced_ads',100)).toBe(true);
});

it('переносит неизрасходованные платные деньги и срок прав через новый пролог',async()=>{
  const { restartProfile,purchaseDay } = await import('./stage7-engine');
  let current = play(funded(0),home);
  for (const productID of ['coins_25000','review_protection_7d','remove_forced_ads'] as const) {
    current = play(current,{type:'grantPurchase',receipt:{productID,purchaseToken:productID,day:1}});
  }
  const reset = reload(restartProfile(reachMorning(current,4)));
  expect(purchaseDay(reset)).toBe(4);
  const garage = reload(play(reset,{type:'skipStory'}));
  expect(garage.base.base.game.bank).toBe(25000);
  expect(garage.receipts).toEqual(current.receipts);
});

it('показывает и принимает старую ставку только за заработанный банк, сохраняя платный остаток', () => {
  const start = (bank: number) => play(funded(bank), { type: 'grantPurchase',
    receipt: { productID: 'coins_25000', purchaseToken: 'legacy-bid-test', day: 1 } }, auctions, enter, { type: 'bid' });
  const insufficient = start(2999);
  const blocked = getView(insufficient).screen;
  expect(blocked).toMatchObject({ phase: 'bidding', nextBidAmount: 3000 });
  if (blocked.phase !== 'bidding') throw Error('Expected legacy bidding');
  expect(blocked.allowedActions).not.toContain('bid');
  expect(send(insufficient, { type: 'bid' })).toBe(insufficient);
  const won = play(start(3000), { type: 'bid' });
  expect(won.base.base.game).toMatchObject({ phase: 'reveal', bank: 25_000, purchasePrice: 3000 });
  expect(won.paidBalance).toBe(25_000);
});

it('одобрённая защита исключает только новый отрицательный отзыв и сохраняет старый', () => {
  const earlier = { buyer: 'Покупатель', item: 'Лампа', stars: 2 as const, text: 'Товар сломался вскоре после покупки.' };
  for (let seed = 1; seed <= 128; seed++) {
    const yard = play(migrateStage5(newStage5(Math.imul(seed, 0x9e3779b9) >>> 0)), { type: 'skipStory' });
    const state = play({ ...yard, base: { ...yard.base, reviews: [earlier] } },
      { type: 'grantPurchase', receipt: { productID: 'review_protection_7d', purchaseToken: 'protect-new', day: 1 } },
      { type: 'navigate', room: 'market' }, { type: 'publish', itemId: 'home-lamp', price: 750 },
      { type: 'navigate', room: 'inbox' });
    const listing = state.base.listings[0]!;
    const sale = { type: 'acceptOffer', listingId: listing.id, offerId: marketOffers(listing)[0]!.id } as const;
    const without = play({ ...state, receipts: [] }, sale).base.reviews?.at(-1);
    if (!without || without.stars > 3) continue;
    expect(reload(play(state, sale)).base.reviews).toEqual([earlier, { ...without, excluded: true }]);
    return;
  }
  throw Error('Expected a seeded negative review');
});


it.each(['selected', 'antique'] as const)('проводит находку %s через покупку, вскрытие и квитанцию', tier => {
  const hub = play(reload(funded(500000, 30)), auctions);
  const inspection = reload(play(hub, { type: 'enterAuction', tier }));
  const initialGame = inspection.base.base.game;
  if (initialGame.phase !== 'inspection') throw Error(initialGame.phase);
  expect(inspection.base.lotEdition).toBe(21);
  const box = initialGame.lot.boxes.at(-1)!;
  const item = box.contents[0]!;
  expect(JSON.stringify(getView(inspection))).not.toContain(item.id);
  let bought = inspection;
  for (let turn = 0; turn < 1000 && bought.base.base.game.phase !== 'reveal'; turn++) {
    bought = play(bought, { type: getView(bought).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
  }
  bought = reload(bought);
  const closed = getView(bought).screen;
  if (closed.phase !== 'cargo') throw Error(closed.phase);
  expect(send(bought, { type: 'instantSale', itemId: item.id })).toBe(bought);
  expect(closed.bank).toBe(500000 - closed.purchasePrice);
  const open = reload(play(bought, { type: 'openBox', boxId: box.id }));
  expect(send(open, { type: 'openBox', boxId: box.id })).toBe(open);
  const cargo = getView(open).screen;
  if (cargo.phase !== 'cargo') throw Error(cargo.phase);
  const find = cargo.items.find(candidate => candidate.id === item.id)!;
  expect(find).toMatchObject({ name: item.name, size: 1 });
  const sell = { type: 'instantSale', itemId: item.id } as const;
  const sold = reload(play(open, sell));
  expect(send(sold, sell)).toBe(sold);
  expect(getView(sold).screen.bank).toBe(closed.bank + find.instantPrice!);
  const final = reload(play(sold, { type: 'finishCargo', leaveRemaining: true }));
  expect(final.base.lastDeal?.receipt).toMatchObject({
    revenue: find.instantPrice, profit: find.instantPrice! - closed.purchasePrice,
  });
});

it.each([[19, stage19Economy], [20, stage20Economy]] as const)(
  'загружает активный лот редакции %i после обновления', (edition, economy) => {
    const hub = play(reload(funded(50000, 30)), auctions);
    const entered = play(hub, { type: 'enterAuction', tier: 'selected' });
    const game = entered.base.base.game;
    if (game.phase !== 'inspection' || game.lotSeed === null) throw Error(game.phase);
    const lot = economy.lot(game.tier, game.lotSeed, game.lotNumber);
    const historical: Stage7State = {
      ...entered, base: { ...entered.base, lotEdition: edition, base: {
        ...entered.base.base, relationshipOpen: false, game: { ...game, lot },
      } },
    };
    expect(reload(historical).base.base.game).toEqual(historical.base.base.game);
  },
);


it('lets the Yandex profile win with purchased funds and preserves the receipt after reloading', () => {
  const receipt = { productID: 'coins_25000', purchaseToken: 'yandex-auction-balance', day: 1 } as const;
  const fresh = newGame(64);
  const starterProfile = funded(1650);
  const hub = reload(play({ ...starterProfile, base: { ...starterProfile.base, lotEdition: fresh.base.lotEdition } },
    { type: 'grantPurchase', receipt }, auctions));
  const storage = memory();
  const act = (state: Stage7State, action: Action) => {
    const result = applySavedCommand(storage, state, { ...action, expectedRevision: revision(state) }, true, true);
    expect(result.kind, action.type).toBe('saved');
    if (result.kind !== 'saved') throw Error(result.kind);
    return result.state;
  };

  expect(send(hub, enter)).toBe(hub);
  expect(getView(hub, true, true).auctionBank).toBe(26650);
  const atAuction = act(hub, enter);
  let current = atAuction;
  for (let turn = 0; turn < 80 && current.base.base.game.phase === 'inspection'; turn++) {
    current = act(current, { type: getView(current, true, true).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
  }
  const game = current.base.base.game;
  if (game.phase !== 'reveal') throw Error(game.phase);
  expect(game.purchasePrice).toBeGreaterThan(1650);
  expect(game.bank).toBe(26650 - game.purchasePrice);
  const restored = reload(current);
  expect(restored.paidBalance).toBe(25000 - game.purchasePrice);
  expect(restored.receipts).toEqual([receipt]);
  expect(getView(restored, true, true).tour?.possible).toBe(true);
  const next = reload(act(restored, { type: 'advanceTour' }));
  expect(next.base.base.game.phase).toBe('inspection');
  expect(next.paidBalance).toBe(restored.paidBalance);
});

it('does not recover capital when a Yandex player can afford the opening bid from the full bank', () => {
  const empty = funded(100);
  const hub = play({ ...empty, base: { ...empty.base, items: [] } }, { type: 'grantPurchase',
    receipt: { productID: 'coins_25000', purchaseToken: 'yandex-capital', day: 1 } }, auctions);
  const command = { type: 'recoverCapital', expectedRevision: revision(hub) } as const;
  expect(getView(hub, true, true).grantAvailableInShop).toBe(false);
  expect(applyCommand(hub, command, true, true)).toBe(hub);
  expect(send(hub, command)).not.toBe(hub);
});


it('combines three lots in a 16-slot RAM and delivers each selected find once to a 32-slot garage', () => {
  const opening = play(newGame(64), { type: 'skipStory' });
  const start = { ...opening, base: { ...opening.base, base: { ...opening.base.base,
    game: { ...opening.base.base.game, bank: 12_000_000, status: 60 } } } } as Stage7State;
  const afterTutorial = play(start, auctions, enter, pass, homeFromLot);
  const estate = play(reachMorning(afterTutorial, 2), { type: 'buyHouse', level: 5 },
    { type: 'buyVehicle', target: { category: 'work', model: 'heavy' }, tradeIn: false },
    { type: 'buyVehicle', target: { category: 'trailers', model: 2 }, tradeIn: false });
  expect(getView(estate).vehicle).toMatchObject({ model: 'heavy', capacity: 16 });
  expect(getView(estate).screen).toMatchObject({ phase: 'home', garage: { limit: 32 } });

  let state = play(estate, auctions, { type: 'enterAuction', tier: 'antique' });
  for (let stop = 1; stop <= 3; stop++) {
    for (let tick = 0; tick < 200 && state.base.base.game.phase === 'inspection'; tick++) {
      state = play(state, { type: getView(state).auction?.leader === 'player' ? 'auctionTick' : 'bid' });
    }
    expect(state.base.base.game.phase).toBe('reveal');
    state = reload(play(state, { type: 'advanceTour' }));
  }
  expect(state.parkedLots).toHaveLength(2);
  const initialIds = estate.base.items.map(item => item.id);
  const picked: string[] = [];
  let carried = 0;
  let rejected = false;
  for (let stop = 1; stop <= 3; stop++) {
    const lot = state.base.base.game;
    if (lot.phase !== 'reveal') throw Error(lot.phase);
    for (const box of lot.lot.boxes) state = play(state, { type: 'openBox', boxId: box.id });
    const view = getView(state).screen;
    if (view.phase !== 'cargo') throw Error(view.phase);
    expect(view.car).toMatchObject({ used: carried, limit: 16 });
    const firstItem = picked.length;
    const target = [6, 11, 16][stop - 1]!;
    for (const item of view.items.filter(item => !item.selected).sort((a, b) => b.size - a.size)) {
      if (carried + item.size <= target) {
        state = play(state, { type: 'toggleCargo', itemId: item.id });
        picked.push(`owned-${lot.lotNumber}-${item.id}`);
        carried += item.size;
      } else if (carried + item.size > 16) {
        expect(send(state, { type: 'toggleCargo', itemId: item.id })).toBe(state);
        rejected = true;
      }
    }
    expect(picked.length).toBeGreaterThan(firstItem);
    const loaded = getView(state).screen;
    expect(loaded).toMatchObject({ phase: 'cargo', car: { used: carried, limit: 16 } });
    state = reload(play(state, { type: 'finishCargo', leaveRemaining: true }));
  }
  expect(carried).toBe(16);
  expect(rejected).toBe(true);
  expect(state.calendar.period).toBe('afternoon');
  const garage = reload(state);
  expect(getView(garage).screen).toMatchObject({ phase: 'garage', garage: { limit: 32 } });
  expect(garage.base.items.map(item => item.id).sort()).toEqual([...initialIds, ...picked].sort());
});
