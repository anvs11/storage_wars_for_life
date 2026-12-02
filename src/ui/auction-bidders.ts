import type { AuctionOpponentView, Stage3AuctionView } from '../game/stage3-contract';
import { auctionCall } from '../game/open-bidding';
import type { Stage7View } from '../game/stage7-engine';
import irina from './assets/bidder-irina.jpg';
import lev from './assets/bidder-lev.jpg';
import marina from './assets/bidder-marina.jpg';
import oleg from './assets/bidder-oleg.jpg';
import playerPortrait from './assets/bidder-player.jpg';
import semyon from './assets/bidder-semyon.jpg';
import viktor from './assets/bidder-viktor.jpg';
import viktoria from './assets/bidder-viktoria.jpg';
import { element, rubles } from './dom';
import type { SoundEffect } from './auction-audio';

const portraits: Record<string, string> = {
  Ирина: irina, Лев: lev, Марина: marina, Олег: oleg, Семён: semyon, Виктор: viktor, Виктория: viktoria,
};
const calls = ['Я!', 'Деньги!', 'Здесь!'] as const;
const hostQuestions = ['Кто даст', 'Я слышу', 'Теперь'] as const;

export function auctioneerLine({ standing, ask, elapsed, offerIndex }: NonNullable<Stage7View['auction']>) {
  const call = auctionCall(elapsed);
  if (call) return `${standing ? rubles(standing) : 'Без ставок'} — ${call}…`;
  return `${hostQuestions[offerIndex % hostQuestions.length]} ${rubles(ask)}?`;
}
Object.assign(portraits, { Артём: oleg, Алла: irina, Никита: lev, Софья: viktoria, Денис: semyon });
function castPortraits(names: readonly string[]) {
  const used = new Set<string>();
  return names.map(name => {
    const preferred = portraits[name];
    const photo = preferred && !used.has(preferred) ? preferred : Object.values(portraits).find(url => !used.has(url))!;
    used.add(photo);
    return photo;
  });
}
const introductions = [
  'Ищу инструмент для мастерской.', 'Хороший свет многое выдаёт.', 'Сначала посмотрим на петли.',
  'За закрытую коробку спорить интересно.', 'Сегодня багажник пустой.', 'Посмотрим, кому повезёт.',
  'Люблю старые мастерские.', 'У меня есть предел.', 'Главное — вовремя остановиться.',
  'За такую мебель стоит побороться.', 'Я запоминаю каждую ставку.', 'Считаем до последнего рубля.',
  'У двери обычно самое интересное.', 'За редкой вещью я подожду.', 'Сегодня ищу подарок.',
  'Приценюсь на месте.', 'Хочу увидеть, что под чехлом.', 'В прошлый раз выручила мелочёвка.',
  'За пустой ящик не переплачу.', 'Начнём с осмотра.',
];

interface VisitIntro { lot: number; deadline?: number; quotes: string[] }
const visits = new WeakMap<HTMLElement, VisitIntro>();
export function clearInspection(root: HTMLElement) {
  visits.delete(root);
}

export function showInspection(root: HTMLElement, scene: HTMLElement, lot: number, names: string[], subsequent: boolean,
  startBidding: () => void, skip: () => void, play: (cue: SoundEffect) => void) {
  let visit = visits.get(root);
  if (!visit || visit.lot !== lot) {
    const pool = [...introductions];
    visit = { lot, quotes: names.map(() => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!) };
    visits.set(root, visit);
  }
  const state = visit;
  const overlay = element('section', 'inspection-overlay');
  scene.append(overlay);
  const objects = scene.querySelector<HTMLElement>('.garage__items');
  if (objects) objects.inert = true;
  const begin = () => {
    const opening = state.deadline === undefined;
    state.deadline ??= Date.now() + 6100;
    overlay.replaceChildren();
    overlay.classList.add('inspection-overlay--open');
    overlay.classList.toggle('inspection-overlay--resumed', !opening);
    const clock = element('strong', 'inspection-clock');
    const notice = element('span', 'inspection-notice', 'Осмотрите гараж');
    const pass = element('button', 'garage__button inspection-skip', 'Пропустить');
    pass.onclick = () => {
      overlay.inert = true;
      if (objects) objects.inert = true;
      skip();
    };
    overlay.append(notice);
    const tools = element('div', 'inspection-tools');
    tools.append(clock, pass);
    scene.closest('.auction-layout')?.append(tools);
    if (opening) {
      const lock = element('div', 'garage-padlock');
      lock.setAttribute('aria-hidden', 'true');
      lock.append(element('i', 'cutter-arm'), element('i', 'cutter-arm cutter-arm--lower'));
      overlay.append(lock);
      window.setTimeout(() => { if (overlay.isConnected && !overlay.inert) play('lock-cut'); }, 370);
      window.setTimeout(() => { if (overlay.isConnected && !overlay.inert) play('door-open'); }, 450);
    }
    let lastTick = Date.now();
    function tick() {
      if (!overlay.isConnected || overlay.inert) return;
      const now = Date.now();
      if (document.hidden || root.inert || document.querySelector('.game-menu[open], dialog[open]')) {
        state.deadline! += now - lastTick;
        lastTick = now;
        window.setTimeout(tick, 150);
        return;
      }
      lastTick = now;
      const left = state.deadline! - now;
      if (objects) objects.inert = left > 5000 || left <= 0;
      clock.textContent = String(Math.min(5, Math.ceil(left / 1000)));
      if (left <= 0) startBidding();
      else window.setTimeout(tick, Math.min(left, 150));
    }
    tick();
    let pending: HTMLButtonElement | undefined;
    let completing = false;
    objects?.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      if (!target || completing) return;
      event.stopImmediatePropagation();
      pending?.classList.remove('inspection-working');
      pending = target;
      target.classList.add('inspection-working');
      function finishInspection() {
        if (pending !== target || !target?.isConnected) return;
        if (root.inert || document.hidden) {
          window.setTimeout(finishInspection, 150);
          return;
        }
        pending = undefined;
        target.classList.remove('inspection-working');
        if (Date.now() >= state.deadline!) return;
        completing = true;
        target.click();
        completing = false;
      }
      window.setTimeout(finishInspection, 650);
    }, true);
  };
  if (state.deadline || subsequent) return begin();
  overlay.append(element('h2', '', 'Сегодня на торгах'));
  const photos = castPortraits(names);
  names.forEach((name, index) => {
    const card = element('div', 'inspection-guest');
    card.style.animationDelay = `${index * .45}s`;
    const image = element('img', '');
    image.src = photos[index]!;
    image.alt = '';
    const quote = element('span', '', state.quotes[index]);
    quote.style.animationDelay = `${index * .45 + .18}s`;
    card.append(image, element('strong', '', name), quote);
    overlay.append(card);
  });
  const start = element('button', 'garage__button garage__button--primary', 'Начать');
  start.onclick = begin;
  window.setTimeout(() => { if (overlay.isConnected) overlay.append(start); }, names.length * 450 + 80);
}

function bidderRow(name: string, photo?: string) {
  const row = element('li', 'auction-bidder');
  const portrait = element('div', 'auction-bidder__portrait');
  if (photo) {
    const image = element('img', '');
    image.src = photo;
    image.alt = '';
    portrait.append(image);
  } else {
    const initial = element('span', '', name.charAt(0));
    initial.setAttribute('aria-hidden', 'true');
    portrait.append(initial);
  }
  portrait.append(element('strong', '', name));
  const speech = element('span', 'auction-bidder__speech');
  row.append(portrait, speech);
  return { row, speech };
}

export function auctionCast(view: Extract<Stage3AuctionView, { phase: 'inspection' | 'bidding' }>) {
  const sidebar = element('aside', 'auction-bidders');
  sidebar.setAttribute('aria-label', 'Участники торгов');
  sidebar.append(element('h2', '', 'Участники'));
  const list = element('ul', '');
  sidebar.append(list);

  const opponents: readonly AuctionOpponentView[] = view.opponents ?? (view.phase === 'bidding'
    ? [{ name: view.leaderName, amount: view.currentPrice, state: 'leading' }] : []);
  const photos = castPortraits(opponents.map(opponent => opponent.name));
  const rows = opponents.map((opponent, index) => {
    const { name, amount, state } = opponent;
    const { row, speech } = bidderRow(name, photos[index]);
    row.dataset.bidderState = state;
    speech.textContent = amount === null ? (state === 'out' ? 'Пас' : '') : rubles(amount);
    list.append(row);
    return { opponent, row, speech };
  });
  const player = bidderRow('Вы', playerPortrait);
  player.row.classList.add('auction-bidder--player');
  player.speech.textContent = view.phase === 'bidding' ? rubles(view.lastPlayerBid) : '';
  list.append(player.row);

  const prompt = element('div', 'auctioneer');
  const line = element('p', '');
  line.setAttribute('role', 'status');
  const next = view.phase === 'inspection' ? `Начинаем с ${rubles(view.nextBidAmount)}.`
    : `Кто даст ${rubles(view.nextBidAmount)}?`;
  line.textContent = next;
  prompt.append(element('span', '', 'Ведущий'), line);

  function play(done: () => void): void {
    const steps: { run: () => void; duration: number }[] = [];
    const replying = rows.filter(({ opponent }) => opponent.amount !== null);
    if (view.phase !== 'bidding' || !replying.length) {
      done();
      return;
    }
    for (const { row, speech } of replying) {
      row.dataset.bidderState = 'waiting';
      speech.textContent = '—';
    }
    const playerBid = view.lastPlayerBid;
    line.textContent = `Принято, ${rubles(playerBid)}.`;
    replying.forEach(({ row, speech, opponent }, index) => {
      const amount = opponent.amount!;
      steps.push(
        { run: () => { line.textContent = `Кто даст ${rubles(amount)}?`; }, duration: 380 },
        { run: () => {
          row.dataset.bidderState = 'speaking';
          speech.textContent = calls[(playerBid + index) % calls.length]!;
        }, duration: 610 },
        { run: () => {
          row.dataset.bidderState = 'bid';
          speech.textContent = rubles(amount);
        }, duration: 310 },
      );
    });
    function advance(index: number): void {
      if (!sidebar.isConnected) return;
      const step = steps[index];
      if (step) {
        step.run();
        window.setTimeout(() => advance(index + 1), step.duration);
        return;
      }
      for (const { row, opponent } of replying) row.dataset.bidderState = opponent.state;
      line.textContent = next;
      done();
    }
    window.setTimeout(() => advance(0), 360);
  }

  return { sidebar, prompt, play };
}
