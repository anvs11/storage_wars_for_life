import { carBenefits, motorEvents, personalCars } from './personal-cars';
import type { Stage7State } from './stage7-engine';
import { initialLife, isTurntable, lifeStats, weekOf } from './life';
import { finishOuting, outingAvailable } from './stage7-calendar';
import { economyFor, settleSales, updateStage5 } from './stage5-engine';
import { applySpending } from './stage3-engine';
import { phoneTopics } from './phone-dialogue';
import type { PhoneTopic } from './phone-dialogue';

import scenes from './social-scenes.json';
import { homeActivities, housePrestige, houseLevel } from './houses';
export const sceneById = new Map(scenes.map(scene => [scene.id, scene]));
const endings = {
  intro: ['Рада, что мы познакомились ближе.', 'Буду ждать следующего разговора.'],
  daily: ['С тобой и обычный день интереснее.', 'Договорились, до вечера.'],
  date: ['Приятно вместе выбирать, куда пойти.', 'Давай сверимся с календарём позже.'],
  conflict: ['Спасибо, что выслушал меня до конца.', 'Хорошо, дадим друг другу время.'],
  event: ['Буду рада узнать, что у тебя получится дальше.', 'Отдыхай. Сегодня и правда был длинный день.'],
  future: ['Хорошо, что мы можем об этом говорить.', 'Не будем торопиться.'],
  antique: ['Хорошо. Для оценки буду ждать подробностей о находке.', 'Если найдёте что-то необычное, пишите.'],
  tools: ['Договорились. Когда будет комплект, обсудим условия.', 'Хорошо, вернёмся к осмотру позже.'],
  premium: ['Благодарю. Обсудим предложение, когда вещь будет в наличии.', 'Останемся на связи.'],
} as const;
export const closingChoices = ['Спасибо за разговор.', 'Вернёмся к этому позже.'] as const;
function closingLine(group: string, index?: number) {
  return index === undefined ? undefined : endings[group as keyof typeof endings]?.[index];
}
export type Channel = 'neighbor' | 'antique' | 'tools' | 'premium';
interface Reply { closing?: number; viaCall?: true; revision?: number; scene: string; answer: number; day: number; context?: string }
type Scores = Record<typeof lifeStats[number], number>;
type Meeting = 'walk' | 'cinema' | 'drive';
export const contactStatus = 45;
export const orderBudget = 18000;
export const phoneChoices = ['relationshipLater', 'stayFriends', 'finishScene', 'callTopic', 'callMood', 'callPlan', 'endCall', 'bookHome','bookDrive', 'motorEvent', 'read', 'reply', 'text', 'answer', 'skipCall', 'callBackLater', 'declineCall', 'call',
  'bookWalk', 'bookCinema', 'attend', 'reschedule', 'cancel', 'apologize', 'friendship', 'mutual', 'commit', 'introduce', 'sell', 'pickUpHouse', 'inviteHome', 'declineHome', 'laterHome', 'visitHome', 'sceneReply', 'specialSale', 'declineSpecial'] as const;
export type PhoneChoice = typeof phoneChoices[number];
export interface PhoneCommand {
  readonly type: 'phone';
  readonly choice: PhoneChoice;
  readonly target?: number;
  readonly sceneId?: string;
  readonly channel?: Channel;
  readonly itemId?: string;
  readonly expectedRevision: number;
}

interface Message {
  readonly id: number;
  readonly topic: PhoneTopic;
  readonly variant: number;
  readonly day: number;
  readonly choice?: PhoneChoice;
}
interface Call {
  readonly id: number;
  readonly due: number | null;
  readonly promised?: true;
  readonly hidden?: true;
}
export interface PhoneState {
  readonly session?: { id: number; mood?: number; scene?: string; context?: string; answer?: number; plan?: number; promised: boolean };
  readonly homeHistory?: readonly { activity: number; day: number; listened?: true }[];
  readonly relationshipLog?: readonly { day: number; revision: number; choice: 'commit' | 'mutual' | 'friendship' | 'relationshipLater' | 'stayFriends' }[];
  readonly motorVisits?: readonly number[];
  readonly lastDrive?: { day: number; car: typeof personalCars[number]['id'] };
  readonly replies?: readonly Reply[];
  readonly news?: readonly string[];
  readonly specialOrders?: Partial<Record<'antique' | 'tools', { ids: string[]; prices: number[]; due: number }>>;
  readonly specialistDay?: Partial<Record<'antique' | 'tools', number>>;
  readonly homeInvitationDay?: number;
  readonly houseVisit?: 'missed' | 'ring' | 'talk' | 'invited' | 'visited' | 'declined' | 'later';
  readonly scores: Scores;
  readonly consent: 'friends' | 'mutual' | 'close';
  readonly milestone: boolean;
  readonly messages: readonly Message[];
  readonly read: number;
  readonly call?: Call;
  readonly meeting?: { readonly id: number; readonly kind: Meeting | 'home'; readonly activity?: number; readonly day: number; readonly moved?: true };
  readonly order?: { readonly id: number; readonly itemId: string; readonly itemName: string; readonly price: number; readonly due: number };
  readonly contact?: true;
  readonly orderWeek?: number;
  readonly callDay?: number;
  readonly talkDay?: number;
  readonly meetDay?: number;
  readonly penaltyDay?: number;
  readonly socialMeeting?: true;
  readonly conflict?: true;
}

export function initialPhone(state: Stage7State): PhoneState {
  const step = state.base.base.relationshipStep;
  const life = state.life ?? initialLife(step);
  return {
    scores: {
      trust: 30 + 14 * life.trust, interest: 30 + 14 * life.interest,
      reliability: 30 + 14 * life.reliability, memories: 30 + 14 * life.memories,
    },
    consent: step === 'movedIn' ? 'close' : 'friends', milestone: step === 'movedIn', messages: [], read: 0,
    ...(life.recommendedWeek !== undefined ? { contact: true } : {}),
  };
}

export const phoneFor = (state: Stage7State): PhoneState => state.phone ?? initialPhone(state);
const weightedScore = ({ trust, interest, reliability, memories }: Scores) => 35 * trust + 25 * interest + 25 * reliability + 15 * memories;
export const relationshipScore = (phone: PhoneState) => Math.floor(weightedScore(phone.scores) / 100);
export function relationshipTier(phone: PhoneState): string {
  const score = weightedScore(phone.scores);
  if (score < 2500) return 'Охлаждение';
  if (score >= 8000 && phone.consent === 'close' && phone.milestone) return 'Близкие отношения';
  if (score >= 5000 && phone.consent !== 'friends') return 'Взаимная симпатия';
  return 'Дружба';
}

export function phoneAvailable(state: Stage7State): boolean {
  return state.base.opening === null && state.base.base.game.phase === 'hub' &&
    !state.base.base.relationshipOpen && state.calendar.period !== 'night' && !state.paidVisit?.open;
}

function change(phone: PhoneState, effect: Partial<Scores>): PhoneState {
  const scores = { ...phone.scores };
  for (const key of lifeStats) scores[key] = Math.max(0, Math.min(100, scores[key] + (effect[key] ?? 0)));
  return { ...phone, scores };
}

function addMessage(phone: PhoneState, topic: PhoneTopic, id: number, day: number, choice?: PhoneChoice): PhoneState {
  return { ...phone, messages: [...phone.messages.slice(-23), {
    id, topic, day, variant: (id + day) % phoneTopics[topic].length, ...(choice ? { choice } : {}),
  }] };
}

function penalize(phone: PhoneState, day: number): PhoneState {
  return phone.penaltyDay === day ? phone : {
    ...change(phone, { trust: -8, reliability: -12, interest: -3 }), penaltyDay: day, conflict: true,
  };
}

function suitableItem(state: Stage7State, id?: string) {
  return state.base.items.find(item => (id === undefined || item.id === id) && isTurntable(item) &&
    item.condition === 'good' && state.life?.displayId !== item.id && state.life?.promise?.itemId !== item.id &&
    Math.round(item.value * 1.15) > 0 && Math.round(item.value * 1.15) <= orderBudget);
}

function contactAvailable(state: Stage7State, phone: PhoneState): boolean {
  return state.base.base.game.status >= contactStatus || relationshipTier(phone) === 'Близкие отношения';
}

function hasMotorContact(phone: PhoneState, channel: Channel): boolean {
  return phone.motorVisits?.some(index => motorEvents[index]?.contact === channel) ?? false;
}

function conversations(state: Stage7State, phone: PhoneState, known: boolean) {
  const game = state.base.base.game;
  const level = houseLevel(state.base.house, state.base.workshop, game.assets.includes('home'));
  const history = phone.replies ?? [];
  const channels: Channel[] = [];
  if (known) channels.push('neighbor');
  if (level >= 2 || hasMotorContact(phone, 'antique')) channels.push('antique');
  if (level >= 3 || hasMotorContact(phone, 'tools')) channels.push('tools');
  if (phone.contact) channels.push('premium');
  return channels.map(channel => {
    const eligible = channel !== 'neighbor' ? [channel] : [
      ...(phone.conflict ? ['conflict'] : []), ...(phone.news?.length ? ['event'] : []),
      ...(phone.consent !== 'friends' ? ['future'] : []), 'intro', 'daily', 'date'];
    const last = history.filter(entry => {
      const group = sceneById.get(entry.scene)?.group;
      return channel === 'neighbor' ? !['antique','tools','premium'].includes(group ?? '') : group === channel;
    }).at(-1);
    const fresh = scenes.filter(scene => eligible.includes(scene.group) && !history.some(r => r.scene === scene.id));
    const urgent = fresh.filter(scene => scene.group === 'conflict' || scene.group === 'event');
    const repeatable = channel === 'neighbor' ? scenes.filter(s => s.group === 'daily' && history.some(r =>
      r.scene === s.id && state.calendar.day - r.day >= 7)) : [];
    const pool = urgent.length ? urgent : fresh.length ? fresh : repeatable;
    const scene = pool[(state.calendar.day - 1) % Math.max(1, pool.length)];
    return { channel, scene: last?.day === state.calendar.day || channel === 'neighbor' && phone.talkDay === state.calendar.day ? undefined : scene, last,
      context: scene?.group === 'event' ? phone.news?.[0] : undefined };
  });
}
function specialistOffer(state: Stage7State, channel: 'tools' | 'antique') {
  const pattern = channel === 'tools' ? /дрель|тиски|радио|колонка|ключ|рубанок|усилитель|уровень/i : /ваза|керамика|сервиз|часы|подсвечник|кольцо|ожерелье|серьги|бинокль|фотоаппарат|фотокамера|звонок портье|секстант|музыкальная шкатулка|бронзовая цапля/i;
  const items = state.base.items.filter(i => pattern.test(i.name) && i.condition === 'good' &&
    !state.base.listings.some(l => l.itemId === i.id) && i.id !== state.life?.promise?.itemId && i.id !== state.life?.displayId);
  return items.filter(i => i.value > 0).slice(0, channel === 'tools' ? 2 : 1);
}
function specialistQuote(channel: 'antique' | 'tools', phone: PhoneState, value: number): number {
  const collectors = channel === 'antique' && phone.motorVisits?.includes(1) && value >= 15000;
  return Math.round(value * (collectors ? 1.3 : 1.2));
}

function refreshOrders(state: Stage7State, phone: PhoneState): PhoneState {
  const day = state.calendar.day;
  const level = houseLevel(state.base.house, state.base.workshop, state.base.base.game.assets.includes('home'));
  for (const channel of ['antique', 'tools'] as const) {
    if (level < (channel === 'tools' ? 3 : 2) && !hasMotorContact(phone, channel)) continue;
    const order = phone.specialOrders?.[channel];
    const candidates = specialistOffer(state, channel);
    if (order) {
      const valid = order.ids.every((id, index) => candidates.some(i => i.id === id && (Math.round(i.value * 1.2) === order.prices[index] || specialistQuote(channel, phone, i.value) === order.prices[index])));
      if (order.due >= day && valid) continue;
      const orders = { ...phone.specialOrders };
      delete orders[channel];
      phone = { ...phone, specialOrders: orders, specialistDay: { ...phone.specialistDay, [channel]: day } };
    }
    if (day - (phone.specialistDay?.[channel] ?? -3) < 3 || !candidates.length) continue;
    phone = { ...phone, specialOrders: { ...phone.specialOrders, [channel]: {
      ids: candidates.map(i => i.id), prices: candidates.map(i => specialistQuote(channel, phone, i.value)), due: day + 2,
    } } };
  }
  return phone;
}
export function phoneView(state: Stage7State) {
  const phone = phoneFor(state);
  const { game, relationshipStep } = state.base.base;
  const { day, period } = state.calendar;
  const known = relationshipStep !== 'unmet';
  const latest = phone.messages.at(-1);
  const score = weightedScore(phone.scores);
  const cinemaPrice = economyFor(state.base).offerPrice('cinema');
  const level = houseLevel(state.base.house, state.base.workshop, game.assets.includes('home'));
  const deferred = phone.relationshipLog?.at(-1);
  const paused = deferred?.day === day && (deferred.choice === 'relationshipLater' || deferred.choice === 'stayFriends');
  const rated = state.base.reviews?.filter(r=>!r.excluded) ?? [];
  const activities = homeActivities.map((activity, index) => ({ ...activity, index, unlocked: activity.level <= level,
    ready: activity.cost <= game.bank && !phone.homeHistory?.some(entry => entry.activity === index && day - entry.day < 3) }));
  function baseHomeReady() {
    const activity = activities.find(a => a.index === phone.meeting?.activity);
    return state.base.room === 'home' && !!activity?.unlocked && activity.ready && outingAvailable(period) && !phone.conflict;
  }
  const dateScene = phone.session?.answer === 0 ? phone.session.scene : undefined;
  const invitation = dateScene === 'date-02' ? { kind:'cinema' as const, title:'Сходим в кино?', allowed: game.bank >= cinemaPrice && game.status >= 8 && outingAvailable(period) }
    : { kind:'walk' as const, title:'Может, выйдем прогуляться?', allowed:true };
  return {
    invitation, callScene: phone.session?.scene ? sceneById.get(phone.session.scene) : undefined,
    session: phone.session, activities, homeHistory: phone.homeHistory ?? [], relationshipLog: phone.relationshipLog ?? [],
    prestige: housePrestige[level] + (state.personalCar ? carBenefits[state.personalCar].prestige : 0),
    lastDrive: phone.lastDrive,
    canDrive: !!state.personalCar && period === 'evening',
    motorEvents: motorEvents.map((event, index) => ({ ...event, index,
      visited: !!phone.motorVisits?.includes(index),
      unlocked: personalCars.findIndex(c => c.id === state.personalCar) >= personalCars.findIndex(c => c.id === event.car),
      affordable: game.bank >= event.fee && outingAvailable(period) })),
    conversations: conversations(state, phone, known).map(entry => {
      const channel = entry.channel;
      const order = channel === 'antique' || channel === 'tools' ? phone.specialOrders?.[channel] : undefined;
      const offer = order && order.due >= day ? { itemId: order.ids[0]!, name: order.ids.map(id => state.base.items.find(i => i.id === id)?.name).join(' + '),
        price: order.prices.reduce((a,b) => a + b, 0), due: order.due } : undefined;
      return { ...entry, offer,
        canFinish: entry.last?.day === day && !entry.last.viaCall && entry.last.answer !== 2 && entry.last.closing === undefined,
        closing: entry.last && closingLine(sceneById.get(entry.last.scene)!.group, entry.last.closing),
        reaction: entry.last && sceneById.get(entry.last.scene)?.reactions[entry.last.answer],
        previous: entry.last && sceneById.get(entry.last.scene)?.answers[entry.last.answer] };
    }),
    houseVisit: phone.houseVisit, available: phoneAvailable(state), known, canMeetNeighbor: game.status >= 8,
    score: relationshipScore(phone), tier: relationshipTier(phone), status: game.status,
    sellerRating: rated.length
      ? (rated.reduce((sum, { stars }) => sum + stars, 0) / rated.length).toFixed(1).replace('.', ',') : null,
    neighborHistory: (phone.replies ?? []).flatMap(reply => {
      const scene = sceneById.get(reply.scene);
      if (!scene || reply.viaCall || ['antique', 'tools', 'premium'].includes(scene.group)) return [];
      return [{ day: reply.day, revision: reply.revision ?? 0,
        prompt: [reply.context, scene.line].filter(Boolean).join(' '),
        answer: scene.answers[reply.answer]!,
        closing: closingLine(scene.group, reply.closing), reaction: scene.reactions[reply.answer]! }];
    }),
    messages: phone.messages.map(message => ({ ...message, text: phoneTopics[message.topic][message.variant]! })),
    unread: phone.messages.filter(({ id }) => id > phone.read).length,
    canReply: known && Boolean(latest && !latest.choice && latest.day === day) && phone.talkDay !== day && !phone.conflict,
    canText: known && phone.talkDay !== day && !phone.conflict, canAnswer: !phone.session && phone.talkDay !== day, canCall: !phone.session && known && phone.talkDay !== day && !phone.conflict,
    call: phone.call ? { ...phone.call, text: phoneTopics.call[phone.call.id % phoneTopics.call.length]! } : undefined,
    meeting: phone.meeting, canBook: known && !phone.conflict && score >= 2500 && !phone.meeting &&
      phone.meetDay !== day && day < Number.MAX_SAFE_INTEGER,
    cinemaPrice, canCinema: game.bank >= cinemaPrice && game.status >= 8 && outingAvailable(period),
    canAttend: Boolean(phone.meeting && phone.meeting.day === day &&
      (phone.meeting.kind === 'home' ? baseHomeReady() : phone.meeting.kind === 'walk' || (phone.meeting.kind === 'drive' ? !!state.personalCar && period === 'evening' : game.bank >= cinemaPrice && game.status >= 8 && outingAvailable(period)))),
    conflict: phone.conflict === true, canFriendship: phone.consent !== 'friends',
    canMutual: !paused && phone.consent === 'friends' && score >= 5000 && !phone.conflict,
    canCommit: !paused && phone.consent === 'mutual' && phone.milestone && score >= 8000 && !phone.conflict,
    contact: phone.contact === true, canIntroduce: !phone.contact && contactAvailable(state, phone),
    order: phone.order, canSell: Boolean(phone.order && day <= phone.order.due && suitableItem(state, phone.order.itemId)),
  };
}

export function applyPhone(state: Stage7State, command: PhoneCommand): Stage7State {
  if (!phoneAvailable(state)) return state;
  const { day, period } = state.calendar;
  const { base } = state;
  const { game } = base.base;
  if (game.phase !== 'hub') return state;
  const view = phoneView(state);
  const phone = phoneFor(state);
  const id = game.revision + 1;
  const topic = view.conversations.find(c => c.channel === 'neighbor');
  function startCall(promised: boolean) {
    return { id, promised, ...(topic?.scene ? { scene: topic.scene.id } : {}), ...(topic?.context ? { context: topic.context } : {}) };
  }
  let next: PhoneState;
  switch (command.choice) {
    case 'bookHome': {
      const activity = view.activities.find(a => a.index === command.target);
      if (!view.canBook || !activity?.unlocked || !activity.ready || !outingAvailable(period)) return state;
      next = { ...phone, meeting: { id, kind: 'home', activity: activity.index, day } };
      break;
    }
    case 'callTopic': {
      const session = phone.session;
      const scene = session?.scene && sceneById.get(session.scene);
      const answer = command.target;
      if (!session || !scene || session.mood === undefined || session.answer !== undefined ||
        command.sceneId !== String(session.id) || answer === undefined || ![0,1,2].includes(answer)) return state;
      next = { ...phone, session: { ...session, answer },
        ...(scene.group === 'event' && phone.news?.[0] === session.context ? { news: phone.news?.slice(1) ?? [] } : {}),
        replies: [...(phone.replies ?? []).filter(r => r.scene !== scene.id), { revision: id, scene: scene.id, day, answer,
          ...(session.context ? {context: session.context} : {}), viaCall: true }] };
      break;
    }
    case 'callMood':
    case 'callPlan':
    case 'endCall': {
      const session = phone.session;
      if (!session || command.sceneId !== String(session.id)) return state;
      const answer = command.target;
      if (command.choice === 'endCall') {
        const { session: _closed, ...rest } = phone;
        next = rest;
      } else {
        if (answer === undefined || ![0, 1, 2].includes(answer)) return state;
        if (command.choice === 'callMood') {
          if (session.mood !== undefined) return state;
          next = { ...change(phone, { [answer === 0 ? 'interest' : 'trust']: 4, reliability: session.promised ? 9 : 0 }),
            talkDay: day, session: { ...session, mood: answer } };
        } else {
          if (session.mood === undefined || session.plan !== undefined || session.scene && session.answer === undefined || answer < 2 && !phone.meeting && (!view.canBook || !view.invitation.allowed)) return state;
          next = { ...phone, session: { ...session, plan: answer }, ...(answer < 2 && !phone.meeting
            ? { meeting: { id, kind: view.invitation.kind, day: day + answer } as const } : {}) };
        }
      }
      break;
    }
    case 'declineSpecial':
    case 'specialSale': {
      const channel = command.channel;
      if (channel !== 'antique' && channel !== 'tools') return state;
      const order = phone.specialOrders?.[channel];
      if (!order || order.due < day || command.itemId !== order.ids[0]) return state;
      const items = specialistOffer(state, channel);
      const sales = items.filter(item => order.ids.includes(item.id)).map(item => ({
        item, price: order.prices[order.ids.indexOf(item.id)]!,
      }));
      if (sales.length !== order.ids.length || sales.some(({ item, price }) =>
        price !== Math.round(item.value * 1.2) && price !== specialistQuote(channel, phone, item.value))) return state;
      const orders = { ...phone.specialOrders };
      delete orders[channel];
      return { ...state, base: command.choice === 'specialSale' ? settleSales(base, sales) : updateStage5(base, {}),
        phone: { ...phone, specialOrders: orders, specialistDay: { ...phone.specialistDay, [channel]: day } } };
    }
    case 'finishScene': {
      const c = view.conversations.find(c => c.channel === command.channel);
      if (!c?.canFinish || !c.last || c.last.scene !== command.sceneId || (command.target !== 0 && command.target !== 1)) return state;
      const closing = command.target;
      next = { ...phone, replies: phone.replies!.map(r => r === c.last ? { ...r, closing } : r) };
      break;
    }
    case 'sceneReply': {
      if (command.channel === 'neighbor' && (phone.session || phone.talkDay === day)) return state;
      const conversation = view.conversations.find(c => c.channel === command.channel);
      const scene = conversation?.scene;
      const answer = command.target;
      if (!scene || scene.id !== command.sceneId || answer === undefined || ![0,1,2].includes(answer)) return state;
      next = { ...(command.channel === 'neighbor' && answer < 2 ? change(phone, answer === 0 ? { interest: 1 } : { trust: 1 }) : phone),
        ...(command.channel === 'neighbor' ? { talkDay: day } : {}),
        replies: [...(phone.replies ?? []).filter(r => r.scene !== scene.id), { revision: id, scene: scene.id, answer, day, ...(conversation?.context ? { context: conversation.context } : {}) }] };
      const homeDate = scene.id === 'date-07' ? 1 : scene.id === 'date-10' ? 4 : scene.id === 'date-13' ? 5 : undefined;
      if (homeDate !== undefined && answer === 0 && view.canBook && outingAvailable(period) &&
        view.activities[homeDate]?.ready && view.activities[homeDate]?.unlocked) {
        next = { ...next, meeting: { id, kind:'home', activity:homeDate, day } };
      }
      if (scene.group === 'event') next = { ...next, news: phone.news?.slice(1) ?? [] };
      if (['date-01', 'date-02'].includes(scene.id) && answer === 0 && view.canBook) {
        const kind = scene.id === 'date-02' ? 'cinema' : 'walk';
        if (kind !== 'cinema' || view.canCinema) next = { ...next, meeting: { id, kind, day } };
      }
      break;
    }
    case 'pickUpHouse':
      if (phone.houseVisit !== 'ring' && phone.houseVisit !== 'later') return state;
      next = { ...phone, houseVisit: 'talk' };
      break;
    case 'inviteHome':
    case 'declineHome':
    case 'laterHome':
      if (phone.houseVisit !== 'talk' && !(command.choice === 'laterHome' && phone.houseVisit === 'ring')) return state;
      next = { ...phone, ...(command.choice === 'inviteHome' ? { homeInvitationDay: day } : {}), houseVisit: command.choice === 'inviteHome' ? 'invited' : command.choice === 'laterHome' ? 'later' : 'declined' };
      break;
    case 'visitHome':
      if (phone.houseVisit !== 'invited' || base.room !== 'home') return state;
      return { ...state, phone: { ...change(phone, { memories: 8 }), houseVisit: 'visited' },
        calendar: finishOuting(state.calendar), base: updateStage5(base, {}) };
    case 'read': {
      const last = phone.messages.at(-1)?.id ?? 0;
      if (!view.unread || command.target !== last) return state;
      next = { ...phone, read: last };
      break;
    }
    case 'reply':
    case 'text':
    case 'call': {
      const last = phone.messages.at(-1);
      const choice = command.choice;
      if (choice === 'reply' ? !view.canReply || last?.id !== command.target : !view.canText) return state;
      if (choice === 'call') {
        if (!view.canCall) return state;
        next = { ...phone, session: startCall(false) };
        break;
      }
      next = addMessage({ ...change(phone, { interest: 4, ...(choice === 'reply' ? { reliability: 3 } : {}) }),
        talkDay: day, read: id }, 'hello', id, day, choice);
      break;
    }
    case 'skipCall':
    case 'callBackLater':
    case 'declineCall':
    case 'answer': {
      const { call, ...rest } = phone;
      if (!call || call.id !== command.target || call.due === null || day > call.due) return state;
      if (command.choice === 'skipCall' || command.choice === 'callBackLater') {
        if (command.choice === 'callBackLater' ? call.promised || day >= Number.MAX_SAFE_INTEGER : call.hidden) return state;
        next = { ...rest, call: { ...call, hidden: true, ...(command.choice === 'callBackLater' ? { promised: true, due: day + 1 } : {}) } };
      } else if (command.choice === 'answer') {
        if (phone.session || phone.talkDay === day) return state;
        next = { ...rest, session: startCall(!!call.promised), read: id };
      } else next = addMessage({ ...rest, read: id }, 'decline', id, day, command.choice);
      break;
    }
    case 'motorEvent': {
      const event = view.motorEvents.find(e => e.index === command.target);
      if (!event?.unlocked || !event.affordable || event.visited) return state;
      return { ...state, calendar: finishOuting(state.calendar),
        base: updateStage5(base, {}, game.bank - event.fee, game.status + 1),
        phone: { ...phone, motorVisits: [...(phone.motorVisits ?? []), event.index],
          ...(event.contact === 'premium' ? { contact: true } : {}),
          news: [...(phone.news ?? []), 'Расскажешь, как прошла встреча «' + event.title + '»?'].slice(-8) } };
    }
    case 'bookDrive':
      if (!view.canBook || !view.canDrive) return state;
      next = { ...phone, meeting: { id, kind: 'drive', day } };
      break;
    case 'bookWalk':
    case 'bookCinema':
      if (!view.canBook || (command.choice === 'bookCinema' && !view.canCinema)) return state;
      next = { ...phone, meeting: { id, kind: command.choice === 'bookWalk' ? 'walk' : 'cinema', day } };
      break;
    case 'reschedule':
    case 'cancel':
    case 'attend': {
      const { meeting, ...rest } = phone;
      if (!meeting || meeting.id !== command.target) return state;
      if (command.choice === 'cancel') {
        next = rest;
        break;
      }
      if (command.choice === 'reschedule') {
        if (meeting.moved || day >= Number.MAX_SAFE_INTEGER) return state;
        next = { ...rest, meeting: { ...meeting, day: day + 1, moved: true } };
        break;
      }
      if (!view.canAttend) return state;
      if (meeting.kind === 'home') {
        const activity = view.activities.find(a => a.index === meeting.activity);
        if (!activity || command.sceneId !== undefined && command.sceneId !== 'listen') return state;
        const listened = command.sceneId === 'listen';
        return { ...state, calendar: finishOuting(state.calendar), base: updateStage5(base, {}, game.bank - activity.cost),
          phone: { ...change(rest, { [listened ? 'trust' : activity.stat]: 4 }), milestone: true, meetDay: day,
            homeHistory: [...(phone.homeHistory ?? []).slice(-29), { activity: activity.index, day, ...(listened ? {listened: true as const} : {}) }] } };
      }
      const paid = meeting.kind === 'cinema' ? applySpending(game, 'cinema', economyFor(base)) : game;
      if (meeting.kind === 'cinema' && paid === game) return state;
      const award = meeting.kind === 'walk' && !phone.socialMeeting ? 2 : 0;
      if (!Number.isSafeInteger(paid.status + award)) return state;
      next = addMessage({ ...change(rest, { trust: 11, interest: 12, reliability: 11, memories: 17 }),
        ...(meeting.kind === 'drive' && state.personalCar ? { lastDrive: { day, car: state.personalCar } } : {}),
        milestone: true, meetDay: day, socialMeeting: true, read: id }, meeting.kind, id, day, 'attend');
      const calendar = finishOuting(state.calendar);
      if (meeting.kind === 'cinema' && outingAvailable(period)) {
        return { ...state, phone: next, calendar, cityVisit: true,
          base: updateStage5(base, { room: null }, paid.bank, paid.status),
          paidVisit: { open: true, record: { venue: 'cinema', together: true, viaPhone: true, day, outing: period,
            revision: id, spent: game.bank - paid.bank, statusGain: paid.status - game.status } } };
      }
      return { ...state, phone: next, calendar, base: updateStage5(base, {}, paid.bank, paid.status + award) };
    }
    case 'apologize': {
      if (!phone.conflict) return state;
      const { conflict: _resolved, ...rest } = phone;
      next = addMessage({ ...change(rest, { trust: 5, reliability: 5 }), read: id }, 'reconcile', id, day, 'apologize');
      break;
    }
    case 'relationshipLater':
    case 'stayFriends':
      if (!(view.canMutual || command.choice === 'relationshipLater' && view.canCommit)) return state;
      next = { ...phone, relationshipLog: [...(phone.relationshipLog ?? []).slice(-19), { day, revision: id, choice: command.choice }] };
      break;
    case 'friendship':
    case 'mutual':
    case 'commit':
      if (!(command.choice === 'friendship' ? view.canFriendship : command.choice === 'mutual' ? view.canMutual : view.canCommit)) return state;
      next = { ...phone, relationshipLog: [...(phone.relationshipLog ?? []).slice(-19), { day, revision: id, choice: command.choice }], consent: command.choice === 'commit' ? 'close' : command.choice === 'mutual' ? 'mutual' : 'friends' };
      break;
    case 'introduce':
      if (!view.canIntroduce) return state;
      next = { ...phone, contact: true };
      break;
    case 'sell': {
      const { order, ...rest } = phone;
      if (!order || command.target !== order.id || day > order.due) return state;
      const item = suitableItem(state, order.itemId);
      if (!item || !Number.isSafeInteger(game.bank + order.price)) return state;
      return { ...state, phone: rest, base: settleSales(base, [{ item, price: order.price }]) };
    }
  }
  return { ...state, phone: next, base: updateStage5(base, {}) };
}

export function maintainPhone(before: Stage7State, next: Stage7State, command: { type: string }): Stage7State {
  if (before === next) return next;
  const known = next.base.base.relationshipStep !== 'unmet';
  if (!known && !next.phone && !next.base.base.game.assets.includes('home')) return next;
  const original = next.phone ?? phoneFor(before);
  let phone = original;
  const { day } = next.calendar;
  const id = next.base.base.game.revision;
  if (phone.session && before.calendar.day !== day) { const { session: _expired, ...rest } = phone; phone = rest; }
  // Legacy narrative choices still contribute once through the same visible relationship score.
  if (before.life !== next.life && next.life) {
    const previous = before.life ?? initialLife(before.base.base.relationshipStep);
    const effect: Partial<Scores> = {};
    for (const key of lifeStats) effect[key] = (next.life[key] - previous[key]) * 8;
    if (previous.broken === next.life.broken || !next.life.broken) phone = change(phone, effect);
    else phone = penalize(phone, day);
  }
  if (known && command.type === 'buyHouse') {
    const { homeInvitationDay: _previous, ...rest } = phone;
    phone = { ...rest, houseVisit: 'ring' };
  }
  if (known) {
    const loss = next.base.lastDeal !== before.base.lastDeal && (next.base.lastDeal?.receipt.profit ?? 0) < 0;
    const news = loss ? 'Слышала, продажа не окупила покупку.' : command.type === 'buyHouse' ? 'Ты переехал в новый дом.' :
      ['buyVehicle','buyPersonalCar','upgradeTransport'].includes(command.type) ? 'Расскажешь, что поменялось у тебя с транспортом?' : next.paidVisit?.record !== before.paidVisit?.record && next.paidVisit?.record.together ? (next.paidVisit.record.venue === 'cinema' ? 'Помнишь наш поход в кино?' : 'Помнишь наш ужин вдвоём?') : undefined;
    const priorGame = before.base.base.game, currentGame = next.base.base.game;
    const result = currentGame.phase === 'result' && priorGame.phase !== 'result' && currentGame.receipt.outcome === 'passed'
      ? (next.round?.bids.length ? 'В этот раз гараж достался другому покупателю.' : 'Ты решил уйти с торгов без покупки.')
      : currentGame.phase === 'reveal' && priorGame.phase !== 'reveal' && command.type !== 'resumeLot' ? 'Поздравляю с выигранным гаражом!' : undefined;
    const reminder = news ?? result;
    if (reminder) phone = { ...phone, news: [...(phone.news ?? []).slice(-7), reminder] };
  }
  if (phone.houseVisit === 'invited' && phone.homeInvitationDay !== undefined && day > phone.homeInvitationDay) {
    phone = { ...penalize(phone, day), houseVisit: 'missed' };
  }
  const joined = known && before.base.base.relationshipStep === 'unmet';
  const delivered = command.type === 'finishCargo' && next.base.items.length > before.base.items.length;
  const turntable = delivered && next.base.items.some(item => isTurntable(item) && !before.base.items.some(({ id }) => id === item.id));
  const topic = joined ? 'hello' : turntable ? 'turntable' : delivered ? 'find' : command.type === 'nextLot' ? 'auction'
    : command.type === 'buyHouse' ? 'house' : ['buyVehicle', 'buyPersonalCar', 'upgradeTransport'].includes(command.type) ? 'vehicle' : null;
  if (known && topic && (!phone.messages.some(message => message.topic === topic && message.day === day))) {
    phone = addMessage(phone, topic, id, day);
    if ((turntable || joined || delivered) && !phone.call && phone.callDay !== day) {
      phone = { ...phone, call: { id, due: null }, callDay: day };
    }
  }
  if (command.type === 'openReferral') phone = { ...phone, contact: true, orderWeek: weekOf(day) };
  if (phoneAvailable(next)) {
    if (phone.call?.due === null) phone = { ...phone, call: { ...phone.call, due: Math.min(Number.MAX_SAFE_INTEGER, day + 1) } };
    else if (phone.call && day > phone.call.due) {
      const { call, ...rest } = phone;
      phone = call.promised ? penalize(rest, day) : rest;
    }
    if (phone.meeting && day > phone.meeting.day) {
      const { meeting: _missed, ...rest } = phone;
      phone = penalize(rest, day);
    }
    if (phone.order && (day > phone.order.due || !suitableItem(next, phone.order.itemId))) {
      const { order: _closed, ...rest } = phone;
      phone = rest;
    }
    if (phone.contact && !phone.order && phone.orderWeek !== weekOf(day)) {
      const item = suitableItem(next);
      if (item) phone = { ...phone, orderWeek: weekOf(day), order: { id, itemId: item.id, itemName: item.name,
        price: Math.round(item.value * 1.15), due: Math.min(Number.MAX_SAFE_INTEGER, day + 3) } };
    }
  }
  phone = refreshOrders(next, phone);
  return original === phone && !before.phone && !joined && !next.phone ? next : { ...next, phone };
}
