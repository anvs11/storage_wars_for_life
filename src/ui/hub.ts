import type { Stage4Command, Stage4Dispatch, Stage4HubView } from '../game/stage4-contract';
import { collectiblePercent } from '../game/stage6-auctions';
import ordinary from './assets/garage-workshop.jpg';
import selected from './assets/garage-selected.jpg';
import antique from './assets/garage-antiques.jpg';
import type { CalendarView } from '../game/stage7-calendar';
import { actionButton, bankFor, rubles, element, replaceScreen } from './dom';


type HubView = Stage4HubView;
type HubOffer = HubView['offers'][number];

function statusFor(view: HubView): HTMLElement {
  const status = element('section', 'hub__status garage__panel');
  const heading = element('h2', 'garage__heading', `Рейтинг · ${view.status} очков`);
  status.append(heading);
  if (view.nextUnlock) {
    const { title, requiredStatus } = view.nextUnlock;
    const progress = element('progress', 'hub__progress');
    progress.max = requiredStatus;
    progress.value = view.status;
    progress.setAttribute('aria-label', `Рейтинг до открытия: ${title}`);
    status.append(progress, element('p', 'hub__detail', `Далее: ${title} · ${requiredStatus} очков`));
  } else {
    status.append(element('p', 'hub__detail', 'Все классы торгов открыты.'));
  }
  return status;
}

export function offerMessage(offer: HubOffer): string {
  switch (offer.availability) {
    case 'owned': return 'Уже куплено';
    case 'statusLocked': return `Нужно ${offer.requiredStatus} очков`;
    case 'fundsLocked': return `Нужно ${rubles(offer.price)} для покупки`;
    case 'ready': return '';
  }
}

export function mountHub(root: HTMLElement, view: HubView, dispatch: Stage4Dispatch, goHome?: () => void, calendar?: CalendarView): void {
  const screen = element('section', 'garage hub');
  const header = element('header', 'garage__header');
  const title = element('h1', 'garage__title', 'Между торгами');
  title.tabIndex = -1;
  header.append(title, bankFor(view.bank));

  function button(label: string, command: Stage4Command, key: string, primary = false): HTMLButtonElement {
    const control = actionButton(label, primary ? 'garage__button garage__button--primary' : 'garage__button',
      () => dispatch(command));
    control.dataset.screenFocus = key;
    return control;
  }

  const auctions = element('section', 'hub__section');
  const auctionList = element('ul', 'hub__grid');
  for (const auction of view.auctions) {
    const card = element('li', 'garage__panel hub__card');
    const image = element('img', 'auction-cover');
    image.src = {ordinary, selected, antique}[auction.tier];
    image.alt = '';
    card.append(image);
    const hasStatus = auction.availability !== 'statusLocked';
    card.append(
      element('h3', 'hub__name', auction.title),
      element('p','hub__detail', {ordinary:'Инструмент и вещи для дома',selected:'Аппаратура и коллекционные вещи',antique:'Антиквариат и предметы с историей'}[auction.tier]),
      element('p','hub__detail', `Украшение в повторных лотах · ${collectiblePercent[auction.tier]}%`),
      element('p', 'hub__detail', `Старт ${rubles(auction.openingBid)}`),
      element('p', 'hub__detail', hasStatus ? 'Доступ по рейтингу открыт' : `Нужно ${auction.requiredStatus} очков`),
    );
    if (auction.availability === 'fundsLocked' || auction.availability === 'recovery') {
      card.append(element('p', 'hub__reason', view.bank < auction.openingBid ? `Не хватает ${rubles(auction.openingBid - view.bank)}` : 'Для ставки нужны заработанные деньги'));
    }
    if ((calendar?.outing !== null || calendar.bonusAuction === 'available') && view.allowedActions.includes('enterAuction') &&
        (auction.availability === 'ready' || auction.availability === 'recovery')) {
      const recover = auction.availability === 'recovery';
      const control = button(recover ? 'Восстановить банк' : 'К осмотру',
        { type: 'enterAuction', tier: auction.tier, expectedRevision: view.revision }, `auction:${auction.tier}`, true);
      control.setAttribute('aria-label', `${control.textContent}: ${auction.title}`);
      card.append(control);
    }
    auctionList.append(card);
  }
  auctions.append(element('h2', 'garage__heading', 'Аукционы'));
  if (calendar) auctions.append(element('p', 'hub__detail', calendar.outing
    ? `Аукцион займёт ${calendar.outing}.` : calendar.bonusAuction === 'available'
      ? 'Улучшенный пикап успеет на один вечерний аукцион.' : 'Следующий аукцион доступен утром.'));
  auctions.append(auctionList);

  if (goHome) {
    const home = actionButton('Вернуться домой', 'garage__button', goHome);
    home.dataset.screenFocus = 'home';
    header.firstElementChild?.after(home);
  }
  screen.append(header, statusFor(view), auctions);
  replaceScreen(root, screen, title);
}
