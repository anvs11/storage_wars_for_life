import { familyOccasion } from '../game/stage7-family';
import type { Stage7Dispatch, Stage7View } from '../game/stage7-engine';
import { outingAvailable, periodNames, waitLabels } from '../game/stage7-calendar';
import { mountOwnedTransport } from './owned-transport';
import { actionButton, bankFor, element, replaceScreen, rubles } from './dom';
import { mountStage5 } from './mount';
import { relationshipGoalFor } from './relationship';
import { mountPaidVisit } from './stage7-trip';
import { auctioneerLine, clearInspection, showInspection } from './auction-bidders';
import type { SoundEffect } from './auction-audio';
import { personalCarPicture, vehicleName, vehiclePicture } from './vehicle';
import { mountLife } from './life';
import { yards } from './yards';
import './stage7.css';

const primary = 'garage__button garage__button--primary';
const shortWeekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

function addVkCalendar(header: Element | null, calendar: Stage7View['calendar']) {
  if (!header) return;
  const line = element('p', 'yard-clock vk-calendar');
  const weekday = element('abbr', '', shortWeekdays[(calendar.day - 1) % 7]!);
  weekday.title = calendar.weekday;
  line.append(weekday, element('span', '', `День ${calendar.day} · ${periodNames[calendar.period]}`),
    element('span', '', `· Выезды: ${calendar.remainingOutings}`));
  if (calendar.bonusAuction) {
    const bonus = calendar.bonusAuction === 'available' ? 'Доступен вечерний аукцион' : 'Вечерний аукцион использован';
    const label = element('span', 'vk-calendar__bonus', bonus);
    line.append(label);
  }
  const bank = header.querySelector('.garage__bank');
  if (bank) bank.before(line);
  else header.append(line);
}

function familyDatePanel(view: Stage7View, dispatch: Stage7Dispatch): HTMLElement | null {
  const { screen, calendar, familyDate: date } = view;
  if (!date || (screen.phase !== 'home' && screen.phase !== 'relationship')) return null;
  const expectedRevision = screen.revision;
  const panel = element('section', 'garage__panel stage7__occasion');
  panel.setAttribute('aria-label', 'Семейная дата');
  const affection = date.affection > 0 ? `+${date.affection}` : date.affection < 0 ? '−1' : '0';
  panel.append(element('h2', 'garage__heading', familyOccasion), element('p', 'hub__detail', `Реакция на семейную дату · ${affection}`));
  if (date.outcome === 'pending') {
    const daysAway = date.day - calendar.day;
    const when = daysAway === 0 ? 'Сегодня' : daysAway === 1 ? 'Завтра, в воскресенье' : 'В воскресенье';
    panel.append(element('p', 'hub__detail', `${when} · день ${date.day}`),
      element('p', 'hub__detail', `Букет за ${rubles(date.price)} · отношение +1 при поздравлении, −1 при пропуске`));
    if (date.advancesStory) panel.append(element('p', 'hub__detail', 'Этот же букет продвинет историю к приглашению в кино.'));
    if (daysAway === 0) {
      if (screen.bank < date.price) panel.append(element('p', 'hub__reason', `Не хватает ${rubles(date.price - screen.bank)}.`));
      if (screen.bank >= date.price && (screen.phase === 'home' || !date.advancesStory)) {
        panel.append(actionButton(`Поздравить с цветами за ${rubles(date.price)}`, primary,
          () => dispatch({ type: 'giveBirthdayFlowers', expectedRevision })));
      }
    }
  } else if (date.outcome === 'celebrated') {
    panel.append(element('p', 'stage5__copy', '«Спасибо за цветы. Мне приятно, что ты вспомнил!»'));
  } else {
    panel.append(element('p', 'stage5__copy', '«В день рождения я ждала, что ты заглянешь».'));
  }
  if (screen.phase === 'home') {
    if (date.nextGoal) panel.append(element('h3', 'hub__name', 'Следующий шаг истории'),
      relationshipGoalFor(date.nextGoal, date.status, screen.bank));
    panel.append(actionButton(date.step === 'movedIn' ? 'Открыть эпилог' : 'К истории с соседями', 'garage__button stage7__occasion-story',
      () => dispatch({ type: 'openRelationship', expectedRevision })));
  }
  return panel;
}

export function mountStage7(root: HTMLElement, view: Stage7View, dispatch: Stage7Dispatch, animateVisit = false,
  openShop?: () => void, play: (cue: SoundEffect) => void = () => {}, showShopInHub = false): void {
  const { screen, calendar, paidVisit } = view;
  const vkDev = Boolean(root.closest('[data-game-compact]'));
  const vkAuction = vkDev && (screen.phase === 'inspection' || screen.phase === 'bidding');
  if (screen.phase !== 'inspection') clearInspection(root);
  const lifeFocus = root.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.lifeFocus : undefined;
  const expectedRevision = screen.revision;
  if (screen.phase === 'job') {
    const page = element('section', 'garage');
    const header = element('header', 'garage__header');
    const title = element('h1', 'garage__title', 'Недостаточно средств');
    title.tabIndex = -1;
    header.append(title, bankFor(screen.bank));
    if (vkDev) addVkCalendar(header, calendar);
    const panel = element('section', 'garage__panel');
    panel.append(element('p', '', `Стартовая ставка ${rubles(screen.minimumBid)}. Не хватает ${rubles(screen.reward)}.`));
    if (openShop) panel.append(actionButton('Магазин монет', primary, openShop));
    if (view.recoveryReason) panel.append(element('p', '', view.recoveryReason));
    else panel.append(actionButton('Получить стартовый капитал', 'garage__button', () => dispatch({type:'recoverCapital', expectedRevision})));
    panel.append(actionButton('Вернуться домой', 'garage__button', () => dispatch({ type: 'navigate', room: 'home', expectedRevision })));
    page.append(header, panel);
    replaceScreen(root, page, title);
    return;
  }
  const returningToRest = screen.phase === 'home' && root.contains(document.activeElement)
    && document.activeElement?.getAttribute('data-screen-focus') === 'rest';
  if (paidVisit?.open) {
    mountPaidVisit(root, paidVisit.record, {
      bank: screen.bank, revision: screen.revision, calendar, relationship: screen.phase === 'relationship',
      vehicle: view.vehicle, house: paidVisit.record.houseLevel ?? view.life.home.level,
      ...(view.personalCar ? { personalCar: view.personalCar } : {}),
    }, dispatch, animateVisit);
    return;
  }
  if (calendar.period === 'night') {
    const night = element('section', 'garage');
    const header = element('header', 'garage__header');
    const title = element('h1', 'garage__title', 'Ночь дома');
    title.tabIndex = -1;
    header.append(title, bankFor(screen.bank));
    if (vkDev) addVkCalendar(header, calendar);

    const wake = actionButton('Проснуться', primary, () => dispatch({ type: 'wakeUp', expectedRevision }));
    wake.dataset.screenFocus = 'wake-up';
    if (vkDev) {
      night.classList.add('vk-night');
      const scene = element('div', 'vk-night__scene');
      scene.setAttribute('aria-hidden', 'true');
      scene.style.setProperty('--night-yard', `url("${yards[view.life.home.level].image}")`);
      const wakePanel = element('div', 'vk-night__controls');
      wakePanel.append(element('p', '', 'Утром будут доступны новые выезды.'), wake);
      night.append(header, scene, wakePanel);
    } else {
      const sky = element('div', 'stage7__sky');
      sky.setAttribute('aria-hidden', 'true');
      sky.append(element('span', 'stage7__moon'), element('span', 'stage7__sun'));
      night.append(header, sky, wake);
    }
    replaceScreen(root, night, title);
    return;
  }

  const previousTransport = root.querySelector<HTMLElement>('.owned-transport')?.dataset;
  const transportFocus = (document.activeElement as HTMLElement | null)?.dataset.transportFocus;
  const previousAuctionFocus = (document.activeElement as HTMLElement | null)?.dataset.garageFocus;
  const advanceTour = (result?: string) => {
    if (root.querySelector('.tour-curtain')) return;
    const scene = root.querySelector<HTMLElement>('.door-picture') ?? root.querySelector<HTMLElement>('.stage5__close, .garage__scene') ?? root;
    const curtain = element('div', 'tour-curtain');
    curtain.setAttribute('role', 'status');
    const host = root.querySelector<HTMLElement>('.auctioneer p');
    const announced = result !== undefined && host !== null;
    if (announced) {
      host.textContent = result;
      host.parentElement?.setAttribute('data-auctioneer-state', 'sold');
      if (screen.phase === 'cargo') {
        const gavel = element('i', 'auction-call__gavel');
        gavel.setAttribute('aria-hidden', 'true');
        host.prepend(gavel);
      }
      root.querySelector('.garage__bank')?.replaceWith(bankFor(screen.bank));
    }
    curtain.textContent = announced ? '' : result ?? 'Гараж закрывается';
    scene.append(curtain);
    root.querySelectorAll<HTMLElement>('.auction-layout button, .cargo-target').forEach(button => { button.inert = true; });
    function closeDoor() {
      if (!curtain.isConnected) return;
      if (root.inert || document.hidden) {
        window.setTimeout(closeDoor, 150);
        return;
      }
      play('door-close');
      const returning = !view.tour?.possible;
      root.classList.toggle('tour-returning', returning);
      root.classList.add('tour-moving');
      function finishTour() {
        if (!curtain.isConnected) return;
        if (root.inert || document.hidden) {
          window.setTimeout(finishTour, 150);
          return;
        }
        const departing = root.firstElementChild;
        root.classList.remove('tour-moving', 'tour-returning');
        curtain.remove();
        root.querySelectorAll<HTMLElement>('.auction-layout button, .cargo-target').forEach(button => { button.inert = false; });
        dispatch({ type: 'advanceTour', expectedRevision });
        if (root.firstElementChild !== departing) {
          root.querySelector('.door-picture, .stage5__close, .yard-hero')?.classList.add(returning ? 'tour-arriving-home' : 'tour-arriving');
        }
      }
      window.setTimeout(finishTour, 1100);
    }
    if (announced) window.setTimeout(closeDoor, 1300);
    else closeDoor();
  };
  if ((screen.phase === 'cargo' && !screen.baggage && view.canParkLot && !screen.items.some(i => i.selected)) ||
      (screen.phase === 'result' && (view.tour || view.closingCall))) {
    if (!root.querySelector('.door-picture')) mountStage5(root, screen, dispatch, calendar);
    advanceTour(screen.phase === 'cargo' ? `Лот ваш за ${rubles(screen.purchasePrice)}!` : view.closingCall);
    return;
  }
  mountStage5(root, screen, dispatch, calendar);
  if (screen.phase === 'cargo' && !view.canParkLot && view.parkedLots.some(lot => lot.lotNumber > screen.lotNumber)) {
    const finish = root.querySelector<HTMLButtonElement>('[data-screen-focus="finish"]');
    if (finish) finish.textContent = 'Груз уложен · к следующей покупке';
  }
  if (screen.phase === 'hub') {
    const section = root.querySelector('.hub__section');
    section?.querySelector('.hub__grid')?.before(element('p','hub__detail',`${vehicleName[view.vehicle.model]} · мест для груза: ${view.vehicle.capacity} · для ставок: ${rubles(view.auctionBank)}`));
    if (openShop && showShopInHub) {
      section?.querySelector('.hub__grid')?.before(actionButton('Магазин монет', 'garage__button hub-shop', openShop));
    } else if (openShop && screen.auctions.some(a=>a.availability === 'fundsLocked' || a.availability === 'recovery'))
      section?.append(actionButton('Бесплатные монеты и магазин','garage__button',openShop));
  }
  if (view.closingCall) {
    const heading = root.querySelector('.garage__panel h2');
    if (heading) heading.textContent = view.closingCall;
  }
  if (view.auction && screen.phase === 'inspection') {
    const auction = view.auction;
    const panel = root.querySelector<HTMLElement>('.auction-layout > .garage__panel')!;
    const controls = panel.querySelector('.garage__controls')!;
    let bid = controls.querySelector<HTMLButtonElement>('[data-garage-focus="bid"]');
    if (!bid) {
      bid = actionButton('', primary, () => dispatch({ type: 'bid', expectedRevision }));
      bid.type = 'button';
      bid.dataset.garageFocus = 'bid';
      controls.prepend(bid);
      panel.querySelector('.garage__prompt')?.remove();
    }
    const leading = auction.leader === 'player';
    const items = root.querySelector<HTMLElement>('.door-picture .garage__items');
    if (items && auction.running) items.inert = true;
    if (!auction.running) {
      bid.remove();
      showInspection(root, root.querySelector<HTMLElement>('.door-picture')!, screen.lotNumber,
        auction.participants.filter(p => p.id !== 'player').map(p => p.name), (view.tour?.stop ?? 1) > 1,
        () => dispatch({ type: 'startAuction', expectedRevision }),
        advanceTour, play);
    } else {
      bid.textContent = leading ? 'Ваша ставка лидирует' : 'Ставка ' + rubles(auction.ask);
      bid.disabled = leading || auction.skipped || auction.ask > view.auctionBank;
    }
    const pass = controls.querySelector<HTMLButtonElement>('[data-garage-focus="pass"]');
    const leave = actionButton('Пропустить гараж', 'garage__button', () => advanceTour());
    leave.disabled = leading;
    leave.hidden = !auction.running;
    leave.dataset.garageFocus = 'pass';
    if (pass) pass.replaceWith(leave);
    else controls.append(leave);
    if (previousAuctionFocus === 'pass') leave.focus({ preventScroll: true });
    if (auction.running) {
      controls.classList.add('auction-decisions');
      panel.parentElement?.append(controls);
    }
    panel.querySelector('.garage__prompt')?.remove();
    if (auction.running && auction.ask > view.auctionBank && !leading) {
      const note = element('p', 'garage__prompt', `Для ставки нужно ${rubles(auction.ask)}, для торгов доступно ${rubles(view.auctionBank)}.`);
      if (vkAuction) controls.prepend(note);
      else panel.append(note);
    }
    const line = panel.querySelector('.auctioneer p');
    if (auction.running && line?.parentElement) {
      const host = line.parentElement;
      line.textContent = auctioneerLine(auction);
      root.querySelector('.auction-layout')?.append(host);
    } else if (line?.parentElement) line.parentElement.hidden = true;
    root.querySelectorAll<HTMLElement>('.auction-bidder').forEach((row, index) => {
      const participant = auction.participants[index];
      if (!participant) return;
      const leader = participant.id === auction.leader;
      row.dataset.bidderState = leader ? 'leading' : participant.out ? 'out' : 'waiting';
      const speech = row.querySelector('.auction-bidder__speech')!;
      speech.textContent = participant.out ? (participant.amount ? 'Пас · ' + rubles(participant.amount) : 'Пас') : participant.amount === undefined ? '' : (leader ? (auction.elapsed === 0 ? 'Здесь! · ' : 'Лидер · ') : '') + rubles(participant.amount);
    });
  }
  if (screen.phase === 'market' && view.showroom) {
    const vehicles = element('section', 'stage5__market market-vehicles');
    for (const car of [...view.showroom.work, ...view.showroom.personal].filter(car => car.owned)) {
      const card = element('article', 'garage__panel market-card');
      card.dataset.category = 'vehicle';
      card.dataset.price = String(car.resale);
      const overview = element('div', 'market-card__overview');
      const target = car.target;
      overview.append(target.category === 'work' ? vehiclePicture(target.model) : personalCarPicture(target.model));
      const copy = element('div', 'market-card__copy');
      copy.append(element('h2', 'garage__heading', car.name), element('p', 'market-description', car.classLabel),
        element('strong', 'market-price', rubles(car.resale)), element('p', '', 'Предложение выкупа'));
      overview.append(copy);
      card.append(overview);
      if (car.saleBlock) card.append(element('small', '', car.saleBlock));
      else {
        const confirm = element('details', 'market-card__details');
        confirm.append(element('summary', '', 'Продать транспорт'), actionButton('Подтвердить за ' + rubles(car.resale), primary,
          () => dispatch({ type: 'sellVehicle', target, expectedRevision })));
        card.append(confirm);
      }
      vehicles.append(card);
    }
    root.querySelector('.market-content > .stage5__market')?.before(vehicles);
  }
  if (screen.phase === 'car' && view.showroom) {
    mountOwnedTransport(root, view, dispatch, previousTransport, transportFocus);
  }
  if (vkDev && !['opening', 'story'].includes(screen.phase)) addVkCalendar(root.querySelector('.garage__header'), calendar);
  else if (screen.phase === 'home') root.querySelector('.garage__header')?.prepend(
    element('p', 'yard-clock', `День ${calendar.day} · ${periodNames[calendar.period]}`));
  if (view.auctionTransport) {
    const { garageFree, tutorialDelivery, longLoad } = view.auctionTransport;
    const transport = element('div', 'auction-transport');
    transport.append(vehiclePicture(view.vehicle.model, view.vehicle.trailer));
    const notes = element('div', '');
    notes.append(element('strong', '', vehicleName[view.vehicle.model]),
      element('p', '', `Мест в транспорте: ${view.vehicle.capacity} · свободно в гараже: ${garageFree}`));
    if (tutorialDelivery) notes.append(element('p', '', 'Учебный велосипед доставят к воротам бесплатно.'));
    if (longLoad) notes.append(element('p', '', `Для находки «${longLoad}» понадобится пикап или фургон.`));
    transport.append(notes);
    if (vkAuction) {
      const cargo = element('details', 'vk-auction-transport');
      cargo.append(element('summary', '', 'Вывоз'), transport);
      root.querySelector('.garage__header')?.append(cargo);
    } else root.querySelector('.auction-layout')?.after(transport);
  }
  if (screen.phase === 'opening') return;
  const panel = element('section', 'garage__panel stage7__calendar');
  panel.setAttribute('aria-label', 'Игровой календарь');
  const summary = element('div', 'stage7__summary');
  summary.append(
    element('strong', '', `${calendar.weekday}, день ${calendar.day} · ${periodNames[calendar.period]}`),
    element('p', 'hub__detail', `Выезды до вечера · ${calendar.remainingOutings}`),
  );
  panel.append(summary);
  if (screen.phase === 'inspection') {
    const stop = view.tour?.stop ?? 1;
    const total = view.tour && view.auctionBank >= view.tour.nextPrice ? 3 : stop;
    const badge = element('strong', 'tour-count', `${stop}/${total}`);
    badge.setAttribute('aria-label', 'Гараж ' + badge.textContent);
    root.querySelector('.door-picture')?.append(badge);
  }
  if (calendar.bonusAuction) summary.append(element('p', 'hub__detail', calendar.bonusAuction === 'available'
    ? 'Доступен вечерний аукцион' : 'Вечерний аукцион использован'));
  if (screen.phase === 'home') {
    if (paidVisit && !vkDev) panel.append(actionButton('Фото последней поездки', 'garage__button',
      () => dispatch({ type: 'openVisitPhoto', expectedRevision })));
    if (outingAvailable(calendar.period)) {
      const label = `Подождать ${waitLabels[calendar.period]}`;
      const wait = actionButton(vkDev ? 'Дождаться ночи' : label, 'garage__button',
        () => dispatch({ type: vkDev ? 'waitUntilNight' : 'waitUntilNextPeriod', expectedRevision }));
      if (vkDev) {
        wait.classList.add('vk-yard-time');
        wait.dataset.screenFocus = 'wait-night';
        root.querySelector('.yard-footer')?.prepend(wait);
      } else panel.append(wait);
    }
  }
  const scene = root.querySelector(':scope > .garage');
  if (!vkDev) {
    if (view.auctionTransport) scene?.querySelector('.auction-transport')?.before(panel);
    else if (['garage', 'home', 'inspection', 'bidding', 'relationship'].includes(screen.phase)) scene?.append(panel);
    else if (!['car', 'market', 'inbox'].includes(screen.phase)) scene?.querySelector('.garage__header')?.after(panel);
  }
  if (view.canParkLot && screen.phase === 'cargo') {
    const action = actionButton('Отложить разбор и вернуться к торгам', 'garage__button',
      () => dispatch({ type: 'parkLot', expectedRevision }));
    scene?.querySelector('.stage5__layout > .stage5__stack:last-child')?.append(action);
  }
  if (view.parkedLots.length && ['home', 'garage', 'hub'].includes(screen.phase)) {
    const parked = element('section', 'garage__panel stage7__parked');
    parked.append(element('h2', 'garage__heading', 'Купленные гаражи'));
    for (const lot of view.parkedLots) {
      parked.append(actionButton(`Разобрать лот №${lot.lotNumber} · куплен за ${rubles(lot.purchasePrice)}`, 'garage__button',
        () => dispatch({ type: 'resumeLot', expectedRevision, lotNumber: lot.lotNumber })));
    }
    scene?.querySelector(screen.phase === 'home' ? '.yard-hero' : '.garage__header')?.after(parked);
  }
  if (calendar.period === 'evening' && ['home', 'garage', 'car', 'market', 'inbox', 'hub'].includes(screen.phase)) {
    const atHome = screen.phase === 'home';
    const rest = actionButton(atHome ? 'Лечь спать' : 'Домой отдыхать', primary, () => {
      dispatch(atHome ? { type: 'sleep', expectedRevision } : { type: 'navigate', room: 'home', expectedRevision });
    });
    rest.dataset.screenFocus = 'rest';
    const notice = element('section', 'garage__panel stage7__rest');
    const extraAuction = calendar.bonusAuction === 'available';
    notice.append(element('h2', '', extraAuction ? 'Вечерний аукцион или отдых' : 'Пора отдохнуть'),
      element('p', '', extraAuction ? 'На улучшенном пикапе можно успеть на ещё одни торги.'
        : 'Герой устал. После сна снова будут доступны выезды.'), rest);
    const auctionLink = scene?.querySelector('[data-screen-focus="auctions"]');
    if (!extraAuction && auctionLink instanceof HTMLButtonElement) {
      auctionLink.disabled = true;
      auctionLink.textContent = 'Торги завтра';
    }
    if (atHome && vkDev) {
      rest.textContent = 'Спать';
      rest.className = 'garage__button vk-yard-time';
      rest.title = notice.querySelector('p')?.textContent ?? '';
      scene?.querySelector('.yard-footer')?.prepend(rest);
    } else if (atHome) scene?.querySelector('.yard-hero')?.after(notice);
    else scene?.querySelector('.garage__header')?.after(notice);
    if (returningToRest) rest.focus({ preventScroll: true });
  }
  const datePanel = familyDatePanel(view, dispatch);
  if (datePanel) {
    if (vkDev) scene?.append(datePanel);
    else panel.after(datePanel);
  }
  mountLife(root, view, dispatch, lifeFocus);
  if (vkDev && screen.phase === 'home') {
    const sections = [...(datePanel ? [datePanel] : []), ...root.querySelectorAll<HTMLElement>(':scope > .garage .life-home')];
    if (sections.length || view.life.canOpen) {
      const story = element('dialog', 'vk-neighbor-dialog');
      const heading = element('h2', 'garage__heading', 'История соседки');
      heading.id = 'vk-neighbor-title';
      story.setAttribute('aria-labelledby', heading.id);
      datePanel?.querySelector('.stage7__occasion-story')?.remove();
      const close = actionButton('Закрыть', 'garage__button', () => story.close());
      const enter = actionButton('История соседки', 'garage__button vk-neighbor-entry', () => {
        story.showModal();
        close.focus({ preventScroll: true });
      });
      story.append(heading, ...sections);
      if (view.life.canOpen && !sections.some(section => section.querySelector('[data-life-focus="openRelationship"]')))
        story.append(actionButton('К истории с соседями', 'garage__button',
          () => dispatch({ type: 'openRelationship', expectedRevision })));
      story.append(close);
      story.addEventListener('close', () => enter.focus({ preventScroll: true }));
      scene?.querySelector('.yard-footer')?.append(enter);
      scene?.append(story);
    }
  }
  if (screen.phase === 'home' && root.closest('[data-game-layout]')) {
    const hero = scene?.querySelector('.yard-hero');
    const yard = hero?.querySelector('.yard-scene');
    if (!scene || !hero || !yard) return;
    const frame = element('div', 'vk-yard-frame');
    yard.before(frame);
    frame.append(yard);
    const controls = element('div', 'vk-yard-controls');
    const actions = element('div', 'vk-yard-actions');
    const focused = document.activeElement;
    actions.append(...scene.querySelectorAll(':scope > :is(.stage7__rest, .stage7__parked, .stage7__occasion, .life-home)'));
    if (!vkDev) actions.prepend(panel);
    else {
      actions.prepend(...panel.querySelectorAll('button'));
      panel.remove();
    }
    controls.append(actions);
    hero.append(controls);
    if (focused instanceof HTMLElement && controls.contains(focused)) focused.focus({ preventScroll: true });
  }
}
