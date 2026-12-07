import { validReceipt } from '../game/purchases';
import { validAdPacks } from '../game/ad-packs';
import { homeActivities, cityRewardBonus, houseLevels } from '../game/houses';
import type { OwnedItem } from '../game/stage5-engine';
import { offers } from '../game/progression';
import { updateLegacyReview } from '../game/market-dialogue';
import { rubleEconomy } from '../game/stage5-economy';
import { outingAvailable, outingPeriods, periodAfterOuting, periods } from '../game/stage7-calendar';
import type { CalendarState, OutingPeriod, Period } from '../game/stage7-calendar';
import { isVenue, isCityVisit, type VisitVenue } from '../game/stage7-events';
import type { VisitPhoto } from '../game/stage7-events';
import { scheduleFamilyDate } from '../game/stage7-family';
import type { FamilyDate } from '../game/stage7-family';
import { baggageItems, boxVolume, fleaCapacity, fleaMorning, initialFlea } from '../game/stage7-flea';
import type { FleaReceipt, FleaSale } from '../game/stage7-flea';
import { economyFor, isLotEdition, jewelryLimit, openCargoItems, projectedExcess, storageUsage, transportFor } from '../game/stage5-engine';
import { hasBonusAuction, trailerIds, transportModels } from '../game/transport';
import type { TransportState } from '../game/transport';
import type { Fleet } from '../game/showroom';
import { sceneById, initialPhone, orderBudget, phoneChoices, recentRepliesLimit } from '../game/phone';
import type { PhoneState } from '../game/phone';
import { affinityDailyLimit, affinitySources } from '../game/affinity';
import { relationshipChoices, relationshipHistoryLimit, relationshipRevisits, relationshipTopics, sharedMemories, validRelationshipAnswer } from '../game/relationship-dialogue';
import type { RelationshipDiscussion } from '../game/relationship-dialogue';
import { phoneTopics } from '../game/phone-dialogue';
import type { PhoneTopic } from '../game/phone-dialogue';
import { isTurntable, lifeChoices, lifeEvents, lifeStats, weekOf } from '../game/life';
import type { LifeState } from '../game/life';
import { carBenefits, personalCars } from '../game/personal-cars';
import { isStage3State } from './stage3-save';
import type { Stage5State } from '../game/stage5-engine';
import { applyCommand, migrateStage5 } from '../game/stage7-engine';
import type { ParkedLot, Stage7Command, Stage7State } from '../game/stage7-engine';
import { areIds, BACKUP_KEY, exactKeys, isMoney, isRecord, loadSnapshot, SAVE_KEY, writeSnapshot } from './save';
import type { LoadResult, SavedCommandResult, SaveResult, SaveStorage } from './save';
import { decodeStage5, isOwned, isStage5State, isTransport } from './stage5-save';

import { auctionCloseAt, validRound } from '../game/open-bidding';
const version = 16;
const previousPeriods = ['morning', 'afternoon', 'evening', 'night'] as const;
const minimumPeriod = (period: Period): number => period === 'lateAfternoon' ? 2 : previousPeriods.indexOf(period);

function isCalendar(calendar: unknown, base: Stage5State, fromParking = false, bonusUsed = false): calendar is CalendarState {
  if (!isRecord(calendar) || !exactKeys(calendar, ['day', 'period']) || !isMoney(calendar.day) ||
      calendar.day < 1 || !periods.some((period) => period === calendar.period)) return false;
  const period = calendar.period as CalendarState['period'];
  // Старые дни могли занимать четыре перехода даже после обновления сохранения.
  if (calendar.day - 1 > Math.floor((base.base.game.revision - minimumPeriod(period)) / previousPeriods.length)) return false;
  if (base.opening !== null) return calendar.day === 1 && period === 'morning';
  if (period === 'night') return base.room === 'home';
  const game = base.base.game;
  return outingAvailable(period) || !('lot' in game) || fromParking && game.phase === 'reveal' ||
    hasBonusAuction(transportFor(base)) && (bonusUsed || game.phase === 'recovery');
}

type CalendarSnapshot = Pick<Stage7State, 'base' | 'calendar' | 'flea'>;

function readFleaReceipt(visit: Record<string, unknown>, snapshot: CalendarSnapshot, fleaLimit: number): FleaReceipt | null {
  const { base, calendar, flea } = snapshot;
  // Первые снимки v6 записывали цены без исходного банка и объёма проданных вещей.
  const withBank = Object.hasOwn(visit, 'bankBefore');
  const keys = ['phase', 'day', 'sold', 'revenue'];
  if (withBank) keys.push('bankBefore');
  if (visit.phase !== 'receipt' || !exactKeys(visit, keys) || calendar.period !== 'afternoon' ||
      !fleaMorning({ ...calendar, period: 'morning' }) || visit.day !== calendar.day ||
      !isMoney(visit.revenue) || !Array.isArray(visit.sold) || visit.sold.length > fleaLimit) return null;

  const known = new Set([...flea.items, ...base.items].map(({ id }) => id));
  const sold: FleaSale[] = [];
  let volume = boxVolume(flea.items);
  let revenue = 0;
  const lineKeys = withBank ? ['id', 'name', 'price', 'size'] : ['id', 'name', 'price'];
  for (const line of visit.sold as unknown[]) {
    if (!isRecord(line) || !exactKeys(line, lineKeys) || typeof line.id !== 'string' || known.has(line.id) ||
        typeof line.name !== 'string' || !isMoney(line.price) || line.price === 0) return null;
    const { id, name, price, size } = line;
    if (withBank && size !== 1 && size !== 2 && size !== 3 && size !== 4) return null;
    known.add(id);
    sold.push({ id, name, price, ...(size === 1 || size === 2 || size === 3 || size === 4 ? { size } : {}) });
    volume += typeof size === 'number' ? size : 1;
    revenue += price;
  }
  const bank = base.base.game.bank;
  if (volume > fleaLimit || volume === 0 || revenue !== visit.revenue || revenue > bank) return null;
  if (withBank && (!isMoney(visit.bankBefore) || visit.bankBefore !== bank - revenue)) return null;
  const last = sold.at(-1);
  if (last && (base.lastSale?.name !== last.name || base.lastSale.price !== last.price)) return null;
  return { phase: 'receipt', day: calendar.day, sold, revenue, ...(withBank ? { bankBefore: bank - revenue } : {}) };
}

function readCalendarSnapshot(value: Record<string, unknown>, fleaLimit: number, lastAuctionNumber?: number, bonusUsed = false, modern = false, legacySizes = false): CalendarSnapshot | null {
  const { base, calendar, flea } = value;
  if (exactKeys(value, ['base', 'calendar']) && isStage5State(base, [], undefined, modern, legacySizes) && isCalendar(calendar, base)) {
    return { base, calendar, flea: initialFlea(base) };
  }
  if (!exactKeys(value, ['base', 'calendar', 'flea']) || !isRecord(flea) ||
      !exactKeys(flea, ['items', 'seed', 'baggageSelection', 'visit'])) return null;
  const { items, seed, baggageSelection, visit } = flea;
  if (!isMoney(seed) || seed > 0xffffffff || !Array.isArray(items) || !items.every(isOwned) ||
      !isStage5State(base, items, lastAuctionNumber, modern, legacySizes) || !isCalendar(calendar, base, lastAuctionNumber !== undefined, bonusUsed)) return null;
  const bag = baggageItems(base);
  if (!areIds(baggageSelection, bag.filter(({ id }) => !base.cargo.includes(id)).map(({ id }) => id)) ||
      boxVolume(items) + boxVolume(bag.filter(({ id }) => baggageSelection.includes(id))) > fleaLimit) return null;
  const snapshot: CalendarSnapshot = { base, calendar, flea: { items, seed, baggageSelection, visit: null } };
  if (visit === null) return snapshot;
  if (base.room !== 'home' || baggageSelection.length || !isRecord(visit)) return null;
  if (visit.phase === 'offer' && exactKeys(visit, ['phase']) && fleaMorning(calendar) && items.length) {
    return { base, calendar, flea: { items, seed, baggageSelection, visit: { phase: 'offer' } } };
  }
  const receipt = readFleaReceipt(visit, snapshot, fleaLimit);
  return receipt ? { ...snapshot, flea: { ...snapshot.flea, visit: receipt } } : null;
}

function isVisitPhoto(value: unknown, snapshot: CalendarSnapshot): value is VisitPhoto {
  if (!isRecord(value) || !exactKeys(value, ['record', 'open']) || typeof value.open !== 'boolean' ||
      !isRecord(value.record) || !exactKeys(value.record, ['venue', 'together', 'day', 'outing', 'spent', 'statusGain', 'revision',
        ...(Object.hasOwn(value.record, 'houseLevel') ? ['houseLevel'] : []),
        ...(Object.hasOwn(value.record, 'car') ? ['car', 'carried'] : []),
        ...(Object.hasOwn(value.record, 'viaPhone') ? ['viaPhone'] : [])])) return false;
  const savedLevel = value.record.houseLevel;
  const level = houseLevels.find(level => level === savedLevel);
  if (value.record.houseLevel !== undefined && (!level || !isCityVisit(value.record.venue as VisitVenue))) return false;
  const { car, carried } = value.record;
  const model = personalCars.find(m => m.id === car);
  if (car !== undefined && (!model || !isMoney(carried) || carried > 9 || !isCityVisit(value.record.venue as VisitVenue))) return false;
  const { venue, together, day, outing, spent, statusGain, revision, viaPhone } = value.record;
  const { base, calendar, flea } = snapshot;
  const profile = base.base;
  if (!isVenue(venue) || typeof together !== 'boolean' || !isMoney(day) || day < 1 || day > calendar.day ||
      !outingPeriods.some(period => period === outing) || spent !== rubleEconomy.offerPrice(venue) ||
      !isMoney(statusGain) || statusGain !== offers[venue].statusGain + (level ? cityRewardBonus(offers[venue].statusGain, level, model ? carBenefits[model.id].percent : 0) : model && isMoney(carried) ? Math.floor((carried + offers[venue].statusGain * carBenefits[model.id].percent / 10) / 10) : 0) || profile.game.status < statusGain ||
      !isMoney(revision) || revision === 0 || revision > profile.game.revision || base.opening !== null) return false;
  const periodAfterPayment = periodAfterOuting(outing as OutingPeriod);
  const paymentPeriod = minimumPeriod(periodAfterPayment);
  if (calendar.day === day && periods.indexOf(calendar.period) < periods.indexOf(periodAfterPayment)) return false;
  const elapsed = (calendar.day - day) * previousPeriods.length + minimumPeriod(calendar.period) - paymentPeriod;
  if (elapsed < 0 || profile.game.revision - revision < elapsed ||
      day - 1 > Math.floor((revision - paymentPeriod) / previousPeriods.length)) return false;
  if (viaPhone !== undefined && (viaPhone !== true || !together || venue !== 'cinema' || profile.relationshipStep === 'unmet')) return false;
  if (together && !viaPhone && (
    venue === 'cinema' ? !['cinemaVisited', 'dinnerVisited', 'movedIn'].includes(profile.relationshipStep)
      : venue !== 'restaurant' || !['dinnerVisited', 'movedIn'].includes(profile.relationshipStep)
  )) return false;
  if (!value.open) return true;
  if (flea.visit || calendar.period === 'night' || profile.game.phase !== 'hub') return false;
  if (revision < profile.game.revision) return base.room === 'home';
  // В v6 дневная поездка переводила игрока сразу на вечер.
  const legacyEvening = outing === 'afternoon' && calendar.period === 'evening';
  return (base.room === null || !together) && profile.relationshipOpen === (together && !viaPhone) && day === calendar.day &&
    (calendar.period === periodAfterPayment || legacyEvening);
}

function isFamilyDate(value: unknown, snapshot: CalendarSnapshot): value is FamilyDate | null {
  const { calendar, base } = snapshot;
  const step = base.base.relationshipStep;
  if (value === null) return step === 'unmet' || scheduleFamilyDate(calendar.day) === null;
  if (step === 'unmet' || !isRecord(value) || !exactKeys(value, ['day', 'outcome']) ||
      !isMoney(value.day) || value.day < 7 || value.day % 7 !== 0) return false;
  switch (value.outcome) {
    case 'pending': return value.day >= calendar.day && value.day - calendar.day <= 8;
    case 'celebrated': return value.day <= calendar.day && step !== 'met';
    case 'missed': return value.day < calendar.day;
    default: return false;
  }
}

function isLife(value: unknown, { base, calendar }: CalendarSnapshot): value is LifeState {
  if (!isRecord(value)) return false;
  const { seen, last, broken, promise, recommendedWeek, displayId, ...stats } = value;
  if (!exactKeys(stats, lifeStats) || !lifeStats.every(stat => {
    const score = stats[stat];
    return isMoney(score) && score <= 5;
  }) || !areIds(seen, lifeEvents)) return false;
  if (last !== undefined && !lifeChoices.some(choice => choice === last)) return false;
  if (seen.includes('intro') !== (base.base.relationshipStep !== 'unmet')) return false;
  if (seen.some(id => id !== 'intro') && !seen.includes('intro')) return false;
  if (broken !== undefined && (broken !== true || promise !== undefined)) return false;
  if (recommendedWeek !== undefined && (!isMoney(recommendedWeek) || recommendedWeek > weekOf(calendar.day))) return false;
  if (displayId !== undefined && (typeof displayId !== 'string' || !base.base.game.assets.includes('home') ||
      !base.items.some(item => item.id === displayId && isTurntable(item) && item.condition !== 'damaged') ||
      base.listings.some(listing => listing.itemId === displayId))) return false;
  if (promise === undefined) return true;
  if (!isRecord(promise) || !isMoney(promise.due) || promise.due < calendar.day || promise.due - calendar.day > 3) return false;
  if (promise.kind === 'listening') return exactKeys(promise, ['kind', 'itemId', 'due']) && seen.includes('turntable') &&
    typeof promise.itemId === 'string' && base.items.some(item => item.id === promise.itemId && isTurntable(item));
  return promise.kind === 'camera' && exactKeys(promise, ['kind', 'due']) && seen.includes('request');
}

function isFleet(value: unknown, active: TransportState, personal: unknown, cityVisit: unknown, status: number): value is Fleet {
  if (!isRecord(value) || !exactKeys(value, [
    'work', 'personal', ...(Object.hasOwn(value, 'workGoal') ? ['workGoal'] : []),
    ...(Object.hasOwn(value, 'personalGoal') ? ['personalGoal'] : []),
    ...(Object.hasOwn(value, 'trailers') ? ['trailers'] : []),
    ...(Object.hasOwn(value, 'trailerGoal') ? ['trailerGoal'] : []),
  ])) return false;
  if (!Array.isArray(value.work) || value.work.length > transportModels.length || !value.work.every(isTransport)) return false;
  const models = value.work.map(entry => entry.model);
  const stored = value.work.find(entry => entry.model === active.model);
  if (!stored || new Set(models).size !== models.length) return false;
  if (active.model === 'heavy' && (stored.model !== 'heavy' || stored.engine !== active.engine || stored.trailer !== active.trailer)) return false;
  const ids = personalCars.map(car => car.id);
  const owned = value.personal;
  if (!areIds(owned, ids) || (personal === undefined ? owned.length !== 0 :
    typeof personal !== 'string' || !owned.includes(personal))) return false;
  if (owned.length && (cityVisit !== true || personalCars.some(car => owned.includes(car.id) && status < car.status))) return false;
  const heavy = value.work.find(entry => entry.model === 'heavy');
  const trailers = value.trailers;
  if (trailers !== undefined && (!Array.isArray(trailers) || trailers.length > trailerIds.length ||
      new Set(trailers).size !== trailers.length || !trailers.every(id => trailerIds.some(known => id === known)) ||
      (!heavy && trailers.length) || (heavy?.trailer != null && !trailers.includes(heavy.trailer)))) return false;
  return (value.workGoal === undefined || transportModels.some(model => model === value.workGoal)) &&
    (value.personalGoal === undefined || ids.some(id => id === value.personalGoal)) &&
    (value.trailerGoal === undefined || trailerIds.some(id => id === value.trailerGoal));
}

function isPhone(value: unknown, { base, calendar }: CalendarSnapshot): value is PhoneState {
  if (!isRecord(value)) return false;
  const { session, homeHistory, relationshipLog, relationshipDiscussion, affinityProgress, datingSince, relationshipContactDay, breakupDay, motorVisits, lastDrive, scores, consent, milestone, messages, read, call, meeting, order, contact, orderWeek,
    callDay, talkDay, meetDay, penaltyDay, socialMeeting, conflict, houseVisit, homeInvitationDay, news, replies, specialistDay, specialOrders, ...extra } = value;
  const revision = base.base.game.revision;
  const validId = (id: unknown) => isMoney(id) && id > 0 && id <= revision;
  const pastDay = (day: unknown) => isMoney(day) && day > 0 && day <= calendar.day;
  const validDue = (day: unknown, horizon: number) => isMoney(day) && day > 0 && day - calendar.day <= horizon;
  const option = (n: unknown) => isMoney(n) && n <= 2;
  function isDiscussion(entry: unknown): entry is RelationshipDiscussion {
    return isRecord(entry) && exactKeys(entry, ['topic', 'day', 'id', ...(Object.hasOwn(entry, 'memory') ? ['memory'] : []),
      ...(Object.hasOwn(entry, 'revisit') ? ['revisit'] : [])]) &&
      relationshipTopics.some(topic => topic === entry.topic) && validId(entry.id) && pastDay(entry.day) &&
      (entry.memory === undefined || entry.topic !== 'separation' && sharedMemories.some(memory => memory === entry.memory)) &&
      (entry.revisit === undefined || entry.topic === 'dating' && entry.memory === undefined &&
        relationshipRevisits.some(revisit => revisit === entry.revisit));
  }
  if (relationshipDiscussion !== undefined && !isDiscussion(relationshipDiscussion)) return false;
  if (consent === 'dating' ? !pastDay(datingSince) : datingSince !== undefined) return false;
  if (relationshipContactDay !== undefined && (!pastDay(relationshipContactDay) || consent !== 'dating' && consent !== 'close') ||
      breakupDay !== undefined && !pastDay(breakupDay)) return false;
  if (affinityProgress !== undefined && (!isRecord(affinityProgress) || !exactKeys(affinityProgress, ['day', 'earned', 'last']) ||
    !pastDay(affinityProgress.day) || !isMoney(affinityProgress.earned) || affinityProgress.earned > affinityDailyLimit ||
    !isRecord(affinityProgress.last) || Object.entries(affinityProgress.last).some(([source, day]) =>
      !affinitySources.some(kind => kind === source) || !pastDay(day) || Number(day) > Number(affinityProgress.day)))) return false;
  if (session !== undefined && (!isRecord(session) || !validId(session.id) || typeof session.promised !== 'boolean' ||
    session.scene !== undefined && (typeof session.scene !== 'string' || !sceneById.has(session.scene)) ||
    session.answer !== undefined && (!option(session.answer) || !session.scene || session.mood === undefined) ||
    session.context !== undefined && (typeof session.context !== 'string' || session.context.length > 150) ||
    session.mood !== undefined && !option(session.mood) || session.plan !== undefined && (!option(session.plan) || session.mood === undefined))) return false;
  if (homeHistory !== undefined && (!Array.isArray(homeHistory) || homeHistory.length > 30 || homeHistory.some(e =>
    !isRecord(e) || !pastDay(e.day) || !isMoney(e.activity) || !homeActivities[e.activity] || e.listened !== undefined && e.listened !== true))) return false;
  if (relationshipLog !== undefined && (!Array.isArray(relationshipLog) || relationshipLog.length > relationshipHistoryLimit || relationshipLog.some(e =>
    !isRecord(e) || !pastDay(e.day) || !validId(e.revision) || !relationshipChoices.some(choice => choice === e.choice) ||
    e.discussion !== undefined && (!isDiscussion(e.discussion) || !validRelationshipAnswer(e.discussion.topic, e.choice) ||
      e.discussion.day > Number(e.day) || e.discussion.id >= Number(e.revision))))) return false;
  if (motorVisits !== undefined && (!Array.isArray(motorVisits) || new Set(motorVisits).size !== motorVisits.length ||
      !motorVisits.every(i => isMoney(i) && i <= 3))) return false;
  if (lastDrive !== undefined && (!isRecord(lastDrive) || !pastDay(lastDrive.day) || !personalCars.some(c => c.id === lastDrive.car))) return false;
  if (news !== undefined && (!Array.isArray(news) || news.length > 8 || !news.every(line => typeof line === 'string' && line.length <= 150))) return false;
  if (specialOrders !== undefined && (!isRecord(specialOrders) || Object.entries(specialOrders).some(([channel, order]) =>
    !['antique','tools'].includes(channel) || !isRecord(order) || !Array.isArray(order.ids) || !Array.isArray(order.prices) ||
    !order.ids.length || order.ids.length > (channel === 'tools' ? 2 : 1) || !order.ids.every(id => typeof id === 'string' && base.items.some(i => i.id === id)) ||
    new Set(order.ids).size !== order.ids.length || order.ids.length !== order.prices.length ||
    !order.prices.every(p => isMoney(p) && p > 0) || !validDue(order.due, 2)))) return false;
  if (specialistDay !== undefined && (!isRecord(specialistDay) || Object.entries(specialistDay).some(([key, day]) => !['antique','tools'].includes(key) || !pastDay(day)))) return false;
  if (replies !== undefined && (!Array.isArray(replies) || replies.length > sceneById.size + recentRepliesLimit ||
    replies.some(r => !isRecord(r) || typeof r.scene !== 'string' || !sceneById.has(r.scene) || r.closing !== undefined && r.closing !== 0 && r.closing !== 1 || r.viaCall !== undefined && r.viaCall !== true || !isMoney(r.answer) || r.answer > 2 || !pastDay(r.day) || (r.revision !== undefined && !validId(r.revision)) || (r.context !== undefined && (typeof r.context !== 'string' || r.context.length > 150))) ||
    new Set(replies.map(r => r.revision ?? r.scene)).size !== replies.length)) return false;
  if (homeInvitationDay !== undefined && !pastDay(homeInvitationDay)) return false;
  if (houseVisit !== undefined && !['missed', 'ring', 'talk', 'invited', 'visited', 'declined', 'later'].some(x => x === houseVisit)) return false;
  if (Object.keys(extra).length || !isRecord(scores) || !exactKeys(scores, lifeStats) ||
      !lifeStats.every(key => { const score = scores[key]; return isMoney(score) && score <= 100; }) ||
      !['friends', 'mutual', 'dating', 'close'].some(tier => tier === consent) || typeof milestone !== 'boolean' ||
      (consent === 'close' || consent === 'dating') && !milestone || !Array.isArray(messages) || messages.length > 24 ||
      !isMoney(read) || read > revision || [contact, socialMeeting, conflict].some(flag => flag !== undefined && flag !== true) ||
      [callDay, talkDay, meetDay, penaltyDay].some(day => day !== undefined && !pastDay(day)) ||
      orderWeek !== undefined && (!isMoney(orderWeek) || orderWeek > weekOf(calendar.day) || contact !== true)) return false;
  let last = 0;
  for (const entry of messages as unknown[]) {
    if (!isRecord(entry) || !exactKeys(entry, ['id', 'day', 'topic', 'variant', ...(Object.hasOwn(entry, 'choice') ? ['choice'] : [])]) ||
        !isMoney(entry.id) || entry.id <= last || !validId(entry.id) || !pastDay(entry.day) ||
        typeof entry.topic !== 'string' || !Object.hasOwn(phoneTopics, entry.topic) ||
        !isMoney(entry.variant) || entry.variant >= phoneTopics[entry.topic as PhoneTopic].length ||
        entry.choice !== undefined && !phoneChoices.some(choice => choice === entry.choice)) return false;
    last = entry.id;
  }
  if (call !== undefined && (!isRecord(call) ||
      !exactKeys(call, ['id', 'due', ...(Object.hasOwn(call, 'promised') ? ['promised'] : []), ...(Object.hasOwn(call, 'hidden') ? ['hidden'] : [])]) ||
      !validId(call.id) || call.due !== null && !validDue(call.due, 1) ||
      call.hidden !== undefined && call.hidden !== true || call.promised !== undefined && (call.promised !== true || call.hidden !== true))) return false;
  if (meeting !== undefined && (!isRecord(meeting) ||
      !exactKeys(meeting, ['id', 'kind', 'day', ...(meeting.kind === 'home' ? ['activity'] : []), ...(Object.hasOwn(meeting, 'moved') ? ['moved'] : [])]) ||
      !validId(meeting.id) || !validDue(meeting.day, 2) || meeting.kind !== 'walk' && meeting.kind !== 'cinema' && meeting.kind !== 'drive' && !(meeting.kind === 'home' && isMoney(meeting.activity) && homeActivities[meeting.activity]) ||
      meeting.moved !== undefined && meeting.moved !== true)) return false;
  return order === undefined || (contact === true && isRecord(order) &&
    exactKeys(order, ['id', 'itemId', 'itemName', 'price', 'due']) && validId(order.id) &&
    typeof order.itemId === 'string' && typeof order.itemName === 'string' && order.itemName.length > 0 &&
    isMoney(order.price) && order.price > 0 && order.price <= orderBudget && validDue(order.due, 3));
}

function readStage7(value: unknown, fleaLimit = fleaCapacity, legacyPhone = false, modern = false, legacySizes = false): Stage7State | null {
  if (!isRecord(value)) return null;
  const { adPacks, vkSmallAdWeek, vkAdCooldown, tourRosterSeed, tourUnloading, priorPurchaseDays, paidBalance, receipts, recoveryWeek, reviewAllowance, videoWallet, tourStop, cityBonusTenths, paidVisit = null, familyDate: savedDate, jobUnlocked, parkedLots, lastAuctionNumber, bonusAuctionUsed, life, cityVisit, personalCar, fleet, phone, round, ...core } = value;
  if (adPacks !== undefined && !validAdPacks(adPacks)) return null;
  if (vkSmallAdWeek !== undefined && !isMoney(vkSmallAdWeek)) return null;
  if (vkAdCooldown !== undefined && (!isRecord(vkAdCooldown) ||
    Object.keys(vkAdCooldown).some(key => key !== 'medium' && key !== 'large') ||
    Object.values(vkAdCooldown).some(day => !isMoney(day) || day < 1))) return null;
  if (tourRosterSeed !== undefined && (!isMoney(tourRosterSeed) || tourRosterSeed > 0xffffffff || !tourStop)) return null;
  if (tourUnloading !== undefined && (!isMoney(tourUnloading) || tourUnloading < 1 || !isMoney(lastAuctionNumber) || tourUnloading > lastAuctionNumber)) return null;
  if (tourStop !== undefined && tourStop !== 2 && tourStop !== 3) return null;
  if (receipts !== undefined && (!Array.isArray(receipts) || !receipts.every(validReceipt) ||
    new Set(receipts.map(r => r.purchaseToken)).size !== receipts.length)) return null;
  if (recoveryWeek !== undefined && !isMoney(recoveryWeek)) return null;
  if (reviewAllowance !== undefined && (!isRecord(reviewAllowance) || !exactKeys(reviewAllowance,['week','count']) ||
    !isMoney(reviewAllowance.week) || !isMoney(reviewAllowance.count) || reviewAllowance.count < 1 || reviewAllowance.count > 3)) return null;
  if (videoWallet !== undefined && (!isRecord(videoWallet) || !exactKeys(videoWallet,['week','count','coins']) ||
      !isMoney(videoWallet.week) || !isMoney(videoWallet.count) || videoWallet.count < 1 || videoWallet.count > 3 ||
      !isMoney(videoWallet.coins) || videoWallet.coins < videoWallet.count * 1000)) return null;
  if (cityBonusTenths !== undefined && (!isMoney(cityBonusTenths) || cityBonusTenths > 9)) return null;
  if (lastAuctionNumber !== undefined && !isMoney(lastAuctionNumber)) return null;
  const snapshot = readCalendarSnapshot(core, fleaLimit, lastAuctionNumber, bonusAuctionUsed === true, modern, legacySizes);
  if (priorPurchaseDays !== undefined && (!isMoney(priorPurchaseDays) || !receipts)) return null;
  if (paidBalance !== undefined && (!isMoney(paidBalance) || !receipts || !snapshot || snapshot.base.opening === null && paidBalance > snapshot.base.base.game.bank)) return null;
  if (!snapshot || (paidVisit !== null && !isVisitPhoto(paidVisit, snapshot))) return null;
  if (receipts?.some(r=>r.day > snapshot.calendar.day + (priorPurchaseDays ?? 0)) || (recoveryWeek ?? 0) > weekOf(snapshot.calendar.day) ||
    Number(reviewAllowance?.week ?? 0) > weekOf(snapshot.calendar.day)) return null;
  if (life !== undefined && !isLife(life, snapshot)) return null;
  if (phone !== undefined && (legacyPhone || !isPhone(phone, snapshot))) return null;
  const game = snapshot.base.base.game;
  if (game.phase === 'prologue') return null;
  if ((cityVisit !== undefined && cityVisit !== true) || (cityVisit === true && snapshot.base.opening !== null)) return null;
  const car = personalCars.find(({ id }) => id === personalCar);
  if (personalCar !== undefined && (!car || cityVisit !== true || game.status < car.status)) return null;
  const activeWork = transportFor(snapshot.base);
  if (fleet !== undefined && (snapshot.base.opening !== null || !isFleet(fleet, activeWork, personalCar, cityVisit, game.status))) return null;
  if (bonusAuctionUsed !== undefined && (bonusAuctionUsed !== true ||
    (snapshot.calendar.period !== 'evening' && snapshot.calendar.period !== 'night') ||
    !(fleet?.work.some(hasBonusAuction) ?? hasBonusAuction(activeWork)))) return null;
  if (round !== undefined && (!modern || snapshot.base.lotEdition < 12 || (game.phase !== 'inspection' && !(game.phase === 'result' && game.receipt.outcome === 'passed')) ||
    !validRound(round, game.lot, game.lotSeed ?? 0, game.bank, economyFor(snapshot.base).advancePrice))) return null;
  if (game.phase === 'result' && round && (round.elapsed < auctionCloseAt - 1 || round.bids.at(-1) === 'player')) return null;
  if (tourStop !== undefined && (snapshot.base.lotEdition < 14 || !('lot' in game) || game.lotNumber < tourStop ||
      lastAuctionNumber !== undefined || !outingAvailable(snapshot.calendar.period))) return null;
  const latestLot = lastAuctionNumber ?? game.lotNumber;
  if (lastAuctionNumber !== undefined && (game.phase !== 'reveal' || latestLot < game.lotNumber || latestLot > game.revision)) return null;
  if (parkedLots !== undefined) {
    if (!Array.isArray(parkedLots) || parkedLots.length > latestLot) return null;
    const seen = new Set<number>();
    for (const parked of parkedLots) {
      if (!isRecord(parked) || !isRecord(parked.game) || parked.game.phase !== 'reveal' ||
          typeof parked.legacyLot !== 'boolean' || !isLotEdition(parked.lotEdition, modern) ||
          !isStage3State(parked.game,
            economyFor({ legacyLot: parked.legacyLot, lotEdition: parked.lotEdition }), true)) return null;
      const { lotNumber, revision } = (parked as unknown as ParkedLot).game;
      if (lotNumber > latestLot || revision >= game.revision || seen.has(lotNumber) ||
          ('lot' in game && lotNumber === game.lotNumber) || snapshot.base.deals.some(deal => deal.lotNumber === lotNumber)) return null;
      seen.add(lotNumber);
    }
  }
  if (jobUnlocked !== undefined && (jobUnlocked !== true || snapshot.base.base.game.phase !== 'recovery')) return null;
  const familyDate = savedDate === undefined && snapshot.base.base.relationshipStep !== 'unmet'
    ? scheduleFamilyDate(snapshot.calendar.day) : savedDate ?? null;
  if (!isFamilyDate(familyDate, snapshot)) return null;
  const reviews = snapshot.base.reviews;
  const normalized = reviews ? { ...snapshot.base, reviews: reviews.map(updateLegacyReview) } : snapshot.base;
  const state: Stage7State = { ...snapshot, ...(tourRosterSeed !== undefined ? {tourRosterSeed} : {}), ...(tourUnloading ? {tourUnloading} : {}), ...(priorPurchaseDays !== undefined ? {priorPurchaseDays} : {}), ...(paidBalance !== undefined ? {paidBalance} : {}), ...(receipts ? {receipts} : {}), ...(recoveryWeek !== undefined ? { recoveryWeek } : {}), ...(reviewAllowance ? { reviewAllowance: { week:Number(reviewAllowance.week), count:Number(reviewAllowance.count) } } : {}), ...(videoWallet ? { videoWallet: { coins:Number(videoWallet.coins), week:Number(videoWallet.week), count:Number(videoWallet.count) } } : {}), ...(tourStop ? { tourStop } : {}), ...(cityBonusTenths !== undefined ? { cityBonusTenths } : {}), ...(round ? { round } : {}), base: normalized, paidVisit, familyDate, ...(jobUnlocked === true ? { jobUnlocked } : {}),
    ...(life ? { life } : {}),
    ...(car ? { personalCar: car.id } : {}), ...(cityVisit === true ? { cityVisit } : {}),
    ...(fleet ? { fleet } : {}), ...(phone ? { phone } : {}),
    ...(bonusAuctionUsed === true ? { bonusAuctionUsed } : {}),
    ...(Array.isArray(parkedLots) ? { parkedLots } : {}), ...(lastAuctionNumber === undefined ? {} : { lastAuctionNumber }) };
  if (legacyPhone && (life || normalized.base.relationshipStep !== 'unmet')) return { ...state, phone: initialPhone(state) };
  if (normalized.base.relationshipStep === 'movedIn' && state.phone) {
    const { datingSince: _start, relationshipContactDay: _contact, relationshipDiscussion: _discussion, ...rest } = state.phone;
    return { ...state, phone: { ...rest, consent: 'close', milestone: true } };
  }
  if (vkSmallAdWeek !== undefined && vkSmallAdWeek > weekOf(state.calendar.day)) return null;
  if (vkAdCooldown && Object.values(vkAdCooldown).some(day => typeof day !== 'number' || day > state.calendar.day)) return null;
  return { ...state, ...(adPacks ? { adPacks } : {}), ...(vkSmallAdWeek !== undefined ? { vkSmallAdWeek } : {}),
    ...(vkAdCooldown ? { vkAdCooldown: vkAdCooldown as NonNullable<Stage7State['vkAdCooldown']> } : {}) };
}

function upgradeStorage(state: Stage7State | null): Stage7State | null {
  if (!state) return null;
  const base = { ...state.base, legacyExcess: 0 };
  return { ...state, base: { ...base, legacyExcess: projectedExcess(base) } };
}

function resizeInventory(state: Stage7State | null): Stage7State | null {
  if (!state) return null;
  const resize = (item: OwnedItem): OwnedItem => {
    if (item.size !== 4) return item;
    return /сундук/i.test(item.name) ? { ...item, size: 2, position: 'shelf' } : { ...item, size: 3 };
  };
  const base = { ...state.base, items: state.base.items.map(resize) };
  return {
    ...state,
    base: base.legacyExcess === undefined ? base : { ...base, legacyExcess: projectedExcess(base) },
    flea: { ...state.flea, items: state.flea.items.map(resize) },
  };
}

function decodeWithFlea(serialized: string | null): Stage7State | null {
  if (serialized === null) return null;
  try {
    const value: unknown = JSON.parse(serialized);
    if (isRecord(value)) {
      if (value.version === version || value.version === 15 || value.version === 14 || value.version === 13 || value.version === 12)
        return readStage7(value.state, fleaCapacity, false, true);
      if (value.version === 11 || value.version === 10 || value.version === 9) {
        return readStage7(value.state, fleaCapacity, false, true, true);
      }
      if (value.version === 8) return upgradeStorage(readStage7(value.state));
      if (value.version === 7) return upgradeStorage(readStage7(value.state, fleaCapacity, true));
      if (value.version === 6) return upgradeStorage(readStage7(value.state, 4, true));
    }
    const previous = decodeStage5(serialized);
    if (!previous) return null;
    const migrated = migrateStage5(previous);
    return upgradeStorage(previous.base.relationshipStep === 'unmet' ? migrated : { ...migrated, phone: initialPhone(migrated) });
  } catch {
    return null;
  }
}

function decode(serialized: string | null): Stage7State | null {
  const state = resizeInventory(decodeWithFlea(serialized));
  if (!state || (!state.flea.items.length && !state.flea.visit && !state.flea.baggageSelection.length)) return state;
  const { base, flea } = state;
  const game = base.base.game;
  const selected = game.phase === 'reveal' || game.phase === 'baggageInventory'
    ? openCargoItems(game).filter(item => base.cargo.includes(item.id)) : [];
  let jewelry = storageUsage([...base.items, ...selected], true);
  const returned = flea.items.map((item): OwnedItem => {
    if (item.position !== 'jewelryBox') return item;
    if (jewelry + item.size > jewelryLimit(base)) return { ...item, position: 'shelf' };
    jewelry += item.size;
    return item;
  });
  const restored = { ...base, items: [...base.items, ...returned], legacyExcess: 0 };
  return {
    ...state, base: { ...restored, legacyExcess: projectedExcess(restored) },
    flea: { ...flea, items: [], baggageSelection: [], visit: null },
  };
}

export function load(storage: SaveStorage): LoadResult<Stage7State> {
  return loadSnapshot(storage, decode);
}

export { decode as decodeStage7Snapshot };

function stage7Snapshot(state: Stage7State) {
  const modern = state.base.legacyExcess !== undefined;
  return readStage7(state, fleaCapacity, false, modern)
    ? { version: modern ? version : 8, state }
    : null;
}

export function encodeStage7Snapshot(state: Stage7State): string | null {
  const snapshot = stage7Snapshot(state);
  return snapshot ? JSON.stringify(snapshot) : null;
}

export function save(storage: SaveStorage, state: Stage7State): SaveResult {
  const snapshot = stage7Snapshot(state);
  if (!snapshot) return { ok: false, message: 'Не удалось проверить новое сохранение. Повторите действие.' };
  if (state.base.legacyExcess !== undefined) {
    try {
      for (const slot of [SAVE_KEY, BACKUP_KEY]) {
        const old = storage.getItem(slot);
        if (!old) continue;
        let header;
        try { header = JSON.parse(old); } catch { continue; }
        if (!header || !Number.isInteger(header.version) || header.version >= version) continue;
        const key = SAVE_KEY + `.before-v${Math.max(9, header.version + 1)}`;
        if (storage.getItem(key) === null && decode(old)) storage.setItem(key, old);
      }
    } catch { return { ok: false, message: 'Не удалось сохранить резервную копию перед обновлением.' }; }
  }
  return writeSnapshot(storage, snapshot, decode);
}

export function resetSave(storage: SaveStorage, fresh: Stage7State): SaveResult {
  const serialized = JSON.stringify({ version, state: fresh });
  try {
    const backup = storage.getItem(BACKUP_KEY);
    storage.setItem(BACKUP_KEY, serialized);
    try {
      storage.setItem(SAVE_KEY, serialized);
    } catch {
      storage.setItem(BACKUP_KEY, backup ?? storage.getItem(SAVE_KEY) ?? '');
      throw new Error('Primary save failed');
    }
    return { ok: true };
  } catch {
    return { ok: false, message: 'Не удалось начать заново. Повторите действие.' };
  }
}

export function applySavedCommand(storage: SaveStorage, state: Stage7State, command: Stage7Command,
  indoorTutorialBike = false, allowPaidBids = false): SavedCommandResult<Stage7State> {
  const next = applyCommand(state, command, indoorTutorialBike, allowPaidBids);
  if (next === state) return { kind: 'ignored', state };
  const result = save(storage, next);
  return result.ok ? { kind: 'saved', state: next } : { kind: 'failed', state, message: result.message };
}
