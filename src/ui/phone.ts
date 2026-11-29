import neighborImage from './assets/relationship-neighbor.jpg';
import { personalCars } from '../game/personal-cars';
import riverside from './assets/visit-riverside.webp';
import { contactStatus } from '../game/phone';
import type { PhoneChoice } from '../game/phone';
import type { Stage7Dispatch, Stage7View } from '../game/stage7-engine';
import type { Room } from '../game/stage5-contract';
import { outingAvailable } from '../game/stage7-calendar';
import { actionButton, element, rubles } from './dom';
import './phone.css';
import { sellerIdentity, sellerProfile } from './seller-profile';

type App = 'home' | 'chat' | 'calls' | 'conversation' | 'meetings' | 'contacts' | 'profile';
const names: Record<App, string> = { home: 'Телефон', chat: 'Личные сообщения', calls: 'Звонки', conversation: 'Разговор', meetings: 'Встречи', contacts: 'Контакты', profile: 'Профиль' };
const playerLines: Partial<Record<PhoneChoice, string>> = {
  reply: 'Спасибо, что спросила. Расскажу, когда увидимся.', text: 'Привет! Как твой день?',
  call: 'Есть минутка поговорить?', answer: 'Привет, теперь могу говорить.',
  declineCall: 'Сегодня не получится созвониться.', apologize: 'Прости, что не предупредил.',
};

export function createPhone(root: HTMLElement, dispatch: Stage7Dispatch) {
  const dialog = element('dialog', 'game-phone');
  dialog.setAttribute('aria-labelledby', 'game-phone-title');
  root.after(dialog);
  let view: Stage7View;
  let app: App = 'home';
  let error = '';
  let pendingSale = false;
  let previousCount: number | undefined;
  let leaving = false;
  let callLine = '';
  const localClock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  function refreshClock() {
    const text = localClock.format(new Date());
    for (const node of [dialog.querySelector('time'), root.querySelector('.game-phone-trigger__clock')]) {
      if (node) node.textContent = text;
      if (node instanceof HTMLTimeElement) node.dateTime = text;
    }
  }
  window.setInterval(refreshClock, 1000);

  function render(focus?: string) {
    const { phone, calendar, screen } = view;
    const revision = screen.revision;
    const button = (label: string, key: string, run: () => void, primary = false) => {
      const control = actionButton(label, primary ? 'garage__button garage__button--primary' : 'garage__button', run);
      control.dataset.phoneKey = key;
      return control;
    };
    const send = (label: string, choice: PhoneChoice, allowed = true, target?: number, primary = false) => {
      const control = button(label, choice, () =>
        dispatch({ type: 'phone', choice, ...(target === undefined ? {} : { target }), expectedRevision: revision }), primary);
      control.disabled = !allowed;
      return control;
    };
    const open = (next: App) => {
      app = next;
      pendingSale = false;
      error = '';
      render('title');
    };
    const go = (room: Room | 'auctions', selector?: string) => {
      leaving = true;
      dialog.close();
      dispatch({ type: 'navigate', room, expectedRevision: revision });
      const target = selector && root.querySelector<HTMLButtonElement>(selector);
      if (target) target.click();
      else root.querySelector<HTMLElement>('.garage__title')?.focus();
    };
    const title = element('h2', '', names[app]);
    title.id = 'game-phone-title';
    title.tabIndex = -1;
    title.dataset.phoneKey = 'title';
    const header = element('header', 'game-phone__header');
    if (app !== 'home') header.append(button('Назад', 'back', () => open(app === 'conversation' ? 'calls' : 'home')));
    header.append(title, button('Закрыть', 'close', () => dialog.close()));
    const status = element('p', 'game-phone__status');
    const clock = element('time', '', calendar.time);
    clock.dateTime = calendar.time;
    status.append(clock, element('span', '', `${calendar.weekday} · день ${calendar.day}`));
    const panel = element('section', 'game-phone__screen');
    const stack = element('div', 'game-phone__stack');
    panel.append(stack);
    const note = (line: string) => stack.append(element('p', 'game-phone__note', line));

    if (app === 'profile') {
      const summary = element('section', 'game-phone__summary');
      const meter = element('progress', '');
      meter.max = 100;
      meter.value = phone.score;
      meter.setAttribute('aria-label', 'Отношения с соседкой');
      summary.append(element('strong', '', phone.known ? `${phone.tier} · ${phone.score} / 100` : 'Знакомство с соседкой'), meter,
        element('p', '', `Социальный статус · ${phone.status} · Престиж с машиной · ${phone.prestige}`),
        element('p', '', `Рейтинг продавца · ${phone.sellerRating ? phone.sellerRating + ' ★' : 'без оценок'}`),
        element('p', '', `Банк · ${rubles(screen.bank)}`));
      stack.append(sellerProfile(view.sellerReviews), summary);
      if (phone.canMutual) {
        note('«Мне кажется, между нами что-то есть. У тебя тоже?»');
        stack.append(send('Да, это взаимно', 'mutual', true, undefined, true));
      }
      if (phone.canCommit) {
        note('«Мне хорошо с тобой. Хочешь, чтобы мы были вместе?»');
        stack.append(send('Да, хочу быть вместе', 'commit', true, undefined, true));
      }
      if (phone.canFriendship) {
        const relationship = element('details', 'game-phone__relationship');
        relationship.append(element('summary', '', 'Обсудить отношения'),
          send('Предложить остаться друзьями', 'friendship'));
        stack.append(relationship);
      }
    }
    if (app === 'home') {
      const identity = button('', 'profile-header', () => open('profile'));
      identity.append(sellerIdentity());
      stack.append(identity);
      if (phone.houseVisit) {
        if (phone.houseVisit === 'ring' || phone.houseVisit === 'later') stack.append(send(phone.houseVisit === 'ring' ? 'Соседка звонит по поводу переезда' : 'Перезвонить насчёт новоселья', 'pickUpHouse'));
        if (phone.houseVisit === 'talk') stack.append(button('Продолжить разговор о новоселье', 'resume-house', () => { callLine = ''; open('conversation'); }));
        if (phone.houseVisit === 'invited') stack.append(send('Встретить соседку дома', 'visitHome', screen.phase === 'home'));
        if (phone.houseVisit === 'missed') note('Соседка: «Вчера я ждала приглашения зайти. В следующий раз напиши, если планы поменяются».');
        if (phone.houseVisit === 'visited') note('Соседка: «Спасибо за новоселье. Теперь, когда ты пишешь из дома, я представляю, где ты сидишь».');
        if (phone.houseVisit === 'declined') note('Соседка: «Договорились. Расскажешь про новый дом, когда обживёшься».');
      }
      if (phone.call && !phone.call.hidden) stack.append(button('Входящий звонок от соседки', 'incoming', () => open('calls'), true));
      if (phone.meeting) stack.append(button('Запланированная встреча', 'agenda', () => open('meetings')));
      const apps = element('nav', 'game-phone__apps');
      apps.setAttribute('aria-label', 'Приложения');
      function tile(label: string, key: string, icon: string, run: () => void, disabled = false) {
        const control = button('', key, run);
        const symbol = element('span', 'game-phone__icon', icon);
        symbol.setAttribute('aria-hidden', 'true');
        control.append(symbol, element('span', '', label));
        control.disabled = disabled;
        apps.append(control);
      }
      tile(phone.unread ? `Личные сообщения (${phone.unread})` : 'Личные сообщения', 'chat', '✉', () => open('chat'));
      tile('Звонки', 'calls', '☎', () => open('calls'));
      tile('Встречи', 'meetings', '◷', () => open('meetings'));
      tile('Контакты', 'contacts', '◎', () => open('contacts'));
      const canAuction = outingAvailable(calendar.period) || calendar.bonusAuction === 'available';
      tile(canAuction ? 'К торгам' : 'Торги завтра', 'auctions', '▥', () => go('auctions'), !canAuction);
      tile('Доска объявлений', 'market', '▤', () => go('market'));
      tile(view.marketUnread ? `По сделкам (${view.marketUnread})` : 'По сделкам', 'inbox', '▣', () => go('inbox'));
      tile('Мой транспорт', 'car', '▱', () => go('car'));
      tile('Автосалон', 'showroom', '↔', () => go('car', '.owned-transport [data-open-showroom]'));
      tile('Шоурум домов', 'house', '⌂', () => go('home', '[data-open-house-showroom]'));
      tile('Профиль', 'profile', '◎', () => open('profile'));
      stack.append(apps);
    }
    for (const c of phone.conversations) {
      if (app !== 'contacts' || c.channel === 'neighbor') continue;
      const speaker = { neighbor: 'Соседка', antique: 'Антиквар', tools: 'Мастер по технике', premium: 'Лера' }[c.channel];
      stack.append(element('strong', '', speaker));
      if (c.previous) note('Вы: ' + c.previous);
      if (c.reaction) note(speaker + ': ' + c.reaction);
      if (c.scene) {
        const scene = c.scene;
        note([c.context, scene.line].filter(Boolean).join(' '));
        scene.answers.forEach((answer, target) => stack.append(button(answer, scene.id + target, () =>
          dispatch({ type: 'phone', choice: 'sceneReply', sceneId: scene.id, channel: c.channel, target, expectedRevision: revision }))));
      }
      if (!c.offer && c.channel === 'antique') note('Ищу целую керамику, старинные часы или серебро. Привези находку в гараж — предложу цену.');
      if (!c.offer && c.channel === 'tools') note('Ищу исправный инструмент и технику. Отложи хорошие вещи, обсудим комплект.');
      if (c.offer) {
        const offer = c.offer;
        note(`Предложение действительно по день ${offer.due} включительно.`);
        stack.append(button('Отказаться от предложения', 'decline-' + c.channel, () =>
          dispatch({ type: 'phone', choice: 'declineSpecial', channel: c.channel, itemId: offer.itemId, expectedRevision: revision })));
        stack.append(button(`Продать «${offer.name}» за ${rubles(offer.price)}`, 'special-' + c.channel, () =>
          dispatch({ type: 'phone', choice: 'specialSale', channel: c.channel, itemId: offer.itemId, expectedRevision: revision })));
      }
    }
    if (app === 'chat') {
      if (!phone.known) {
        note(phone.canMeetNeighbor ? 'Соседка дома. Можно зайти познакомиться.' : 'Знакомство откроется при 8 очках социального рейтинга.');
        const meet = button('Познакомиться', 'meet', () => {
          dialog.close();
          dispatch({ type: 'openRelationship', expectedRevision: revision });
        }, true);
        // The existing introduction is available from the yard and the auction hub.
        meet.disabled = !phone.canMeetNeighbor || !['home', 'hub'].includes(screen.phase);
        if (phone.canMeetNeighbor && meet.disabled) note('Открой телефон во дворе или между торгами.');
        stack.append(meet);
      } else {
        const history = element('div', 'game-phone__chat');
        history.setAttribute('aria-label', 'Переписка с соседкой');
        const bubble = (text: string, outgoing = false) =>
          history.append(element('p', outgoing ? 'game-phone__bubble game-phone__bubble--me' : 'game-phone__bubble', text));
        const exchanges = phone.messages.filter(message => message.choice !== 'call' && message.choice !== 'answer')
          .map(message => ({
            day: message.day, revision: message.id, incoming: message.text,
            answer: message.choice ? playerLines[message.choice] : undefined, prompt: undefined,
          }));
        const timeline = [...exchanges, ...phone.neighborHistory.map(reply => ({ ...reply, incoming: reply.reaction }))];
        timeline.sort((a, b) => a.day - b.day || a.revision - b.revision);
        for (const entry of timeline.slice(-20)) {
          if (entry.prompt) bubble(entry.prompt);
          if (entry.answer) bubble(entry.answer, true);
          if (entry.incoming) bubble(entry.incoming);
        }
        const conversation = phone.conversations.find(c => c.channel === 'neighbor');
        const scene = conversation?.scene;
        if (scene) {
          bubble([conversation.context, scene.line].filter(Boolean).join(' '));
          const replies = element('div', 'game-phone__stack');
          scene.answers.forEach((answer, target) => replies.append(button(answer, scene.id + target, () =>
            dispatch({ type: 'phone', choice: 'sceneReply', sceneId: scene.id, channel: 'neighbor', target, expectedRevision: revision }))));
          stack.append(history, replies);
        } else if (history.childElementCount) stack.append(history);
        else note('Здесь будут ваши сообщения.');
        const latest = phone.messages.at(-1);
        if (phone.unread) stack.append(send('Отметить прочитанным', 'read', true, latest?.id));
        if (phone.canReply) stack.append(send('Ответить', 'reply', true, latest?.id, true));
        else if (phone.canText) stack.append(send('Спросить, как день', 'text', true, undefined, true));
        if (phone.conflict) {
          note('Ты пропустил договорённость. Можно объясниться.');
          stack.append(send('Извиниться', 'apologize', true, undefined, true));
        }
        if (phone.canMutual || phone.canCommit) stack.append(button('Обсудить отношения', 'relationship', () => open('profile')));
      }
    }
    if (app === 'calls') {
      if (phone.call) {
        const { id, due, promised, hidden, text } = phone.call;
        const incoming = element('div', 'game-phone__call');
        const avatar = element('span', 'game-phone__caller', '☎');
        avatar.setAttribute('aria-hidden', 'true');
        incoming.append(avatar, element('strong', '', 'Соседка'), element('p', 'game-phone__note', text));
        stack.append(incoming);
        note(due === null ? 'Звонок будет доступен после возвращения.' : `Соседка ждёт звонка до конца дня ${due}.`);
        stack.append(send(hidden ? 'Перезвонить' : 'Ответить', 'answer', due !== null, id, true));
        if (!hidden) stack.append(send('Пропустить звонок', 'skipCall', due !== null, id));
        if (!promised) stack.append(send('Пообещать перезвонить завтра', 'callBackLater', due !== null, id));
        stack.append(send('Предупредить, что занят', 'declineCall', due !== null, id));
      } else {
        note(phone.known ? 'Пропущенных звонков нет.' : 'Познакомься с соседкой, чтобы ей позвонить.');
        stack.append(send('Позвонить соседке', 'call', phone.canCall, undefined, true));
        if (phone.canBook && phone.canDrive) stack.append(send('Позвонить и предложить поездку к реке', 'bookDrive'));
      }
    }
    if (app === 'conversation') {
      const houseCall = phone.houseVisit === 'talk' && !callLine;
      const caller = element('div', 'game-phone__live-call');
      const portrait = element('img', '');
      portrait.src = neighborImage;
      portrait.alt = '';
      caller.append(portrait, element('strong', '', 'Соседка'), element('p', '', houseCall
        ? 'Поздравляю с переездом! Покажешь, как устроился?' : callLine));
      stack.append(caller);
      if (houseCall) {
        stack.append(send('Заходи сегодня на новоселье', 'inviteHome', true, undefined, true),
          send('Пока хочу обжиться один', 'declineHome'), send('Можно я перезвоню?', 'laterHome'));
      } else {
        if (phone.canBook) stack.append(send('Договориться о прогулке', 'bookWalk', true, undefined, true));
        stack.append(button('Завершить звонок', 'hang-up', () => open('calls'), !phone.canBook));
      }
    }
    if (app === 'meetings') {
      if (phone.lastDrive) {
        const memory = element('figure', 'drive-memory');
        const photo = element('img', '');
        photo.src = riverside;
        photo.alt = 'Вид из машины на реку и огни набережной в сумерках.';
        memory.append(photo, element('figcaption', '',
          'Вечер у реки · день ' + phone.lastDrive.day + ' · ' + personalCars.find(c => c.id === phone.lastDrive?.car)?.name));
        stack.append(memory);
      }
      const meeting = phone.meeting;
      if (meeting) {
        note(`${meeting.kind === 'walk' ? 'Прогулка' : meeting.kind === 'drive' ? 'Вечерняя поездка вдвоём' : 'Кино'} · день ${meeting.day}`);
        if (meeting.kind === 'cinema') note(`Билет ${rubles(phone.cinemaPrice)}. Нужен свободный выезд.`);
        stack.append(send('Пойти на встречу', 'attend', phone.canAttend, meeting.id, true),
          send('Перенести на завтра', 'reschedule', !meeting.moved, meeting.id),
          send('Отменить и предупредить', 'cancel', true, meeting.id));
      } else if (phone.canBook) {
        stack.append(send('Договориться о прогулке · бесплатно', 'bookWalk', true, undefined, true),
          send(`Договориться о кино · ${rubles(phone.cinemaPrice)}`, 'bookCinema', phone.canCinema));
        if (view.personalCar) stack.append(send('Пригласить на вечернюю поездку', 'bookDrive', phone.canDrive));
        if (!phone.canCinema) note('Для кино нужны деньги на билет, 8 очков рейтинга и свободный выезд.');
      } else note(phone.conflict ? 'Сначала обсудите пропущенную договорённость в переписке.' :
        !phone.known ? 'Сначала познакомься с соседкой.' :
          'Для новой встречи нужны дружеские отношения и свободный день.');
    }
    if (app === 'contacts') {
      for (const event of phone.motorEvents.filter(event => event.unlocked)) {
        stack.append(send(event.title + (event.visited ? ' · знакомство состоялось' : ' · ' + rubles(event.fee)),
          'motorEvent', !event.visited && event.affordable, event.index));
      }
      if (phone.motorEvents[1]?.visited) note('После слёта коллекционеры дают +30% к оценке за новые заказы на антиквариат стоимостью от 15 000 ₽.');
      if (!phone.contact) {
        note(`Лера откроется через близкие отношения или при ${contactStatus} очках социального рейтинга.`);
        stack.append(send('Познакомиться с Лерой', 'introduce', phone.canIntroduce, undefined, true));
      } else {
        stack.append(element('strong', '', 'Лера · коллекционер'));
        if (!phone.order) note('Ищет исправный проигрыватель. Сообщение появится, если подходящая находка будет в гараже.');
        else {
          const { id, itemName, price, due } = phone.order;
          note(`«${itemName}» · предлагаю ${rubles(price)}. Заказ открыт до конца дня ${due}.`);
          if (pendingSale) stack.append(send(`Подтвердить продажу за ${rubles(price)}`, 'sell', phone.canSell, id, true),
            button('Отмена', 'cancel-sale', () => { pendingSale = false; render('offer'); }));
          else {
            const sell = button('Продать Лере', 'offer', () => { pendingSale = true; render('sell'); }, true);
            sell.disabled = !phone.canSell;
            stack.append(sell);
          }
        }
      }
    }
    if (error) {
      const feedback = element('p', 'hub__reason', error);
      feedback.setAttribute('role', 'alert');
      stack.append(feedback);
    }
    dialog.replaceChildren(status, header, panel);
    refreshClock();
    if (app === 'chat') {
      const chat = panel.querySelector('.game-phone__chat');
      if (chat) chat.scrollTop = chat.scrollHeight;
    }
    if (focus) (dialog.querySelector<HTMLElement>(`[data-phone-key="${focus}"]:not([disabled])`) ?? title).focus();
  }

  dialog.addEventListener('close', () => {
    pendingSale = false;
    error = '';
    if (!leaving) root.querySelector<HTMLElement>('.game-phone-trigger')?.focus({ preventScroll: true });
    leaving = false;
  });
  return {
    update(next: Stage7View) {
      const previous = view;
      view = next;
      const count = Number(view.phone.houseVisit === 'ring') + view.marketUnread + view.phone.unread + Number(Boolean(view.phone.call && !view.phone.call.hidden));
      const newNotification = previousCount !== undefined && count > previousCount;
      previousCount = count;
      if (!view.phone.available) {
        if (dialog.open) dialog.close();
        return;
      }
      const onYard = view.screen.phase === 'home';
      const trigger = actionButton(onYard ? '' : 'Телефон', 'game-phone-trigger', () => {
        app = 'home';
        callLine = '';
        render();
        dialog.showModal();
        dialog.querySelector<HTMLElement>('[data-phone-key="close"]')?.focus();
      });
      trigger.dataset.screenFocus = 'phone';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-label', count ? `Телефон · новых уведомлений ${count}` : 'Телефон');
      if (onYard) {
        trigger.classList.add('game-phone-trigger--yard');
        const clock = element('span', 'game-phone-trigger__clock', view.calendar.time);
        clock.setAttribute('aria-hidden', 'true');
        trigger.append(clock);
        if (count) trigger.append(element('span', 'phone-notice', '✉ Сообщение'));
      }
      if (count) trigger.append(element('span', 'game-phone-trigger__count', String(count)));
      if (newNotification) trigger.classList.add('game-phone-trigger--new');
      (root.querySelector(onYard ? '.yard-footer' : '.garage__header') ?? root.firstElementChild)?.append(trigger);
      refreshClock();
      if (dialog.open) {
        const active = (document.activeElement as HTMLElement)?.dataset.phoneKey;
        error = '';
        pendingSale = false;
        const last = view.phone.messages.at(-1);
        if (last && (last.choice === 'call' || last.choice === 'answer') && last.id !== previous?.phone.messages.at(-1)?.id) {
          callLine = last.text;
          app = 'conversation';
          render('title');
        } else if (view.phone.houseVisit === 'talk' && previous?.phone.houseVisit !== 'talk') {
          callLine = '';
          app = 'conversation';
          render('title');
        } else if (app === 'conversation' && previous?.phone.houseVisit === 'talk' && view.phone.houseVisit !== 'talk') {
          open('home');
        } else if (app === 'conversation' && active === 'bookWalk' && view.phone.meeting) {
          open('meetings');
        } else render(active ?? 'title');
      }
    },
    error(message: string) {
      if (!dialog.open) return;
      error = message;
      render((document.activeElement as HTMLElement)?.dataset.phoneKey ?? 'title');
    },
  };
}
