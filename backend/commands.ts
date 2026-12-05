import { lifeChoices } from '../src/game/life';
import { personalCars } from '../src/game/personal-cars';
import { phoneChoices } from '../src/game/phone';
import { jobStations, roomNames } from '../src/game/stage5-contract';
import type { Stage7Command } from '../src/game/stage7-engine';
import { trailerIds, transportModels } from '../src/game/transport';
import { record, RequestError } from './signatures';

type Validator = (value: unknown) => boolean;
type Fields = Record<string, Validator>;
type ClientCommand = Exclude<Stage7Command, { type: 'grantPurchase' | 'waitUntilNight' }> |
  { type: 'restart'; expectedRevision: number };

const oneOf = (...values: readonly unknown[]): Validator => value => values.includes(value);
const optional = (validator: Validator): Validator => value => value === undefined || validator(value);
const string: Validator = value => typeof value === 'string' && value.length > 0 && value.length <= 2048;
const integer: Validator = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const boolean: Validator = value => typeof value === 'boolean';
const item = { itemId: string };
const offer = { listingId: string, offerId: string };
const workModel = oneOf(...transportModels);
const personalCar = oneOf(...personalCars.map(car => car.id));
const target = (mode?: 'vehicles' | 'trailers'): Validator => value => {
  if (!record(value) || Object.keys(value).length !== 2) return false;
  if (value.category === 'trailers') return mode !== 'vehicles' && oneOf(...trailerIds)(value.model);
  if (mode === 'trailers') return false;
  return value.category === 'work' ? workModel(value.model) : value.category === 'personal' && personalCar(value.model);
};

const commands = {
  inspect: item, bid: {}, pass: {}, sellAll: {}, nextLot: {}, storyNext: {}, skipStory: {}, confirmRent: {},
  openBox: { boxId: string }, sellItem: item, sortGarage: {}, callAirport: {}, buyBaggage: {}, returnToHub: {},
  enterAuction: { tier: oneOf('ordinary', 'selected', 'antique') },
  spend: { offerId: oneOf('diner', 'dinerWithTip', 'cinema', 'restaurant', 'theater', 'home', 'car') },
  openRelationship: {}, meetNeighbor: {}, buyFlowers: {}, inviteToCinema: {}, inviteToDinner: {}, confirmMoveIn: {},
  navigate: { room: oneOf(...roomNames, 'auctions') },
  instantSale: item, toggleCargo: item, discardItem: item, finishCargo: { leaveRemaining: boolean },
  publish: { ...item, price: integer }, readOffer: offer, acceptOffer: offer, sortItem: { station: oneOf(...jobStations) },
  buyCapacity: { target: oneOf('garage', 'car', 'shelves') }, buyHouse: { level: oneOf(2, 3, 4, 5) },
  upgradeTransport: { upgrade: oneOf('restoreZhiguli', 'buyPickup', 'buyVan', 'buyHeavy',
    'reinforceSuspension', 'tuneEngine', 'highSideTrailer', 'containerTrailer') },
  repairItem: item, counterOffer: { ...offer, price: integer }, messageBuyer: { ...offer, text: string },
  cancelListing: { listingId: string }, receiveBaggage: {}, waitForBuyer: {}, claimJob: {},
  phone: { choice: oneOf(...phoneChoices), target: optional(integer), sceneId: optional(string),
    channel: optional(oneOf('neighbor', 'antique', 'tools', 'premium')), itemId: optional(string) },
  recoverCapital: {}, nextGarageOnTour: {}, leaveAuction: {}, startAuction: {}, auctionTick: {}, skipAsk: {},
  waitUntilNextPeriod: {}, sleep: {}, wakeUp: {}, openVisitPhoto: {}, closeVisitPhoto: {}, giveBirthdayFlowers: {},
  authorizeJob: {}, parkLot: {}, displayTurntable: {}, retrieveTurntable: {}, openReferral: {}, advanceTour: {},
  excludeReview: { index: integer }, creditVideo: { week: integer }, resumeLot: { lotNumber: integer },
  chooseLife: { choice: oneOf(...lifeChoices) }, buyPersonalCar: { car: personalCar },
  buyVehicle: { target: target(), tradeIn: boolean }, sellVehicle: { target: target('vehicles') },
  activateVehicle: { target: target() }, toggleVehicleGoal: { target: target() }, detachTrailer: { target: target('trailers') },
  restart: {},
} satisfies Record<ClientCommand['type'], Fields>;

const fieldsByType: Readonly<Record<string, Fields>> = commands;

export function parseCommand(value: unknown): ClientCommand {
  if (!record(value) || typeof value.type !== 'string' || !Object.hasOwn(fieldsByType, value.type) ||
      !integer(value.expectedRevision)) throw new RequestError(400, 'invalid_command');
  const fields = fieldsByType[value.type]!;
  const ref = value.auctionRef;
  if (ref !== undefined && (value.type === 'restart' || !record(ref) || Object.keys(ref).length !== 2 ||
      !integer(ref.lotNumber) || !integer(ref.offerIndex))) throw new RequestError(400, 'invalid_command');
  if (Object.keys(value).some(key => !['type', 'expectedRevision', 'auctionRef'].includes(key) && !Object.hasOwn(fields, key)) ||
      Object.entries(fields).some(([field, validate]) => !validate(value[field])))
    throw new RequestError(400, 'invalid_command');
  return value as ClientCommand;
}
