import type { AdResult } from '../platform/platform';
import neighborAvatar from './assets/neighbor-avatar.webp';

import { personalCars } from '../game/personal-cars';
import { photos } from './stage7-trip';
import { isVenue } from '../game/stage7-events';
import { offerMessage } from './hub';
import riverside from './assets/visit-riverside.webp';
import { closingChoices, contactStatus } from '../game/phone';
import { datingThreshold } from '../game/relationship-dialogue';
import type { PhoneChoice } from '../game/phone';
import type { Stage7Dispatch, Stage7View } from '../game/stage7-engine';
import type { Room } from '../game/stage5-contract';
import { outingAvailable } from '../game/stage7-calendar';
import { actionButton, element, rubles } from './dom';
import './phone.css';
import { sellerIdentity, sellerProfile } from './seller-profile';

type App = 'leisure' | 'home' | 'chat' | 'smallTalk' | 'calls' | 'conversation' | 'meetings' | 'contacts' | 'profile';
const names: Record<App, string> = { leisure: 'Досуг и улучшения', home: 'Телефон', chat: 'Личные сообщения', smallTalk: 'Темы для разговора', calls: 'Звонки', conversation: 'Разговор', meetings: 'Встречи', contacts: 'Контакты', profile: 'Профиль' };
const playerLines: Partial<Record<PhoneChoice, string>> = {
  reply: 'Спасибо, что спросила. Расскажу, когда увидимся.', text: 'Привет! Как твой день?',
  call: 'Есть минутка поговорить?', answer: 'Привет, теперь могу говорить.',
  declineCall: 'Сегодня не получится созвониться.', apologize: 'Прости, что не предупредил.',
};

export function incomingRing(view: Stage7View) {
  const { phone } = view;
  if (!phone.available || view.paidVisit?.open || view.screen.phase === 'relationship' ||
      phone.session || phone.houseVisit === 'talk') return undefined;
  if (phone.houseVisit === 'ring') return { house: true } as const;
  const call = phone.call;
  if (call && call.due !== null && !call.hidden) return { house: false, id: call.id } as const;
  return undefined;
}

export function createPhone(root: HTMLElement, dispatch: Stage7Dispatch,
  watchReview: () => Promise<AdResult>, canWatchReview: () => boolean, gameClock = false) {
  const dialog = element('dialog', 'game-phone');
  dialog.setAttribute('aria-labelledby', 'game-phone-title');
  root.after(dialog);
  const incoming = element('aside', 'incoming-call');
  incoming.hidden = true;
  incoming.setAttribute('aria-label', 'Входящий звонок');
  dialog.before(incoming);
  let view: Stage7View;
  let app: App = 'home';
  let leisureTab: 'Город' | 'Дома' | 'Улучшения' = 'Город';
  let watchingReview = false;
  let confirmedReview: { index: number; revision: number } | undefined;
  let error = '';
  let pendingSale = false;
  let previousCount: number | undefined;
  let casualTopic: string | undefined;
  let leaving = false;
  const localClock = gameClock ? undefined : new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  function refreshClock() {
    const text = localClock ? localClock.format(new Date()) : view.calendar.time;
    for (const node of [dialog.querySelector('time'), root.querySelector('.game-phone-trigger__clock')]) {
      if (node) node.textContent = text;
      if (node instanceof HTMLTimeElement) node.dateTime = text;
    }
  }
  if (localClock) window.setInterval(refreshClock, 1000);

  async function respondToRing(accept: boolean) {
    const ring = incomingRing(view);
    if (!ring || accept && !ring.house && !view.phone.canAnswer) return;
    const choice = ring.house ? accept ? 'pickUpHouse' : 'laterHome' : accept ? 'answer' : 'skipCall';
    await dispatch({ type: 'phone', choice, ...(!ring.house ? { target: ring.id } : {}), expectedRevision: view.screen.revision });
    if (accept && !dialog.open && (view.phone.session || view.phone.houseVisit === 'talk')) {
      app = 'conversation';
      pendingSale = false;
      render();
      dialog.showModal();
      dialog.querySelector<HTMLElement>('#game-phone-title')?.focus();
    } else if (!accept && !dialog.open && incoming.hidden) {
      root.querySelector<HTMLElement>('.game-phone-trigger')?.focus({ preventScroll: true });
    }
  }

  const incomingPortrait = element('img', 'incoming-call__portrait');
  incomingPortrait.src = neighborAvatar;
  incomingPortrait.alt = '';
  const caller = element('div', 'incoming-call__caller');
  caller.setAttribute('role', 'status');
  caller.append(element('strong', '', 'Василиса'), element('span', '', 'Входящий звонок'));
  function callButton(label: string, accept: boolean) {
    const button = actionButton('', 'incoming-call__button ' + (accept ? 'incoming-call__button--accept' : 'incoming-call__button--skip'),
      () => respondToRing(accept));
    button.setAttribute('aria-label', label);
    button.title = label;
    button.dataset.phoneKey = accept ? 'banner-answer' : 'banner-skip';
    const handset = element('span', '', '📞︎');
    handset.setAttribute('aria-hidden', 'true');
    button.append(handset);
    return button;
  }
  const decline = callButton('Пропустить звонок', false);
  const accept = callButton('Ответить на звонок', true);
  incoming.append(incomingPortrait, caller, decline, accept);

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
      casualTopic = undefined;
      pendingSale = false;
      error = '';
      render('title');
    };
    const go = async (room: Room | 'auctions', selector?: string) => {
      leaving = true;
      dialog.close();
      await dispatch({ type: 'navigate', room, expectedRevision: revision });
      const target = selector && root.querySelector<HTMLButtonElement>(selector);
      if (target) {
        if (selector === '[data-open-house-showroom]') target.dataset.directShowroom = 'true';
        target.click();
        delete target.dataset.directShowroom;
      }
      else root.querySelector<HTMLElement>('.garage__title')?.focus();
    };
    const title = element('h2', '', names[app]);
    title.id = 'game-phone-title';
    title.tabIndex = -1;
    title.dataset.phoneKey = 'title';
    const header = element('header', 'game-phone__header');
    if (app !== 'home') header.append(button('Назад', 'back', () => {
      if (app === 'smallTalk' && casualTopic) open('smallTalk');
      else open(app === 'smallTalk' ? 'chat' : app === 'conversation' ? 'calls' : 'home');
    }));
    header.append(title);
    header.append(button('Закрыть', 'close', () => dialog.close()));
    const status = element('p', 'game-phone__status');
    const clock = element('time', '', calendar.time);
    clock.dateTime = calendar.time;
    status.append(clock, element('span', '', `${calendar.weekday} · день ${calendar.day}`));
    const panel = element('section', 'game-phone__screen');
    const stack = element('div', 'game-phone__stack');
    panel.append(stack);
    const portrait = () => {
      const image = element('img', 'game-phone__portrait');
      image.src = neighborAvatar;
      image.alt = 'Василиса';
      return image;
    };
    type Line = string | readonly (string | false | undefined)[];
    function paragraph(className: string, line: Line) {
      if (typeof line === 'string') return element('p', className, line);
      const paragraph = element('p', className);
      for (const part of line) {
        if (!part) continue;
        if (paragraph.hasChildNodes()) paragraph.append(' ');
        paragraph.append(part);
      }
      return paragraph;
    }
    const note = (line: Line) => stack.append(paragraph('game-phone__note', line));

    function finishScene(c: typeof phone.conversations[number]) {
      if (!c.canFinish || !c.last) return;
      const sceneId = c.last.scene;
      closingChoices.forEach((label, target) => stack.append(button(label, 'finish-' + target, () =>
        dispatch({type:'phone', choice:'finishScene', channel:c.channel, sceneId, target, expectedRevision:revision}))));
    }

    if (app === 'leisure') {
      stack.append(element('p', 'game-phone__summary', `Банк · ${rubles(screen.bank)}   ·   Рейтинг ${phone.status}`));
      const tabs = element('nav','leisure-tabs');
      tabs.setAttribute('aria-label','Разделы досуга');
      for (const name of ['Город','Дома','Улучшения'] as const) {
        const tab = button(name,'leisure-' + name, () => { leisureTab = name; render('leisure-' + name); });
        tab.setAttribute('aria-pressed',String(leisureTab === name));
        tabs.append(tab);
      }
      stack.append(tabs);
      if (leisureTab === 'Город') {
      for (const offer of view.leisure?.offers ?? []) {
        if (!isVenue(offer.id)) continue;
        const card = element('article', 'leisure-card');
        const image = element('img', '');
        image.src = photos[offer.id].src;
        image.alt = '';
        const info = element('div', '');
        const reason = offerMessage(offer) || (!calendar.outing ? 'Доступно утром' : '');
        const visit = button(reason || 'Пойти одному', offer.id, () =>
          dispatch({ type: 'spend', offerId: offer.id, expectedRevision: revision }));
        visit.disabled = Boolean(reason);
        info.append(element('h4', '', offer.title), element('p', '', `${rubles(offer.price)} · +${offer.statusGain} к рейтингу`), visit);
        card.append(image, info);
        stack.append(card);
      }
      }
      if (leisureTab === 'Дома') {
      const interior = element('img','leisure-interior');
      interior.src = new URL(`./assets/home-interior-${view.life.home.level}.webp`, import.meta.url).href;
      interior.alt = 'Ваш дом';
      stack.append(interior);
      stack.append(element('h3', '', 'Дома и вместе'), button('Пригласить на встречу', 'invite', () => open('meetings')));
      for (const activity of phone.activities.filter(a=>a.unlocked)) {
        const invite = send(`${activity.title} · ${rubles(activity.cost)}`, 'bookHome',
          !phone.meeting && phone.canBook && activity.ready && outingAvailable(calendar.period),activity.index);
        stack.append(invite);
      }
      if (view.leisure?.allowedActions.includes('openRelationship')) stack.append(button('История с соседями', 'story', () => {
        dispatch({ type: 'openRelationship', expectedRevision: revision });
      }));
      else if (view.leisure?.relationship.nextGoal) note('Знакомство с соседями откроется при рейтинге 8.');
      }
      if (leisureTab === 'Улучшения') stack.append(element('h3', '', 'Улучшения'), button('Выбрать дом', 'houses', () => go('home','[data-open-house-showroom]')),
        button('Транспорт и автосалон', 'vehicles', () => go('car')));
    }
    if (app === 'profile') {
      const summary = element('section', 'game-phone__summary');
      summary.append(element('p', '', `Социальный рейтинг · ${phone.status} · Престиж имущества · ${phone.prestige}`),
        element('p', '', `Банк · ${rubles(screen.bank)}`));
      stack.append(sellerProfile(view.sellerReviews), summary);
      stack.append(element('h3','','Защита от негативных отзывов'));
      const negative = view.sellerReviews.some(r => r.stars <= 3 && !r.excluded);
      note(negative ? `Исключений из рейтинга за видео осталось: ${view.reviewRemaining} из 3.` : 'Отрицательных отзывов нет.');
      view.sellerReviews.forEach((r,index) => {
        if (r.stars > 3 || r.excluded) return;
        const retry = confirmedReview?.index === index && confirmedReview.revision === revision;
        const remove = button(retry ? 'Повторить исключение отзыва' : `Исключить из рейтинга за видео · ${r.buyer} · ${r.item} · ${r.stars}/5`,
          'review-' + index, async () => {
          if (watchingReview || (!retry && !canWatchReview())) return;
          watchingReview = true;
          remove.disabled = true;
          const result = retry ? 'rewarded' : await watchReview();
          if (result === 'rewarded' && revision === view.screen.revision) {
            confirmedReview = { index, revision };
            const applied = await dispatch({type:'excludeReview',index,expectedRevision:revision});
            if (applied !== false || view.screen.revision !== revision) confirmedReview = undefined;
          } else if (result !== 'rewarded')
            error = result === 'closed' ? 'Просмотр завершён без изменения рейтинга.' : 'Видео сейчас недоступно.';
          watchingReview = false;
          if (dialog.open) render('title');
        });
        remove.disabled = !view.reviewRemaining || watchingReview || (!retry && !canWatchReview()) ||
          Boolean(confirmedReview?.revision === revision && !retry);
        stack.append(remove);
      });
    }
    if (app === 'home') {
      const identity = button('', 'profile-header', () => open('profile'));
      identity.append(sellerIdentity());
      stack.append(identity);
      if (phone.houseVisit) {
        if (phone.houseVisit === 'ring' || phone.houseVisit === 'later') stack.append(send(phone.houseVisit === 'ring' ? 'Василиса звонит по поводу переезда' : 'Перезвонить насчёт новоселья', 'pickUpHouse'));
        if (phone.houseVisit === 'talk') stack.append(button('Продолжить разговор о новоселье', 'resume-house', () => { open('conversation'); }));
        if (phone.houseVisit === 'invited') stack.append(send('Встретить Василису дома', 'visitHome', screen.phase === 'home'));
        if (phone.houseVisit === 'missed') note('Василиса: «Вчера я ждала приглашения зайти. В следующий раз напиши, если планы поменяются».');
        if (phone.houseVisit === 'visited') note('Василиса: «Спасибо за новоселье. Теперь, когда ты пишешь из дома, я представляю, где ты сидишь».');
        if (phone.houseVisit === 'declined') note('Василиса: «Договорились. Расскажешь про новый дом, когда обживёшься».');
      }
      if (phone.call && !phone.call.hidden) stack.append(button('Входящий звонок от Василисы', 'incoming', () => open('calls'), true));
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
      tile('Досуг и улучшения', 'leisure', '☀', () => open('leisure'));
      tile('Встречи', 'meetings', '◷', () => open('meetings'));
      tile('Контакты', 'contacts', '◎', () => open('contacts'));
      const canAuction = outingAvailable(calendar.period) || calendar.bonusAuction === 'available';
      tile(canAuction ? 'К торгам' : 'Торги завтра', 'auctions', '▥', () => go('auctions'), !canAuction);
      tile('Доска объявлений', 'market', '▤', () => go('market'));
      tile(view.marketUnread ? `По сделкам (${view.marketUnread})` : 'По сделкам', 'inbox', '▣', () => go('inbox'));
      tile('Мой транспорт', 'car', '▱', () => go('car'));

      tile('Шоурум домов', 'house', '⌂', () => go('home', '[data-open-house-showroom]'));
      tile('Профиль', 'profile', '◎', () => open('profile'));
      stack.append(apps);
    }
    if (app === 'chat') {
      if (!phone.known) {
        note(phone.canMeetNeighbor ? 'Василиса дома. Можно зайти познакомиться.' : 'Знакомство откроется при 8 очках социального рейтинга.');
        const meet = button('Познакомиться', 'meet', () => {
          dialog.close();
          dispatch({ type: 'openRelationship', expectedRevision: revision });
        }, true);
        // The existing introduction is available from the yard and the auction hub.
        meet.disabled = !phone.canMeetNeighbor || !['home', 'hub'].includes(screen.phase);
        if (phone.canMeetNeighbor && meet.disabled) note('Открой телефон во дворе или между торгами.');
        stack.append(meet);
      } else {
        const summary = element('div', 'game-phone__neighbor');
        const profile = element('div', '');
        const meter = element('meter', '');
        meter.min = 0;
        meter.max = 100;
        meter.value = phone.score;
        meter.setAttribute('aria-label', 'Симпатия');
        profile.append(element('strong', '', 'Василиса'), element('p', 'game-phone__note', phone.tier),
          element('p', 'game-phone__affinity', `Симпатия · ${phone.score} / 100`), meter);
        summary.append(portrait(), profile);
        stack.append(summary);
        const { active, next, daysUntil } = phone.relationship;
        const history = element('div', 'game-phone__chat');
        history.setAttribute('aria-label', 'Переписка с соседкой');
        const bubble = (text: Line, outgoing = false) =>
          history.append(paragraph(outgoing ? 'game-phone__bubble game-phone__bubble--me' : 'game-phone__bubble', text));
        const exchanges = phone.messages.filter(message => message.choice !== 'call' && message.choice !== 'answer')
          .map(message => ({
            day: message.day, revision: message.id, incoming: message.text,
            answer: message.choice ? playerLines[message.choice] : undefined, prompt: undefined,
          }));
        const timeline: { day: number; revision: number; opening?: string | undefined; prompt?: string | undefined; answer?: string | undefined;
          incoming?: string | undefined; closing?: string | undefined }[] = [
          ...exchanges, ...phone.relationshipHistory, ...phone.neighborHistory.map(reply => ({ ...reply, incoming: reply.reaction })),
        ];
        if (active) timeline.push({ day: active.day, revision: active.id, prompt: active.prompt });
        timeline.sort((a, b) => a.day - b.day || a.revision - b.revision);
        for (const entry of timeline) {
          if (entry.opening) bubble(entry.opening, true);
          if (entry.prompt) bubble(entry.prompt);
          if (entry.answer) bubble(entry.answer, true);
          if (entry.incoming) bubble(entry.incoming);
          if (entry.closing) bubble(entry.closing);
        }
        const conversation = phone.conversations.find(c => c.channel === 'neighbor');
        const scene = conversation?.scene;
        if (scene && !active) {
          bubble([conversation.context, scene.line]);
          const replies = element('div', 'game-phone__stack');
          scene.answers.forEach((answer, target) => replies.append(button(answer, scene.id + target, () =>
            dispatch({ type: 'phone', choice: 'sceneReply', sceneId: scene.id, channel: 'neighbor', target, expectedRevision: revision }))));
          stack.append(history, replies);
        } else if (history.childElementCount) stack.append(history);
        else note('Здесь будут ваши сообщения.');
        if (active) {
          for (const reply of active.answers) stack.append(send(reply.answer, reply.choice, reply.available, active.id, reply.choice === 'commit'));
        } else if (conversation) finishScene(conversation);
        const latest = phone.messages.at(-1);
        if (phone.unread) stack.append(send('Отметить прочитанным', 'read', true, latest?.id));
        if (!active && !scene && phone.canReply) stack.append(send('Ответить', 'reply', true, latest?.id, true));
        else if (!active && !scene && phone.canText) stack.append(send('Спросить, как день', 'text', true, undefined, true));
        if (phone.smallTalk.length) stack.append(button('Просто пообщаться', 'small-talk', () => open('smallTalk')));
        if (phone.meeting) stack.append(button('Встреча в календаре · день ' + phone.meeting.day, 'chat-agenda', () => open('meetings')));
        else if (!active && phone.canBook) stack.append(button('Договориться о встрече', 'chat-agenda', () => open('meetings')));
        if (phone.conflict) {
          note('Ты пропустил договорённость. Можно объясниться.');
          stack.append(send('Извиниться', 'apologize', true, undefined, true));
        }
        if (next) {
          const begin = button(next.label, 'relationship', () => dispatch({ type: 'phone', choice: 'discussRelationship',
            sceneId: next.topic, expectedRevision: revision }), next.topic === 'dating');
          if (next.topic === 'separation') {
            const options = element('details', 'game-phone__relationship');
            options.append(element('summary', '', 'Статус отношений'), begin);
            stack.append(options);
          } else {
            stack.append(begin);
          }
        } else if (!active && daysUntil && phone.tier === 'Дружба') {
          note(`К этому разговору можно вернуться в день ${calendar.day + daysUntil}.`);
        } else if (!active && !phone.conflict && phone.tier === 'Дружба') {
          if (phone.score < datingThreshold) note(`Разговор о чувствах откроется при ${datingThreshold} очках симпатии.`);
          else if (phone.relationship.needsSharedEvent) note('Сначала проведите новую встречу в другой день, а потом вернитесь к разговору о чувствах.');
          else if (!phone.relationship.canAccept) note('Проведите время вместе, чтобы открыть разговор о чувствах.');
        }
      }
    }
    if (app === 'smallTalk') {
      const scene = phone.smallTalk.find(topic => topic.id === casualTopic);
      if (scene) {
        const exchange = element('div', 'game-phone__chat');
        exchange.append(element('p', 'game-phone__bubble game-phone__bubble--me', scene.starter),
          element('p', 'game-phone__bubble', scene.line));
        stack.append(exchange);
        scene.answers.forEach((answer, target) => stack.append(button(answer, 'casual-answer-' + target, () =>
          dispatch({ type: 'phone', choice: 'smallTalk', sceneId: scene.id, target, expectedRevision: revision }))));
      } else {
        for (const topic of phone.smallTalk) stack.append(button(topic.title, topic.id, () => {
          casualTopic = topic.id;
          render('casual-answer-0');
        }));
      }
    }
    if (app === 'calls') {
      if (phone.session) stack.append(button('Продолжить разговор', 'resume', () => open('conversation'), true));
      else if (phone.call) {
        const { id, due, promised, hidden, text } = phone.call;
        const incoming = element('div', 'game-phone__call');
        const avatar = portrait();
        avatar.setAttribute('aria-hidden', 'true');
        incoming.append(avatar, element('strong', '', 'Василиса'), element('p', 'game-phone__note', text));
        stack.append(incoming);
        note(due === null ? 'Звонок будет доступен после возвращения.' : `Василиса ждёт звонка до конца дня ${due}.`);
        stack.append(send(hidden ? 'Перезвонить' : 'Ответить', 'answer', phone.canAnswer && due !== null, id, true));
        if (!hidden) stack.append(send('Пропустить звонок', 'skipCall', due !== null, id));
        if (!promised) stack.append(send('Пообещать перезвонить завтра', 'callBackLater', due !== null, id));
        stack.append(send('Предупредить, что занят', 'declineCall', due !== null, id));
      } else {
        note(phone.known ? 'Пропущенных звонков нет.' : 'Познакомься с соседкой, чтобы ей позвонить.');
        stack.append(send('Позвонить Василисе', 'call', phone.canCall, undefined, true));
        if (phone.canBook && phone.canDrive) stack.append(send('Позвонить и предложить поездку к реке', 'bookDrive'));
      }
    }
    if (app === 'conversation') {
      const houseCall = phone.houseVisit === 'talk' && !phone.session;
      const caller = element('div', 'game-phone__live-call');
      caller.append(portrait(), element('strong', '', 'Василиса'), element('p', '', 'На связи'));
      caller.setAttribute('aria-live','polite');
      stack.append(caller);
      stack.setAttribute('aria-live', 'polite');
      if (houseCall) {
        note((['На крыльце уже можно пить чай?', 'Тот самый синий дом? Давно хотела посмотреть, как ты устроился.',
          'Говорят, у тебя теперь своя мастерская. Покажешь?', 'Никак не представляю галерею внутри дома. Устроишь экскурсию?',
          'Видела твою новую усадьбу с дороги. Интересно, какой вид с террасы!'])[view.life.home.level - 1]!);
        stack.append(send('Заходи сегодня на новоселье', 'inviteHome', true, undefined, true),
          send('Пока хочу обжиться один', 'declineHome'), send('Можно я перезвоню?', 'laterHome'));
      } else if (phone.session) {
        const session = phone.session;
        const reply = (label: string, choice: PhoneChoice, target?: number) => button(label, choice + (target ?? ''), () =>
          dispatch({type:'phone', choice, ...(target === undefined ? {} : {target}), sceneId:String(session.id), expectedRevision:revision}));
        const moods = ['Отлично, есть чем поделиться!', 'Устал, но рад тебя слышать.', 'Сегодня был непростой день.'];
        const reactions = ['Как приятно слышать тебя в хорошем настроении.', 'Тогда давай без спешки.', 'Я рядом. Можешь мне рассказать.'];
        const plans = ['Давай сегодня.', 'Лучше завтра.', 'Сегодня отдохну.'];
        const transcript = element('div','game-phone__transcript');
        transcript.setAttribute('aria-label','История звонка');
        stack.append(transcript);
        const line = (text: Line, player = false) => transcript.append(paragraph(player ? 'game-phone__bubble game-phone__bubble--me' : 'game-phone__bubble', text));
        line('Привет! Рада тебя слышать. Как прошёл день?');
        if (session.mood === undefined) moods.forEach((label,i) => stack.append(reply(label,'callMood',i)));
        else {
          line(moods[session.mood]!, true);
          const scene = phone.callScene;
          if (scene) {
            line([reactions[session.mood], session.context, scene.line]);
            if (session.answer === undefined) scene.answers.forEach((label,i) => stack.append(reply(label,'callTopic',i)));
            else {
              line(scene.answers[session.answer]!, true);
              line(scene.reactions[session.answer]!);
            }
          }
          if (session.plan === undefined && (!scene || session.answer !== undefined)) {
            line([!scene && reactions[session.mood], phone.meeting ? 'Наши планы в силе?' : phone.canBook && phone.invitation.allowed ? phone.invitation.title : 'Сегодня встретиться не получится. Созвонимся позже?']);
            if (phone.meeting) stack.append(reply('Встретимся, как договаривались.', 'callPlan', 0));
            else if (phone.canBook && phone.invitation.allowed) plans.slice(0,2).forEach((label,i) => stack.append(reply(label,'callPlan',i)));
            stack.append(reply(plans[2]!, 'callPlan', 2));
          } else if (session.plan !== undefined && session.plan !== 2 && phone.meeting) {
            line('Встретимся в день ' + phone.meeting.day + '.', true);
            line(['Договорились! Встреча в календаре · день ' + phone.meeting.day,
              phone.meeting.kind === 'cinema' && '· билет ' + rubles(phone.cinemaPrice)]);
            stack.append(button('К встречам', 'agenda', () => open('meetings')));
          } else if (session.plan === 2) { line(plans[2]!, true); line('Хорошо, отдохни. Созвонимся позже.'); }
        }
        stack.append(reply('Завершить звонок', 'endCall'));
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
      for (const entry of phone.homeHistory.slice(-3).reverse()) {
        const memory = element('details','');
        const photo = element('img','home-interior');
        photo.src = new URL(`./assets/social-${entry.activity}.webp`,import.meta.url).href;
        photo.loading = 'lazy'; photo.alt = phone.activities[entry.activity]!.title;
        memory.append(element('summary','', 'День ' + entry.day + ' · ' + photo.alt), photo,
          element('p','', entry.listened ? phone.activities[entry.activity]!.alternative : phone.activities[entry.activity]!.memory));
        stack.append(memory);
      }
      const meeting = phone.meeting;
      if (meeting) {
        const name = phone.meetingName ?? (meeting.kind === 'home' ? phone.activities[meeting.activity!]!.title
          : meeting.kind === 'walk' ? 'Прогулка' : meeting.kind === 'drive' ? 'Вечерняя поездка вдвоём' : 'Кино');
        note(`${name} · день ${meeting.day}`);
        if (meeting.kind === 'home') note('Встреча дома · один выезд · ' + rubles(phone.activities[meeting.activity!]!.cost) + '. Для встречи вернись во двор.');
        if (meeting.kind === 'cinema') note(`Билет ${rubles(phone.cinemaPrice)}. Нужен свободный выезд.`);
        if (meeting.kind === 'home') {
          const a = phone.activities[meeting.activity!]!;
          a.choices.forEach((label, i) => {
            const control = button(label, 'attend-home-' + i, () => dispatch({ type:'phone', choice:'attend', target:meeting.id,
              ...(i === 1 ? {sceneId:'listen'} : {}), expectedRevision:revision }), true);
            control.disabled = !phone.canAttend;
            stack.append(control);
          });
        } else stack.append(send('Пойти на встречу', 'attend', phone.canAttend, meeting.id, true));
        stack.append(
          send('Перенести на завтра', 'reschedule', phone.canReschedule, meeting.id),
          send('Отменить и предупредить', 'cancel', true, meeting.id));
      } else if (phone.canBook) {
        stack.append(send('Договориться о прогулке · бесплатно', 'bookWalk', true, undefined, true),
          send(`Договориться о кино · ${rubles(phone.cinemaPrice)}`, 'bookCinema', phone.canCinema));
        for (const a of phone.activities.filter(a => a.unlocked)) stack.append(send('Пригласить · ' + a.title + ' · ' + rubles(a.cost) + ' · один выезд', 'bookHome', a.ready && outingAvailable(calendar.period), a.index));
        if (view.personalCar) stack.append(send('Пригласить на вечернюю поездку', 'bookDrive', phone.canDrive));
        if (!phone.canCinema) note('Для кино нужны деньги на билет, 8 очков рейтинга и свободный выезд.');
      } else note(phone.conflict ? 'Сначала обсудите пропущенную договорённость в переписке.' :
        !phone.known ? 'Сначала познакомься с соседкой.' :
          'Для новой встречи нужны дружеские отношения и свободный день.');
    }
    if (app === 'contacts') {
      if (phone.known) stack.append(portrait(), element('strong','','Василиса · ' + phone.tier), button('Написать', 'neighbor-chat', () => open('chat')),
        button('Позвонить', 'neighbor-call', () => open('calls')), button('Пригласить домой', 'neighbor-home', () => open('meetings')));
      function lockedContact(label: string, channel: string, condition: string) {
        const entry = element('div', 'game-phone__locked-contact');
        const hint = paragraph('game-phone__note game-phone__contact-hint', condition);
        hint.id = 'contact-hint-' + channel;
        const control = button(label, 'locked-' + channel, () => {
          control.setAttribute('aria-expanded', String(control.getAttribute('aria-expanded') !== 'true'));
        });
        const lock = element('span', 'game-phone__contact-lock', '🔒');
        lock.setAttribute('aria-hidden', 'true');
        control.prepend(lock);
        control.setAttribute('aria-controls', hint.id);
        control.setAttribute('aria-describedby', hint.id);
        control.setAttribute('aria-expanded', 'false');
        entry.append(control, hint);
        stack.append(entry);
      }

      const contacts = [
        ['antique', 'Антиквар', 10, 'Знакомство откроется после покупки синего деревянного дома или посещения выставки антиквариата либо слёта коллекционеров.'],
        ['tools', 'Мастер по технике', 12, 'Знакомство откроется после покупки дома с мастерской или посещения закрытой встречи мастеров.'],
        ['premium', 'Лера', 11, `Лера откроется через близкие отношения с Василисой, при ${contactStatus} очках социального рейтинга или после приёма частных покупателей.`],
      ] as const;
      for (const [channel, speaker, avatarIndex, condition] of contacts) {
        const c = phone.conversations.find(candidate => candidate.channel === channel);
        if (!c) {
          if (channel === 'premium' && phone.canIntroduce) stack.append(send('Познакомиться с Лерой', 'introduce', true, undefined, true));
          else lockedContact(channel === 'premium' ? 'Познакомиться с Лерой' : speaker, channel, condition);
          continue;
        }
        const avatar = portrait();
        avatar.src = new URL(`./assets/social-${avatarIndex}.webp`,import.meta.url).href;
        avatar.alt = speaker;
        stack.append(avatar, element('strong', '', channel === 'premium' ? 'Лера · коллекционер' : speaker));
        if (c.previous) note('Вы: ' + c.previous);
        if (c.reaction) note(speaker + ': ' + c.reaction);
        if (c.closing) note(c.closing);
        finishScene(c);
        if (c.scene) {
          const scene = c.scene;
          note([c.context, scene.line]);
          scene.answers.forEach((answer, target) => stack.append(button(answer, scene.id + target, () =>
            dispatch({ type: 'phone', choice: 'sceneReply', sceneId: scene.id, channel, target, expectedRevision: revision }))));
        }
        if (!c.offer && channel === 'antique') note('Ищу целую керамику, старинные часы или серебро. Привези находку в гараж — предложу цену.');
        if (!c.offer && channel === 'tools') note('Ищу исправный инструмент и технику. Отложи хорошие вещи, обсудим комплект.');
        if (c.offer && channel !== 'premium') {
          const offer = c.offer;
          note(`Предложение действительно по день ${offer.due} включительно.`);
          stack.append(button('Отказаться от предложения', 'decline-' + channel, () =>
            dispatch({ type: 'phone', choice: 'declineSpecial', channel, itemId: offer.itemId, expectedRevision: revision })));
          stack.append(button(`Продать «${offer.name}» за ${rubles(offer.price)}`, 'special-' + channel, () =>
            dispatch({ type: 'phone', choice: 'specialSale', channel, itemId: offer.itemId, expectedRevision: revision })));
        }
      }
      for (const event of phone.motorEvents.filter(event => event.unlocked)) {
        stack.append(send(event.title + (event.visited ? ' · знакомство состоялось' : ' · ' + rubles(event.fee)),
          'motorEvent', !event.visited && event.affordable, event.index));
      }
      if (phone.motorEvents[1]?.visited) note('После слёта коллекционеры дают +30% к оценке за новые заказы на антиквариат стоимостью от 15 000 ₽.');
      if (phone.contact) {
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
    dialog.replaceChildren(...(incoming.hidden ? [] : [incoming]), status, header, panel);
    refreshClock();
    if (app === 'chat' || app === 'conversation') {
      const chat = panel.querySelector('.game-phone__chat, .game-phone__transcript');
      if (chat) chat.scrollTop = chat.scrollHeight;
    }
    if (focus) (dialog.querySelector<HTMLElement>(`[data-phone-key="${focus}"]:not([disabled])`) ?? title).focus();
  }

  dialog.addEventListener('close', () => {
    if (!dialog.open) dialog.before(incoming);
    pendingSale = false;
    error = '';
    if (!leaving) root.querySelector<HTMLElement>('.game-phone-trigger')?.focus({ preventScroll: true });
    leaving = false;
  });
  return {
    homeActivities() {
      if (!view.phone.available) return;
      app = 'meetings';
      render();
      dialog.showModal();
    },
    update(next: Stage7View) {
      const previous = view;
      view = next;
      if (confirmedReview?.revision !== view.screen.revision) confirmedReview = undefined;
      const count = Number(view.phone.houseVisit === 'ring') + view.marketUnread + view.phone.unread + Number(Boolean(view.phone.call && !view.phone.call.hidden));
      const newNotification = previousCount !== undefined && count > previousCount;
      previousCount = count;
      if (!view.phone.available || view.paidVisit?.open || view.screen.phase === 'relationship') {
        incoming.hidden = true;
        dialog.before(incoming);
        if (dialog.open) dialog.close();
        return;
      }
      const ring = incomingRing(view);
      incoming.hidden = ring === undefined;
      accept.disabled = ring?.house === false && !view.phone.canAnswer;
      if (!dialog.open) dialog.before(incoming);
      const marketProfile = root.querySelector('.market-profile');
      if (marketProfile) marketProfile.append(actionButton('Защита от негативных отзывов','garage__button',()=>{
        app = 'profile';
        render('title');
        dialog.showModal();
      }));
      const onYard = view.screen.phase === 'home';
      const trigger = actionButton(onYard ? '' : 'Телефон', 'game-phone-trigger', () => {
        app = view.phone.session || view.phone.houseVisit === 'talk' ? 'conversation' : 'home';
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
        if (view.phone.session && view.phone.session.id !== previous?.phone.session?.id ||
          view.phone.houseVisit === 'talk' && previous?.phone.houseVisit !== 'talk') {
          app = 'conversation';
          render('title');
        } else if (app === 'conversation' && !view.phone.session && view.phone.houseVisit !== 'talk') {
          app = 'calls';
          render('title');
        } else if (app === 'smallTalk' && !view.phone.smallTalk.length) {
          app = 'chat';
          casualTopic = undefined;
          render('title');
        } else if (app === 'chat' && view.phone.relationship.active && !previous?.phone.relationship.active) {
          render(view.phone.relationship.active.answers.find(reply => reply.available)?.choice ?? 'title');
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
