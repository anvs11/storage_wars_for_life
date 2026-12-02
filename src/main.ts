import { localizeDisplay } from './i18n/display';
import { languageSettings, type LanguagePreference } from './i18n/settings';
import { translateText } from './i18n/content';
import { renderShop } from './ui/coin-shop';
import { entitlement, type Product } from './game/purchases';
import { settlePurchase, type Payments, type PlatformProduct } from './platform/purchases';
import { testPayments } from './platform/yandex-ads';
import { weekOf } from './game/life';
import { auctionCallStart } from './game/open-bidding';
import { openNewGarage } from './ui/garage-opening';
import { createAuctionAudio } from './ui/auction-audio';
import { getView, newGame, purchaseDay, restartProfile } from './game/stage7-engine';
import type { Stage7Dispatch, Stage7State } from './game/stage7-engine';
import type { SaveStorage } from './platform/save';
import { applySavedCommand, load, resetSave } from './platform/stage7-save';
import { platformLanguage, signalGameReady, showFullscreenAd, showRewardedVideo } from './platform/yandex-ads';
import { actionButton, element } from './ui/dom';
import { mountStage7 } from './ui/stage7';
import { mountFirstSteps } from './ui/first-steps';
import { createShowroom } from './ui/showroom';
import { createHouseShowroom } from './ui/house-showroom';
import { createPhone, incomingRing } from './ui/phone';
import './ui/landscape.css';

const tipsPreference = 'storage-wars.hide-tips';
const bidQuestions = ['bid-ask-1', 'bid-ask-2', 'bid-ask-3'] as const;
const closingCount = ['count-once', 'count-twice', 'count-three'] as const;

async function start(root: HTMLElement): Promise<void> {
  const storage: SaveStorage = {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  };
  root.textContent = 'Загрузка / Loading…';
  let timer: number | undefined;
  const system = await Promise.race([
    platformLanguage(),
    new Promise<string>(resolve => { timer = window.setTimeout(() => {
      console.warn('Platform language timed out; using browser language');
      resolve(navigator.language);
    }, 5000); }),
  ]).finally(() => window.clearTimeout(timer));
  const language = languageSettings(system, storage);
  document.documentElement.lang = language.locale;
  const refreshLanguage = localizeDisplay(document.body, () => language.locale);
  root.replaceChildren();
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
  let displayedView: ReturnType<typeof getView> | undefined;
  let watching = false;
  let nightAdPending = false;
  const audio = createAuctionAudio();
  const captions = element('div', 'auction-caption');
  captions.setAttribute('role', 'status');
  root.after(captions);
  let captionTimer: number | undefined;
  const lines = {
    'auction-start': 'Bidding is open!', 'bid-ask-1': 'Who will bid more?', 'bid-ask-2': 'Do I hear another bid?',
    'bid-ask-3': 'Any more bids?', 'bid-accepted': 'Bid accepted!', 'count-once': 'Going once…',
    'count-twice': 'Going twice…', 'count-three': 'Final call!', 'sold-player': 'Sold to you!',
    'sold-rival': 'Sold to another bidder!', unsold: 'No sale.',
  } as const;
  function announce(line: keyof typeof lines) {
    if (language.locale === 'ru') return audio.announce(line);
    captions.textContent = lines[line];
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => { captions.textContent = ''; }, 2000);
  }
  function languageControl() {
    const label = element('label', 'language-control');
    label.dataset.languageControl = '';
    label.append(element('span', '', '🌐'));
    const control = element('select', '');
    control.setAttribute('aria-label', 'Язык');
    for (const [id, name] of [['auto', 'Авто'], ['ru', 'Русский'], ['en', 'English']] as const) {
      const option = element('option', '', name);
      option.value = id;
      control.append(option);
    }
    control.value = language.preference;
    control.onchange = () => {
      language.choose(control.value as LanguagePreference);
      audio.stopVoice();
      captions.textContent = '';
      document.documentElement.lang = language.locale;
      refreshLanguage();
    };
    label.append(control);
    return label;
  }
  let muted = false;
  let showingPlatform = false;
  let sdkPaused = false;
  let blurred = false;
  const portrait = matchMedia('(orientation: portrait)');
  const paused = () => portrait.matches || document.hidden || blurred || showingPlatform || sdkPaused;
  const syncPause = () => {
    audio.setPaused(paused());
    const blocked = portrait.matches || showingPlatform || sdkPaused;
    for (const panel of [root, feedback, ...document.querySelectorAll<HTMLElement>('dialog, .incoming-call')])
      panel.inert = blocked;
  };
  document.addEventListener('visibilitychange', syncPause);
  portrait.addEventListener('change', syncPause);
  window.addEventListener('blur', () => { blurred = true; syncPause(); });
  window.addEventListener('focus', () => { blurred = false; syncPause(); });
  syncPause();
  async function platformWindow<T>(run: () => Promise<T>): Promise<T> {
    showingPlatform = true;
    syncPause();
    try { return await run(); }
    finally {
      showingPlatform = false;
      syncPause();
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
    const previousView = displayedView!;
    const previousGame = previous.base.base.game;
    const game = result.state.base.base.game;
    const won = game.phase === 'reveal' && (previousGame.phase === 'inspection' || previousGame.phase === 'bidding');
    const rivalBid = command.type === 'auctionTick' && result.state.base.base.game.phase === 'inspection'
      && (result.state.round?.bids.length ?? 0) > (previous.round?.bids.length ?? 0);
    const lost = command.type === 'auctionTick' && game.phase === 'result';
    const view = show(result.state, '', visit !== undefined && visit !== previous.paidVisit?.record);
    if (won || lost || rivalBid || command.type === 'bid' || command.type === 'openBox') {
      if (!muted && window.navigator.userActivation?.isActive) navigator.vibrate?.(20);
    }
    if (won || lost) {
      audio.play('gavel');
      announce(won ? 'sold-player' : previous.round?.bids.length ? 'sold-rival' : 'unsold');
    } else if (command.type === 'startAuction') {
      announce('auction-start');
    } else if (command.type === 'bid' || rivalBid) {
      audio.play('bid');
      announce(rivalBid ? bidQuestions[(view.auction?.offerIndex ?? 0) % bidQuestions.length]! : 'bid-accepted');
    } else if (command.type === 'auctionTick' && view.auction?.running) {
      const count = closingCount[view.auction.elapsed - auctionCallStart];
      if (count) announce(count);
    } else if (previousView.auction?.running && !view.auction?.running) {
      audio.stopVoice();
    }
    if (command.type === 'openBox') audio.play('box-open');
    if (command.type === 'inspect') audio.play('find');
    if (game.bank > previousGame.bank && (command.type === 'instantSale' || command.type === 'acceptOffer' ||
        command.type === 'sellItem' || command.type === 'sellAll' || command.type === 'sellVehicle' ||
        command.type === 'phone' && (command.choice === 'sell' || command.choice === 'specialSale'))) audio.play('sale');
    if (command.type === 'buyHouse' || command.type === 'buyVehicle' || command.type === 'buyPersonalCar' ||
        command.type === 'buyBaggage') audio.play('purchase');
    if (view.phone.available && !incomingRing(view) &&
        (view.phone.unread > previousView.phone.unread || view.marketUnread > previousView.marketUnread)) audio.play('notification');
    if (command.type === 'buyHouse') {
      houseShowroom.close();
      openNewGarage(root, command.level, () => dispatch({ type: 'navigate', room: 'garage',
        expectedRevision: result.state.base.base.game.revision }), audio.play);
    }
    if (command.type === 'sleep' && !entitlement(result.state.receipts ?? [],'remove_forced_ads', purchaseDay(result.state))) {
      const returnFocus = root.contains(document.activeElement);
      nightAdPending = true;
      void platformWindow(showFullscreenAd).finally(() => {
        nightAdPending = false;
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
  function show(nextState: Stage7State, message = '', animateVisit = false) {
    state = nextState;
    notify(message);
    const view = getView(state);
    if (displayedView?.screen.phase !== view.screen.phase) root.scrollTop = 0;
    displayedView = view;
    const auctionRef = view.auction && view.screen.phase === 'inspection'
      ? { lotNumber: view.screen.lotNumber, offerIndex: view.auction.offerIndex } : undefined;
    const send: Stage7Dispatch = command => dispatch(auctionRef ? { ...command, auctionRef } : command);
    window.clearTimeout(auctionTimer);
    if (view.auction && state.round) {
      const tick = () => {
        if (state !== nextState) return;
        if (paused() || document.querySelector('dialog[open], .game-menu[open], .tour-curtain')) {
          auctionTimer = window.setTimeout(tick, 500);
        } else send({ type: 'auctionTick', expectedRevision: view.screen.revision });
      };
      auctionTimer = window.setTimeout(tick, 1000);
    }
    mountStage7(root, view, send, animateVisit, () => {
      if (view.screen.phase === 'job') dispatch({ type:'navigate', room:'home', expectedRevision:view.screen.revision });
      if (state?.base.base.game.phase === 'hub') openShop();
    }, audio.play);
    showroom.update(view);
    houseShowroom.update(view);
    phone.update(view);
    syncPause();
    audio.setPhone(Boolean(incomingRing(view)), view.phone.available && (Boolean(view.phone.session) || view.phone.houseVisit === 'talk'));
    if (!checkedPurchases && nextState.base.base.game.phase === 'hub' && nextState.base.opening === null) {
      checkedPurchases = true;
      void restorePurchases();
    }
    const menu = element('details', 'game-menu');
    const menuActions = element('div', 'game-menu__actions');
    const languagePicker = languageControl();
    menuActions.append(languagePicker);
    menu.append(element('summary', '', '🌐 Меню'), menuActions);
    const header = root.querySelector('.garage__header');
    header?.querySelector('.game-menu')?.remove();
    header?.append(menu);
    if (nextState.base.opening !== null) return view;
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
    menuActions.prepend(actionButton('Начать заново', 'garage__button', () => {
      if (window.confirm(translateText('Начать новую игру? Текущая партия будет удалена.', language.locale))) startNew();
    }), tipsToggle);
    const sound = actionButton(muted ? 'Включить звук' : 'Выключить звук', 'garage__button', () => {
      muted = !muted;
      audio.setMuted(muted);
      sound.textContent = muted ? 'Включить звук' : 'Выключить звук';
      try { storage.setItem('storage-wars.mute-sounds', muted ? '1' : '0'); } catch { /* Use session preference. */ }
    });
    if (nextState.base.base.game.phase === 'hub' && !view.paidVisit?.open)
      menuActions.prepend(actionButton('Магазин монет', 'garage__button', () => { menu.open = false; openShop(); }));
    languagePicker.before(sound);
    renderTips();
    return view;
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
  refreshLanguage();
  // The opening scene can still be downloading when its controls are mounted.
  const openingImage = root.querySelector('img');
  const painted = () => requestAnimationFrame(() => {
    void signalGameReady(value => { sdkPaused = value; syncPause(); });
  });
  if (openingImage) void openingImage.decode().catch(() => {}).then(painted);
  else painted();
}

const root = document.getElementById('app');
if (root) void start(root);
