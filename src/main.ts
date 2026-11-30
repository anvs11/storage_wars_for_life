import { renderShop } from './ui/coin-shop';
import { entitlement, type Product } from './game/purchases';
import { settlePurchase, type Payments, type PlatformProduct } from './platform/purchases';
import { testPayments } from './platform/yandex-ads';
import { weekOf } from './game/life';
import { openNewGarage } from './ui/garage-opening';
import { createAuctionAudio } from './ui/auction-audio';
import { auctioneerLine } from './ui/auction-bidders';
import { getView, newGame, purchaseDay, restartProfile } from './game/stage7-engine';
import type { Stage7Dispatch, Stage7State } from './game/stage7-engine';
import type { SaveStorage } from './platform/save';
import { applySavedCommand, load, resetSave } from './platform/stage7-save';
import { signalGameReady, showFullscreenAd, showRewardedVideo } from './platform/yandex-ads';
import { actionButton, element, rubles } from './ui/dom';
import { mountStage7 } from './ui/stage7';
import { mountFirstSteps } from './ui/first-steps';
import { createShowroom } from './ui/showroom';
import { createHouseShowroom } from './ui/house-showroom';
import { createPhone } from './ui/phone';

const tipsPreference = 'storage-wars.hide-tips';

function start(root: HTMLElement): void {
  const storage: SaveStorage = {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  };
  const feedback = document.createElement('div');
  feedback.style.cssText = 'background: #fff; color: #111; font: 1rem system-ui, sans-serif;';
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  const action = document.createElement('button');
  action.type = 'button';
  action.hidden = true;
  action.style.margin = '0 1rem 0.75rem';
  feedback.append(status, action);
  root.before(feedback);

  let state: Stage7State | undefined;
  let watching = false;
  let nightAdPending = false;
  const audio = createAuctionAudio();
  let muted = false;
  let showingPlatform = false;
  document.addEventListener('visibilitychange', () => audio.setPaused(document.hidden || showingPlatform));
  async function platformWindow<T>(run: () => Promise<T>): Promise<T> {
    showingPlatform = true;
    audio.setPaused(true);
    const panels = [root, ...document.querySelectorAll<HTMLElement>('dialog[open]')].filter(el => !el.inert);
    panels.forEach(el => { el.inert = true; });
    try { return await run(); }
    finally {
      panels.forEach(el => { el.inert = false; });
      showingPlatform = false;
      audio.setPaused(document.hidden);
    }
  }
  let tipsHidden = false;
  try {
    muted = storage.getItem('storage-wars.mute-sounds') === '1';
    audio.setMuted(muted);
    tipsHidden = storage.getItem(tipsPreference) === '1';
  } catch {
    // Keep tips available when browser storage is blocked.
  }

  function notify(message: string, nextAction?: { label: string; run: () => void }): void {
    status.textContent = message;
    status.style.padding = message ? '0.75rem 1rem' : '';
    action.hidden = !nextAction;
    action.textContent = nextAction?.label ?? '';
    action.onclick = nextAction?.run ?? null;
  }

  const dispatch: Stage7Dispatch = (command) => {
    if (!state || nightAdPending) return;
    const result = applySavedCommand(storage, state, command);
    if (result.kind === 'ignored') {
      if (command.type === 'phone' && command.expectedRevision === state.base.base.game.revision)
        phone.error('Сейчас это действие недоступно. Проверь договорённости и время в календаре.');
      return;
    }
    if (result.kind === 'failed') {
      notify(result.message, { label: 'Повторить действие', run: () => dispatch(command) });
      showroom.error(result.message);
      houseShowroom.error(result.message);
      phone.error(result.message);
      return;
    }
    const visit = result.state.paidVisit?.record;
    const previous = state;
    const won = result.state.base.base.game.phase === 'reveal' && previous.base.base.game.phase === 'inspection';
    const rivalBid = command.type === 'auctionTick' && result.state.base.base.game.phase === 'inspection'
      && (result.state.round?.bids.length ?? 0) > (previous.round?.bids.length ?? 0);
    const lost = command.type === 'auctionTick' && result.state.base.base.game.phase === 'result';
    show(result.state, '', visit !== undefined && visit !== state.paidVisit?.record);
    if (won || lost || rivalBid || command.type === 'openBox' || command.type === 'bid') {
      audio.play(won || lost ? 'win' : command.type === 'openBox' ? 'reveal' : 'bid');
      if (!muted && window.navigator.userActivation?.isActive) navigator.vibrate?.(20);
    }
    const game = result.state.base.base.game;
    if (won && game.phase === 'reveal') audio.announce(`Лот ваш за ${rubles(game.purchasePrice)}!`);
    else if (lost) audio.announce(getView(result.state).closingCall ?? 'Торги окончены.');
    else if (command.type === 'startAuction' || command.type === 'bid' || command.type === 'auctionTick') {
      const currentAuction = getView(result.state).auction;
      if (currentAuction?.running) {
        const line = auctioneerLine(currentAuction);
        const previousAuction = getView(previous).auction;
        if (command.type === 'startAuction' || !previousAuction || line !== auctioneerLine(previousAuction)) audio.announce(line);
      }
    }
    if (command.type === 'buyHouse') {
      houseShowroom.close();
      openNewGarage(root, command.level, () => dispatch({ type: 'navigate', room: 'garage',
        expectedRevision: result.state.base.base.game.revision }), () => audio.play('unlock'));
    }
    if (command.type === 'sleep' && !entitlement(result.state.receipts ?? [],'remove_forced_ads', purchaseDay(result.state))) {
      const returnFocus = root.contains(document.activeElement);
      nightAdPending = true;
      root.inert = true;
      void platformWindow(showFullscreenAd).finally(() => {
        nightAdPending = false;
        root.inert = false;
        if (returnFocus) root.querySelector<HTMLButtonElement>('[data-screen-focus="wake-up"]')?.focus();
      });
    }
  };
  const showroom = createShowroom(root, dispatch);
  const houseShowroom = createHouseShowroom(root, dispatch, () => phone.homeActivities());
  const phone = createPhone(root, dispatch, () => platformWindow(showRewardedVideo));

  const shop = element('dialog','coin-shop');
  shop.setAttribute('aria-label','Магазин монет');
  root.after(shop);
  let payments: Payments | undefined;
  let catalog: PlatformProduct[] = [];
  let paymentBusy = false;
  let checkedPurchases = false;

  function grant(id:Product, token:string) {
    if (!state || state.base.base.game.phase !== 'hub') return false;
    if (!state.receipts?.some(r=>r.purchaseToken === token)) dispatch({type:'grantPurchase',
      receipt:{ productID:id, purchaseToken:token, day:purchaseDay(state) }, expectedRevision:state.base.base.game.revision});
    return state.receipts?.some(r=>r.purchaseToken === token && r.productID === id) ?? false;
  }

  async function restorePurchases() {
    if (paymentBusy) return;
    paymentBusy = true;
    try {
      payments = await testPayments();
      if (!payments) return;
      catalog = await payments.getCatalog();
      for (const purchase of await payments.getPurchases()) await settlePurchase(payments,purchase,grant);
      if (shop.open) openShop('Покупки проверены.');
    } catch { if (shop.open) openShop('Не удалось загрузить покупки. Повторите восстановление.'); }
    finally { paymentBusy = false; }
  }

  function openShop(message = '') {
    if (!state) return;
    const before = state;
    const game = before.base.base.game;
    const week = weekOf(before.calendar.day);
    const remaining = 3 - (before.videoWallet?.week === week ? before.videoWallet.count : 0);
    const bonus = actionButton('Посмотреть видео · +1 000 ₽', 'garage__button garage__button--primary', async () => {
      if (watching || state !== before) return;
      watching = true;
      bonus.disabled = true;
      const result = await platformWindow(showRewardedVideo);
      watching = false;
      const eligible = state === before;
      if (eligible && result === 'rewarded') dispatch({type:'creditVideo', week, expectedRevision: game.revision});
      if (shop.open) openShop(result === 'unavailable' ? 'Видео сейчас недоступно.' : result === 'closed' ? 'Просмотр завершён без награды.'
        : !eligible || state === before ? 'Начисление не подтверждено. Проверьте сообщение игры.' : 'Начислено 1 000 игровых рублей.');
    });
    bonus.disabled = !remaining || watching;
    const today = purchaseDay(before);
    const end = Math.max(0,...(before.receipts ?? []).filter(r => r.productID === 'review_protection_7d').map(r=>r.day + 7));
    renderShop(shop,{
      bank:game.bank, paidBalance:before.paidBalance ?? 0, remaining, message, bonus, catalog,
      active:id=>entitlement(before.receipts ?? [],id,today), daysLeft:Math.max(0,end-today),
      ...(getView(before).grantAvailableInShop ? {aid:()=>{
        dispatch({type:'recoverCapital',expectedRevision:game.revision});
        openShop();
      }} : {}),
      ...(payments || import.meta.env.DEV && import.meta.env.VITE_YANDEX_TEST_PAYMENTS === '1' ? {restore:restorePurchases} : {}),
      buy:async id=>{
        if (!payments || paymentBusy || !state || entitlement(state.receipts ?? [],id,purchaseDay(state))) return;
        paymentBusy = true;
        let saved = false;
        try {
          const provider = payments;
          const purchase = await platformWindow(() => provider.purchase({id}));
          if (purchase.productID !== id) throw Error('Unexpected product');
          await settlePurchase(provider,purchase,(product,token)=> {
            saved = grant(product,token);
            return saved;
          });
          if (shop.open) openShop('Покупка сохранена.');
        } catch {
          if (shop.open) openShop(saved ? 'Начисление сохранено. Завершите обработку через восстановление покупок.'
            : 'Покупка не подтверждена. Проверьте покупки повторно.');
        } finally { paymentBusy = false; }
      },
    });
  }
  let auctionTimer: number | undefined;
  function show(nextState: Stage7State, message = '', animateVisit = false): void {
    state = nextState;
    notify(message);
    const view = getView(state);
    const auctionRef = view.auction && view.screen.phase === 'inspection'
      ? { lotNumber: view.screen.lotNumber, offerIndex: view.auction.offerIndex } : undefined;
    const send: Stage7Dispatch = command => dispatch(auctionRef ? { ...command, auctionRef } : command);
    window.clearTimeout(auctionTimer);
    if (view.auction && state.round) {
      const tick = () => {
        if (state !== nextState) return;
        if (document.hidden || document.querySelector('dialog[open], .game-menu[open], .tour-curtain')) {
          auctionTimer = window.setTimeout(tick, 500);
        } else send({ type: 'auctionTick', expectedRevision: view.screen.revision });
      };
      auctionTimer = window.setTimeout(tick, 1000);
    }
    mountStage7(root, view, send, animateVisit, () => {
      if (view.screen.phase === 'job') dispatch({ type:'navigate', room:'home', expectedRevision:view.screen.revision });
      if (state?.base.base.game.phase === 'hub') openShop();
    });
    showroom.update(view);
    houseShowroom.update(view);
    phone.update(view);
    if (!checkedPurchases && nextState.base.base.game.phase === 'hub' && nextState.base.opening === null) {
      checkedPurchases = true;
      void restorePurchases();
    }
    if (nextState.base.opening !== null) return;
    const menu = element('details', 'game-menu');
    const tipsToggle = actionButton('', 'garage__button', () => setTips(!tipsHidden, true));
    function setTips(hidden: boolean, focusMenu = false): void {
      tipsHidden = hidden;
      try { storage.setItem(tipsPreference, hidden ? '1' : '0'); } catch { /* Session preference still applies. */ }
      root.querySelector('.first-step')?.remove();
      renderTips();
      if (focusMenu) {
        menu.open = false;
        menu.querySelector('summary')?.focus({ preventScroll: true });
      }
    }
    function renderTips(): void {
      tipsToggle.textContent = tipsHidden ? 'Показать обучение' : 'Скрыть обучение';
      if (!tipsHidden) mountFirstSteps(root, nextState, view, () => setTips(true, true));
    }
    const menuActions = element('div', 'game-menu__actions');
    menuActions.append(actionButton('Начать заново', 'garage__button', () => {
      if (window.confirm('Начать новую игру? Текущая партия будет удалена.')) startNew();
    }), tipsToggle);
    const sound = actionButton(muted ? 'Включить звук' : 'Выключить звук', 'garage__button', () => {
      muted = !muted;
      audio.setMuted(muted);
      sound.textContent = muted ? 'Включить звук' : 'Выключить звук';
      try { storage.setItem('storage-wars.mute-sounds', muted ? '1' : '0'); } catch { /* Use session preference. */ }
    });
    if (nextState.base.base.game.phase === 'hub' && !view.paidVisit?.open)
      menuActions.prepend(actionButton('Магазин монет', 'garage__button', () => { menu.open = false; openShop(); }));
    menuActions.append(sound);
    menu.append(element('summary', '', 'Меню'), menuActions);
    const header = root.querySelector('.garage__header');
    header?.querySelector('.game-menu')?.remove();
    header?.append(menu);
    renderTips();
  }

  function startNew(): void {
    const fresh = restartProfile(state);
    const result = resetSave(storage, fresh);
    if (result.ok) {
      checkedPurchases = false;
      show(fresh);
    } else {
      notify(result.message, { label: 'Начать новую игру', run: startNew });
    }
  }

  function resume(): void {
    const result = load(storage);
    switch (result.kind) {
      case 'loaded':
        show(result.state);
        break;
      case 'recovered':
        show(result.state, result.message);
        break;
      case 'new':
        show(newGame());
        break;
      case 'damaged':
        notify(result.message, { label: 'Начать новую игру', run: startNew });
        break;
      case 'unavailable':
        notify(result.message, { label: 'Повторить загрузку', run: resume });
        break;
    }
  }

  resume();
  // The opening scene can still be downloading when its controls are mounted.
  const openingImage = root.querySelector('img');
  const painted = () => requestAnimationFrame(() => { void signalGameReady(); });
  if (openingImage) void openingImage.decode().catch(() => {}).then(painted);
  else painted();
}

const root = document.getElementById('app');
if (root) start(root);
