import { localizeDisplay } from './i18n/display';
import { languageSettings, type LanguagePreference } from './i18n/settings';
import { translateText } from './i18n/content';
import { renderAdShop, renderShop, type ShopState } from './ui/coin-shop';
import { adPacks, emptyAdPacks, type AdPack } from './game/ad-packs';
import type { Product, SaleProduct } from './game/purchases';
import { profileFrame as buildProfileFrame, type ProfileFrame } from './game/profile-frame';
import { accountApi, AccountError, finishConsumption, type Account } from './platform/account-api';
import { availableOffers, settlePurchase, type Payments, type PlatformProduct, type SignedPayments } from './platform/purchases';
import { weekOf } from './game/life';
import { auctionCallStart } from './game/open-bidding';
import { openNewGarage } from './ui/garage-opening';
import { createAuctionAudio } from './ui/auction-audio';
import { applyAdPack, canWatchAdPack, newGame, purchaseDay, restartProfile, vkSmallAdUsed, vkAdCooldownDays } from './game/stage7-engine';
import type { Stage7Command, Stage7Dispatch, Stage7State } from './game/stage7-engine';
import type { SaveStorage } from './platform/save';
import { applySavedCommand, encodeStage7Snapshot, load, resetSave, save } from './platform/stage7-save';
import { gamePlatform, guestStorage, namespacedStorage, type OrderResult } from './platform/platform';
import type { VkSaveStatus } from './platform/vk-cloud-save';
import { CloudConflict, cloudStartupState, openCloudProfile, settleCloudPurchase, withCloudDeadline, yandexPurchaseAllowed, yandexTestPayload, type YandexCloudMode, type YandexCloudProfile } from './platform/yandex-cloud';
import { actionButton, element, rubles } from './ui/dom';
import { mountStage7 } from './ui/stage7';
import { mountFirstSteps } from './ui/first-steps';
import { createShowroom } from './ui/showroom';
import { createHouseShowroom } from './ui/house-showroom';
import { createPhone, incomingRing } from './ui/phone';
import './ui/landscape.css';

const tipsPreference = 'storage-wars.hide-tips';
const guestPreference = 'storage-wars.guest-session';
const bidQuestions = ['bid-ask-1', 'bid-ask-2', 'bid-ask-3'] as const;
const closingCount = ['count-once', 'count-twice', 'count-three'] as const;
const vkSaveMessages: Record<VkSaveStatus, [string, string]> = {
  ready: ['', ''],
  saving: ['Сохраняем прогресс в VK…', 'Saving progress to VK…'],
  saved: ['Прогресс сохранён в VK', 'Progress saved to VK'],
  offline: ['Облако VK недоступно. На другом устройстве последние изменения могут отсутствовать.',
    'VK cloud is unavailable. Recent changes may be missing on another device.'],
  conflict: ['Копии на устройствах разошлись. Облачная и локальная копии сохранены отдельно.',
    'The saves differ. The cloud and device copies have been kept separately.'],
  recovered: ['Восстановлена резервная копия VK. Синхронизация приостановлена.',
    'The VK backup was restored. Sync is paused.'],
  limit: ['Сохранение превышает лимит облака VK. Последние изменения остались на этом устройстве.',
    'The save exceeds the VK cloud limit. Recent changes remain on this device.'],
};

async function start(root: HTMLElement): Promise<void> {
  const platform = await gamePlatform();
  const okIntegration = platform.environment === 'ok' && import.meta.env.VITE_OK_ACCUMULATED_ADS === '1';
  const vkLayout = import.meta.env.MODE === 'vk' && (platform.environment === 'vk' || okIntegration);
  const vkDev = vkLayout && import.meta.env.VITE_VK_CLOUD_SAVE === '1';
  const yandexRelease = import.meta.env.MODE === 'yandex' && platform.environment === 'yandex';
  if (yandexRelease) document.body.dataset.yandexRelease = '';
  const compactLayout = vkDev || platform.environment === 'yandex';
  if (vkLayout || compactLayout) {
    if (vkLayout) document.body.dataset.vkLayout = '';
    if (vkDev) document.body.dataset.vkDev = '';
    document.body.dataset.gameLayout = '';
    if (compactLayout) document.body.dataset.gameCompact = '';
    await import('./ui/vk-layout.css');
  }
  const profileFrame = (state: Stage7State) => buildProfileFrame(state, compactLayout, yandexRelease);
  const localStorage: SaveStorage = {
    getItem: (key) => window.localStorage.getItem(key),
    setItem: (key, value) => window.localStorage.setItem(key, value),
  };
  const guest = guestStorage(localStorage, platform.storagePrefix);
  let { temporary } = guest;
  let storage = guest.storage;
  const social = platform.environment === 'vk' || platform.environment === 'ok';
  const adsOnly = import.meta.env.MODE === 'vk';
  const accumulatedAds = platform.environment === 'ok'
    ? import.meta.env.VITE_OK_ACCUMULATED_ADS === '1' : import.meta.env.VITE_VK_ACCUMULATED_ADS === '1';
  root.textContent = 'Загрузка / Loading…';
  let vkSaveStatus: VkSaveStatus | undefined;
  let queueVkSave: ((immediate?: boolean) => Promise<void>) | undefined;
  let vkCloudExpected = false;
  let updateVkStatus: ((next: VkSaveStatus) => void) | undefined;
  if (adsOnly && import.meta.env.VITE_VK_CLOUD_SAVE === '1' && platform.vkStorage) {
    const remote = await platform.vkStorage().catch(() => {
      // No confirmed VK identity. Keep this session away from account-scoped browser storage.
      const session = new Map<string, string>();
      storage = { getItem: key => session.get(key) ?? null, setItem: (key, value) => { session.set(key, value); } };
      temporary = true;
      return undefined;
    });
    if (remote) {
      vkCloudExpected = true;
      const { openVkSave } = await import('./platform/vk-cloud-save');
      queueVkSave = (await openVkSave(remote, storage, next => renderVkSave(next)))?.queue;
    } else renderVkSave('offline');
  }
  let timer: number | undefined;
  const system = await Promise.race([
    platform.language(),
    new Promise<string>(resolve => { timer = window.setTimeout(() => {
      console.warn('Platform language timed out; using browser language');
      resolve(navigator.language);
    }, 5000); }),
  ]).finally(() => window.clearTimeout(timer));
  let language = languageSettings(system, storage);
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
  const vkStatus = element('div', 'vk-save-status');
  vkStatus.setAttribute('role', 'status');
  vkStatus.hidden = true;
  if (vkDev) root.after(vkStatus);
  root.before(feedback);
  updateVkStatus = next => {
    const raw = vkSaveMessages[next][language.locale === 'ru' ? 0 : 1];
    const message = okIntegration ? raw.replaceAll('VK', 'OK') : raw;
    vkStatus.hidden = next === 'ready' || next === 'saving' || next === 'saved';
    if (!vkStatus.hidden && vkStatus.textContent !== message) vkStatus.textContent = message;
    const label = root.querySelector<HTMLElement>('[data-vk-save]');
    if (label && label.textContent !== message) label.textContent = message;
  };
  function renderVkSave(next: VkSaveStatus) { vkSaveStatus = next; updateVkStatus?.(next); }
  if (vkSaveStatus) renderVkSave(vkSaveStatus);
  if (queueVkSave) {
    window.addEventListener('pagehide', () => { void queueVkSave?.(true); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void queueVkSave?.(true);
    });
  }

  function saveVkPreferences() {
    if (cloud) scheduleCloud();
    if (!queueVkSave || !guestState) return;
    if (load(storage).kind === 'new' && !save(storage, guestState).ok) {
      renderVkSave('offline');
      return;
    }
    void queueVkSave();
  }

  const api = adsOnly || platform.environment === 'standalone' ? undefined :
    accountApi(platform.environment === 'vk' ? import.meta.env.VITE_VK_PROFILE_API
      : platform.environment === 'ok' ? import.meta.env.VITE_OK_PROFILE_API : import.meta.env.VITE_YANDEX_PROFILE_API,
    platform.environment);
  const sandboxCheckout = !social && import.meta.env.VITE_YANDEX_SANDBOX_CHECKOUT === '1';
  const unsignedMock = !social && import.meta.env.DEV && import.meta.env.VITE_YANDEX_TEST_PAYMENTS === '1';
  const cloudMode: YandexCloudMode = import.meta.env.VITE_YANDEX_CLOUD_CHECKOUT === 'production' ? 'production' : 'tst';
  const sdkCheckout = platform.environment === 'yandex' && !api && ['1', 'production'].includes(import.meta.env.VITE_YANDEX_CLOUD_CHECKOUT ?? '');
  const testPayload = yandexTestPayload;
  const cloudBaselineKey = cloudMode === 'tst' ? 'storage-wars.cloud-tst-baseline' : 'storage-wars.cloud-prod-baseline';
  let guestState: Stage7State | undefined;
  let frame: ProfileFrame | undefined;
  let account: Account | undefined;
  let accountRequest = false;
  let rightsChecked = !api;
  let choseGuest = false;
  const guestKey = platform.storagePrefix + guestPreference;
  try { choseGuest = Boolean(api && sessionStorage.getItem(guestKey) === '1'); } catch { /* Optional preference. */ }
  rightsChecked ||= choseGuest;
  let watching = false;
  let pendingPack: AdPack | undefined;
  let pendingVkProfile: Stage7State | undefined;
  let lastSocialOrder: string | undefined;
  const socialItems = new Map<Product, string>();
  let confirmedVideoFor: ProfileFrame | undefined;
  let nightAdPending = false;
  let cloud: YandexCloudProfile | undefined;
  let cloudBusy = false;
  let cloudConflict = false;
  let cloudTimer: number | undefined;
  let cloudSyncRequest: Promise<void> | undefined;
  let cloudRecoveryQueued = false;
  const audio = createAuctionAudio(compactLayout ? .10 : vkLayout ? .15 : undefined, compactLayout ? .75 : 1);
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
      if (vkSaveStatus) renderVkSave(vkSaveStatus);
      saveVkPreferences();
    };
    label.append(control);
    return label;
  }
  let muted = false;
  let showingPlatform = false;
  let sdkPaused = false;
  let blurred = false;
  let returnFromPlatform: HTMLElement | null = null;
  let tutorialIntroOpen = false;
  function showTutorialAuctionIntro() {
    const panel = element('div', 'tutorial-auction-intro');
    panel.setAttribute('role', 'status');
    const copy = element('div', 'tutorial-auction-intro__copy');
    copy.append(element('strong', '', 'Первые торги'), element('p', '', 'Обучающий аукцион'),
      element('p', '', 'Сделайте первую ставку и познакомьтесь с механикой торгов.'));
    panel.append(copy);
    const focus = root.contains(document.activeElement) ? document.activeElement : null;
    tutorialIntroOpen = true;
    root.after(panel);
    syncPause();
    window.setTimeout(() => {
      panel.remove();
      tutorialIntroOpen = false;
      syncPause();
      if (focus instanceof HTMLElement && root.contains(focus) && !root.inert)
        focus.focus({ preventScroll: true });
    }, 1300);
  }
  const portrait = matchMedia('(orientation: portrait)');
  const rotatePrompt = element('dialog', 'rotate-game');
  rotatePrompt.setAttribute('aria-labelledby', 'rotate-game-title');
  rotatePrompt.addEventListener('cancel', event => event.preventDefault());
  const rotateTitle = element('h2', '', 'Поверните устройство');
  rotateTitle.id = 'rotate-game-title';
  rotateTitle.tabIndex = -1;
  const rotateIcon = element('div', 'rotate-game__icon');
  rotateIcon.setAttribute('aria-hidden', 'true');
  rotatePrompt.append(rotateIcon, rotateTitle, element('p', '', 'Для игры нужен горизонтальный экран.'));
  root.after(rotatePrompt);
  const paused = () => portrait.matches || document.hidden || blurred || showingPlatform || sdkPaused;
  const overlay = 'dialog[open]:not(.rotate-game), .game-menu[open], .tour-curtain, .incoming-call:not([hidden]), .tutorial-auction-intro';
  const canOpenAd = () => !portrait.matches && !document.hidden && !blurred && !sdkPaused;
  const syncPause = () => {
    audio.setPaused(paused());
    const blocked = portrait.matches || showingPlatform || sdkPaused || tutorialIntroOpen;
    for (const panel of [root, feedback, ...document.querySelectorAll<HTMLElement>('dialog:not(.rotate-game), .incoming-call')]) {
      if (panel.inert !== blocked) panel.inert = blocked;
    }
    if (portrait.matches && !rotatePrompt.open) {
      rotatePrompt.showModal();
      rotateTitle.focus();
    } else if (!portrait.matches && rotatePrompt.open) rotatePrompt.close();
    const displayedView = frame?.view;
    const active = !paused() && !document.querySelector(overlay) && displayedView !== undefined &&
      displayedView.calendar.period !== 'night';
    platform.gameplay(active);
    platform.banner(active && displayedView?.screen.phase === 'hub' && !displayedView.paidVisit?.open);
    if (!paused() && returnFromPlatform) {
      const target = returnFromPlatform;
      returnFromPlatform = null;
      if (target.isConnected && !root.contains(document.activeElement) &&
          !document.querySelector('dialog[open] :focus')) target.focus({ preventScroll: true });
    }
  };
  new MutationObserver(syncPause).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'],
  });
  document.addEventListener('visibilitychange', syncPause);
  portrait.addEventListener('change', syncPause);
  window.addEventListener('blur', () => { blurred = true; syncPause(); });
  window.addEventListener('focus', () => { blurred = false; syncPause(); });
  syncPause();
  if (social) void platform.ready(value => { sdkPaused = value; syncPause(); });
  async function platformWindow<T>(run: () => Promise<T>, unavailable: T): Promise<T> {
    if (paused()) return unavailable;
    returnFromPlatform = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    showingPlatform = true;
    syncPause();
    try { return await run(); }
    finally {
      showingPlatform = false;
      syncPause();
    }
  }
  const watchVideo = () => platformWindow(() => platform.rewarded(canOpenAd), 'unavailable');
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

  const dispatch: Stage7Dispatch = submit;
  async function submit(command: Stage7Command): Promise<boolean> {
    if (!frame || nightAdPending || cloudBusy || tutorialIntroOpen) return false;
    if (command.type === 'waitUntilNight' && !compactLayout) return false;
    if (account && api) {
      if (accountRequest) return false;
      const current = account;
      accountRequest = true;
      try {
        const result = await api.command(current.session, command);
        if (account !== current) return false;
        if (result.kind === 'saved') {
          current.mayImport = false;
          return acceptCommand(result.frame, command);
        }
        if (result.kind === 'stale') adoptFrame(result.frame, 'Состояние обновилось с другого устройства.');
        else commandIgnored(command);
      } catch (error) {
        if (account === current) accountFailure(error, () => dispatch(command));
      } finally { accountRequest = false; }
      return false;
    }
    if (!guestState) return false;
    const result = applySavedCommand(storage, guestState, command, compactLayout, yandexRelease);
    if (result.kind === 'ignored') {
      commandIgnored(command);
      return false;
    }
    if (result.kind === 'failed') {
      notify(result.message, { label: 'Повторить действие', run: () => dispatch(command) });
      showroom.error(result.message);
      houseShowroom.error(result.message);
      phone.error(result.message);
      return false;
    }
    const phaseChanged = guestState.base.base.game.phase !== result.state.base.base.game.phase;
    guestState = result.state;
    scheduleCloud();
    void queueVkSave?.(phaseChanged || !['auctionTick', 'inspect', 'navigate'].includes(command.type));
    return acceptCommand(profileFrame(result.state), command);
  }

  function commandIgnored(command: Stage7Command) {
    if (command.type === 'phone' && command.expectedRevision === frame?.view.screen.revision)
      phone.error('Сейчас это действие недоступно. Проверь договорённости и время в календаре.');
  }

  function acceptCommand(next: ProfileFrame, command: Stage7Command): boolean {
    const previous = frame;
    if (!previous || next.view.screen.revision < previous.view.screen.revision) return false;
    const previousView = previous.view;
    const won = next.phase === 'reveal' && (previous.phase === 'inspection' || previous.phase === 'bidding');
    const rivalBid = command.type === 'auctionTick' && next.phase === 'inspection'
      && (next.auctionBids ?? 0) > (previous.auctionBids ?? 0);
    const lost = command.type === 'auctionTick' && next.phase === 'result';
    const view = paint(next, '', Boolean(viewOpenedPhoto(next, previous, command)));
    // Entering the lot is already saved. Resuming an existing inspection never replays this transition.
    if ((previous.phase === 'hub' || previous.phase === 'recovery') &&
      view.screen.phase === 'inspection' && view.screen.sceneId === 'tutorial' && view.screen.lotNumber === 1)
      showTutorialAuctionIntro();
    if (won || lost || rivalBid || command.type === 'bid' || command.type === 'openBox') {
      if (!muted && window.navigator.userActivation?.isActive) navigator.vibrate?.(20);
    }
    if (won || lost) {
      audio.play('gavel');
      announce(won ? 'sold-player' : previous.auctionBids ? 'sold-rival' : 'unsold');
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
    if (view.screen.bank > previousView.screen.bank && (command.type === 'instantSale' || command.type === 'acceptOffer' ||
        command.type === 'sellItem' || command.type === 'sellAll' || command.type === 'sellVehicle' ||
        command.type === 'phone' && (command.choice === 'sell' || command.choice === 'specialSale'))) audio.play('sale');
    if (command.type === 'buyHouse' || command.type === 'buyVehicle' || command.type === 'buyPersonalCar' ||
        command.type === 'buyBaggage') audio.play('purchase');
    if (view.phone.available && !incomingRing(view) &&
        (view.phone.unread > previousView.phone.unread || view.marketUnread > previousView.marketUnread)) audio.play('notification');
    if (command.type === 'buyHouse') {
      houseShowroom.close();
      openNewGarage(root, command.level, () => dispatch({ type: 'navigate', room: 'garage',
        expectedRevision: next.view.screen.revision }), audio.play);
    }
    const nightTransition = command.type === 'sleep' || command.type === 'waitUntilNight';
    if (vkDev && import.meta.env.VITE_VK_DIAGNOSTICS === '1' && nightTransition) console.info('[VK DEV interstitial]', { stage: 'night-transition',
      outcome: !rightsChecked ? 'rights-pending' : next.noNightAds ? 'ads-disabled' : paused() ? 'game-paused' : 'eligible' });
    if (nightTransition && rightsChecked && !next.noNightAds) {
      const returnFocus = root.contains(document.activeElement);
      nightAdPending = true;
      void platformWindow(() => platform.interstitial(canOpenAd), undefined).finally(() => {
        nightAdPending = false;
        if (returnFocus) root.querySelector<HTMLButtonElement>('[data-screen-focus="wake-up"]')?.focus();
      });
    }
    return true;
  }

  function viewOpenedPhoto(next: ProfileFrame, previous: ProfileFrame, command: Stage7Command) {
    return next.view.paidVisit?.open && !previous.view.paidVisit?.open && command.type !== 'openVisitPhoto';
  }
  const showroom = createShowroom(root, dispatch);
  const houseShowroom = createHouseShowroom(root, dispatch, () => phone.homeActivities());
  const phone = createPhone(root, dispatch, watchVideo, () => platform.canReward(), compactLayout);

  const shop = element('dialog','coin-shop');
  shop.setAttribute('aria-label','Магазин монет');
  shop.addEventListener('focusin', event => {
    if (event.target instanceof HTMLElement && event.target.dataset.shopFocus)
      shop.dataset.lastFocus = event.target.dataset.shopFocus;
  });
  root.after(shop);
  let payments: Payments | undefined;
  let catalog: PlatformProduct[] = [];
  let legacyTestWarning = false;
  let paymentBusy = false;
  let checkout: ShopState = 'unavailable';
  let signedProvider: SignedPayments | undefined;
  let mockChecked = false;
  let restoreTimer: number | undefined;
  let restoreAttempts = 0;
  let signedPending = false;
  let lastIdentityCheck = 0;
  let checkingIdentity = false;

  function accountFailure(error: unknown, retry: () => void) {
    if (error instanceof AccountError && error.status === 401) {
      rightsChecked = false;
      notify('Сессия аккаунта истекла. Подключитесь снова.', { label: 'Подключить аккаунт', run: () => { void connect(true); } });
      return;
    }
    notify('Сервер профиля недоступен. Действие можно повторить. Отдельная гостевая игра доступна из меню.',
      { label: 'Повторить действие', run: retry });
  }

  function adoptFrame(next: ProfileFrame, message = '') {
    if (!frame || next.view.screen.revision > frame.view.screen.revision) paint(next, message);
  }

  async function connect(interactive: boolean) {
    if (!api || paymentBusy || accountRequest) return;
    const previousAccount = account;
    const previousGuest = guestState;
    paymentBusy = true;
    if (interactive) {
      checkout = 'loading';
      if (shop.open) openShop();
    }
    try {
      const signature = interactive ? await platformWindow(() => platform.credentials(true), undefined)
        : await platform.credentials(false);
      if (!signature) {
        if (!interactive && !account) rightsChecked = true;
        if (interactive) checkout = 'cancelled';
        return;
      }
      const connected = await api.authenticate(signature);
      if (!interactive && (choseGuest || guestState !== previousGuest)) {
        await api.signOut(connected.session).catch(() => {});
        return;
      }
      account = connected;
      lastIdentityCheck = Date.now();
      choseGuest = false;
      try { sessionStorage.removeItem(guestKey); } catch { /* Only controls automatic sign-in. */ }
      rightsChecked = false;
      restoreAttempts = 0;
      signedPending = false;
      lastSocialOrder = undefined;
      socialItems.clear();
      catalog = [];
      checkout = 'unavailable';
      paint(connected.frame);
      if (previousAccount) void api.signOut(previousAccount.session).catch(() => {});
    } catch (error) {
      checkout = 'error';
      if (interactive) accountFailure(error, () => { void connect(true); });
    } finally {
      paymentBusy = false;
      if (shop.open) openShop();
      if (account && account !== previousAccount) void restorePurchases();
    }
  }

  function useGuest(explicit: boolean) {
    if (paymentBusy || accountRequest || !api) return;
    const previous = account;
    account = undefined;
    choseGuest = explicit;
    rightsChecked = explicit;
    if (explicit) {
      try { sessionStorage.setItem(guestKey, '1'); } catch { /* Current tab still uses guest mode. */ }
    }
    catalog = [];
    lastSocialOrder = undefined;
    socialItems.clear();
    checkout = 'unavailable';
    window.clearTimeout(restoreTimer);
    if (shop.open) shop.close();
    if (previous) void api.signOut(previous.session).catch(() => {});
    resume();
  }
  const continueAsGuest = () => useGuest(true);

  async function checkIdentity() {
    if (!api || !account || paymentBusy || accountRequest || checkingIdentity || document.hidden ||
        Date.now() - lastIdentityCheck < 15_000) return;
    lastIdentityCheck = Date.now();
    checkingIdentity = true;
    const current = account;
    try {
      const signature = await platform.credentials(false);
      if (!signature) {
        if (account === current) useGuest(false);
        return;
      }
      await api.confirmAccount(current.session, signature);
    } catch (error) {
      if (account !== current) return;
      if (error instanceof AccountError && error.code === 'account_changed') {
        useGuest(false);
        if (!account) void connect(false);
      } else if (error instanceof AccountError && error.status === 401) void connect(false);
    } finally { checkingIdentity = false; }
  }

  async function importGuest() {
    if (!api || !account?.mayImport || paymentBusy || accountRequest || !guestState) return;
    const current = account;
    if (guestState.receipts?.length || guestState.paidBalance || guestState.priorPurchaseDays) {
      openShop('Это сохранение содержит историю покупок. Гостевой профиль сохранён отдельно.');
      return;
    }
    if (!window.confirm(translateText(social ? 'Перенести бесплатный гостевой прогресс в новый профиль?'
      : 'Перенести бесплатный гостевой прогресс в новый профиль Яндекс ID?', language.locale))) return;
    try {
      paymentBusy = true;
      const saved = encodeStage7Snapshot(guestState);
      if (!saved) throw Error('Invalid guest profile');
      const imported = await api.importGuest(current.session, saved);
      if (account !== current) return;
      current.mayImport = false;
      paint(imported.frame, 'Гостевой прогресс перенесён.');
    } catch {
      if (shop.open) openShop('Гостевой прогресс не перенесён. Локальное сохранение доступно.');
    } finally { paymentBusy = false; }
  }

  function retryRestore() {
    window.clearTimeout(restoreTimer);
    const delay = Math.min(60_000, 1500 * 3 ** Math.min(restoreAttempts++, 4));
    restoreTimer = window.setTimeout(() => { if (account) void restorePurchases(); }, delay);
  }

  function grant(id:Product, token:string) {
    if (account || !guestState || frame?.phase !== 'hub' || !unsignedMock) return false;
    if (!guestState.receipts?.some(r=>r.purchaseToken === token)) dispatch({type:'grantPurchase',
      receipt:{ productID:id, purchaseToken:token, day:purchaseDay(guestState) }, expectedRevision:guestState.base.base.game.revision});
    return guestState.receipts?.some(r=>r.purchaseToken === token && r.productID === id) ?? false;
  }

  function markCloudCommitted(profile: YandexCloudProfile) {
    try { storage.setItem(cloudBaselineKey, profile.confirmed ?? ''); } catch { /* The cloud remains authoritative. */ }
  }

  function cloudError(error: unknown) {
    if (error instanceof CloudConflict) {
      cloudConflict = true;
      catalog = [];
      return 'Облачный профиль изменился на другом устройстве. Сохраните игру там и обновите эту страницу.';
    }
    return 'Облачное сохранение недоступно. Повторите синхронизацию.';
  }

  function scheduleCloud(delay = 8_000) {
    if (!cloud || cloudConflict || cloudTimer !== undefined) return;
    cloudTimer = window.setTimeout(() => {
      cloudTimer = undefined;
      if (cloudBusy || cloudSyncRequest) { scheduleCloud(); return; }
      const profile = cloud;
      const state = guestState;
      if (!profile || !state || cloudConflict) return;
      cloudSyncRequest = verifyCloudOwner(profile).then(() => profile.commit(state)).then(() => {
        markCloudCommitted(profile);
        if (guestState !== state) scheduleCloud();
      }).catch(error => notify(cloudError(error), { label: 'Повторить синхронизацию', run: () => scheduleCloud(0) }))
        .finally(() => { cloudSyncRequest = undefined; });
    }, delay);
  }

  function publishCloudState(state: Stage7State) {
    guestState = state;
    const local = save(storage, state);
    if (cloud && local.ok) markCloudCommitted(cloud);
    paint(profileFrame(state), local.ok ? '' : local.message);
  }

  async function verifyCloudOwner(profile: YandexCloudProfile) {
    if (!platform.cloudPlayer || (await withCloudDeadline(platform.cloudPlayer(false)))?.getUniqueID() !== profile.owner)
      throw new CloudConflict();
  }

  async function connectCloud(interactive: boolean) {
    if (!sdkCheckout || !platform.cloudPlayer || cloudBusy || paymentBusy || cloud) return;
    cloudBusy = true;
    paymentBusy = true;
    let message = '';
    try {
      const player = await withCloudDeadline(platform.cloudPlayer(interactive), interactive ? 120_000 : 12_000);
      if (!player) return;
      const scoped = namespacedStorage(localStorage, `yandex-cloud-${cloudMode === 'tst' ? 'tst' : 'prod'}:` + encodeURIComponent(player.getUniqueID()) + ':');
      const keys = ['storage-wars-language-v1', 'storage-wars.mute-sounds', tipsPreference];
      for (const key of keys) {
        const previous = storage.getItem(key);
        if (previous && !scoped.getItem(key)) scoped.setItem(key, previous);
      }
      const profile = await openCloudProfile(player, cloudMode, {
        read: () => keys.map(key => scoped.getItem(key) || null),
        restore: values => keys.forEach((key, index) => scoped.setItem(key, values[index] ?? '')),
      });
      await verifyCloudOwner(profile);
      const baseline = scoped.getItem(cloudBaselineKey);
      const cached = load(scoped);
      const local = cached.kind === 'loaded' || cached.kind === 'recovered' ? cached.state : undefined;
      const current = cloudStartupState(profile.confirmed, baseline, local);
      const mayUseGuest = !guestState?.paidBalance && !guestState?.receipts?.length && !guestState?.priorPurchaseDays;
      const state = current ?? (mayUseGuest ? guestState : undefined) ?? newGame();
      const saved = save(scoped, state);
      if (!saved.ok) throw Error(saved.message);
      storage = scoped;
      language = languageSettings(system, storage);
      document.documentElement.lang = language.locale;
      refreshLanguage();
      muted = storage.getItem('storage-wars.mute-sounds') === '1';
      audio.setMuted(muted);
      tipsHidden = storage.getItem(tipsPreference) === '1';
      cloud = profile;
      markCloudCommitted(profile);
      guestState = state;
      paint(profileFrame(state));
      scheduleCloud();
    } catch (error) {
      message = cloudError(error);
    } finally {
      cloudBusy = false;
      paymentBusy = false;
      if (shop.open) openShop(message);
    }
    if (cloud && frame?.phase === 'hub') void restorePurchases();
  }

  async function restoreCloudPurchases() {
    const profile = cloud;
    if (!profile || !platform.cloudPayments || paymentBusy || cloudConflict || frame?.phase !== 'hub') return;
    paymentBusy = true;
    cloudBusy = true;
    checkout = 'loading';
    if (shop.open) openShop();
    let message = '';
    try {
      await cloudSyncRequest;
      if (cloudConflict) throw new CloudConflict();
      await verifyCloudOwner(profile);
      const provider = await withCloudDeadline(platform.cloudPayments());
      if (!provider) throw Error('Cloud payments unavailable');
      payments = provider;
      const entries = await withCloudDeadline(provider.getCatalog());
      catalog = availableOffers(entries, cloudMode === 'tst' ? true : 'sdk');
      let legacyTestPending = false;
      for (const purchase of await withCloudDeadline(provider.getPurchases())) {
        if (yandexPurchaseAllowed(cloudMode, purchase) && guestState)
          await settleCloudPurchase(profile, guestState, purchase, provider, publishCloudState, () => verifyCloudOwner(profile));
        else if (cloudMode === 'production' && purchase.developerPayload === testPayload) legacyTestPending = true;
      }
      legacyTestWarning = legacyTestPending;
      if (legacyTestPending) message = 'Есть необработанная покупка предыдущего теста. Проверьте её в тестовом черновике.';
      checkout = catalog.length ? 'available' : 'unavailable';
    } catch (error) {
      checkout = 'error';
      catalog = [];
      message = cloudError(error);
    } finally {
      cloudBusy = false;
      paymentBusy = false;
      if (shop.open) openShop(message);
    }
  }

  async function buyCloud(id: SaleProduct) {
    const profile = cloud;
    const provider = payments;
    const before = guestState;
    if (!profile || !provider || !before || cloudConflict) return;
    paymentBusy = true;
    cloudBusy = true;
    checkout = 'purchasing';
    if (shop.open) openShop();
    let message = '';
    let opened = false;
    let received = false;
    try {
      await cloudSyncRequest;
      if (cloudConflict) throw new CloudConflict();
      await verifyCloudOwner(profile);
      await profile.commit(before, true);
      markCloudCommitted(profile);
      opened = true;
      const purchase = await platformWindow(() => withCloudDeadline(provider.purchase(cloudMode === 'tst' ? { id, developerPayload: testPayload } : { id }),
        120_000), undefined);
      if (!purchase) { checkout = 'cancelled'; return; }
      received = true;
      if (purchase.productID !== id || !yandexPurchaseAllowed(cloudMode, purchase)) throw Error('Unexpected purchase context');
      await verifyCloudOwner(profile);
      await settleCloudPurchase(profile, before, purchase, provider, publishCloudState, () => verifyCloudOwner(profile));
      checkout = 'granted';
    } catch (error) {
      checkout = opened ? 'pending' : 'error';
      catalog = [];
      message = !received && opened ? '' : cloudError(error);
    } finally {
      paymentBusy = false;
      cloudBusy = false;
      if (shop.open) openShop(message);
    }
  }

  async function restorePurchases() {
    if (cloud) return restoreCloudPurchases();
    if (paymentBusy) return;
    if (!account && !unsignedMock) return;
    paymentBusy = true;
    window.clearTimeout(restoreTimer);
    checkout = 'loading';
    if (shop.open) openShop();
    try {
      if (account && api) {
        const current = account;
        if (social) {
          const refreshed = lastSocialOrder ? await api.order(current.session, lastSocialOrder) : await api.profile(current.session);
          current.mayImport = refreshed.mayImport;
          rightsChecked = true;
          adoptFrame(refreshed.frame);
          socialItems.clear();
          catalog = platform.canOrder?.() && current.canCheckout ? (await api.catalog(current.session)).map(offer => {
            socialItems.set(offer.id, offer.item);
            return { id: offer.id, title: '', description: '', price: String(offer.amount),
              priceValue: String(offer.amount), priceCurrencyCode: offer.currency, imageURI: '',
              getPriceCurrencyImage: () => '' };
          }) : [];
          checkout = catalog.length ? 'available' : 'unavailable';
          signedPending = Boolean(refreshed.pendingSocialOrders);
          if ('status' in refreshed) {
            checkout = refreshed.status === 'granted' ? 'granted' : 'pending';
            if (refreshed.status === 'granted') lastSocialOrder = undefined;
            else if (restoreAttempts < 5) retryRestore();
          } else {
            restoreAttempts = 0;
            if (signedPending) checkout = 'pending';
          }
          return;
        }
        const provider = await platform.signedPayments();
        if (!provider) throw Error('Signed payments unavailable');
        signedProvider = provider;
        const refreshed = await api.profile(current.session);
        current.mayImport = refreshed.mayImport;
        adoptFrame(refreshed.frame);
        const result = await api.settle(current.session, (await provider.getPurchases()).signature);
        const consumed = await acceptSettlement(result, current, provider, api);
        restoreAttempts = consumed ? 0 : restoreAttempts;
        if (sandboxCheckout && current.canCheckout) {
          catalog = availableOffers(await provider.getCatalog(), true);
        }
        checkout = signedPending || result.unresolved || !consumed ? 'pending' : catalog.length ? 'available' : 'unavailable';
      } else {
        payments = await platform.testPayments();
        if (!payments) { checkout = 'unavailable'; return; }
        catalog = availableOffers(await payments.getCatalog(), true);
        for (const purchase of await payments.getPurchases()) await settlePurchase(payments, purchase, grant);
        checkout = catalog.length ? 'available' : 'unavailable';
      }
    } catch (error) {
      checkout = 'error';
      catalog = [];
      if (account && error instanceof AccountError && error.status === 401)
        accountFailure(error, () => { void restorePurchases(); });
      else if (account) retryRestore();
      else mockChecked = false;
    } finally {
      paymentBusy = false;
      if (shop.open) openShop();
    }
  }

  function showShop() {
    openShop();
    if (social && account) void restorePurchases();
    else if (sdkCheckout && !cloud) void connectCloud(false);
    else if (cloud) void restorePurchases();
  }

  async function watchPack(id: AdPack) {
    if (vkDev && navigator.locks) {
      await navigator.locks.request('reward:' + platform.storagePrefix, { ifAvailable: true }, async lock => {
        if (lock) await watchPackOnce(id);
      });
    } else await watchPackOnce(id);
  }

  async function watchPackOnce(id: AdPack) {
    const before = guestState;
    if (vkDev && pendingVkProfile && pendingVkProfile !== before) {
      pendingPack = undefined;
      pendingVkProfile = undefined;
    }
    if (!before || !frame || temporary || watching || paused() || (pendingPack && pendingPack !== id) ||
        (!accumulatedAds && id !== 'small')) return;
    if (vkDev && !pendingPack) {
      const current = load(storage);
      if ((current.kind === 'loaded' || current.kind === 'recovered') &&
          (id === 'small' ? vkSmallAdUsed(current.state) : vkAdCooldownDays(current.state, id) > 0)) {
        openShop();
        return;
      }
    }
    const grant = applyAdPack(before, id, frame.view.screen.revision, vkDev);
    if (!grant) return;
    watching = true;
    openShop();
    let message: string;
    try {
      const result = pendingPack ? 'rewarded' : await watchVideo();
      if (result === 'unavailable') message = 'Видео сейчас недоступно.';
      else if (result === 'closed') message = 'Просмотр завершён без награды.';
      else if (guestState !== before) message = 'Начисление не подтверждено. Проверьте сообщение игры.';
      else {
        const saved = save(storage, grant.state);
        if (!saved.ok) {
          pendingPack = id;
          if (vkDev) pendingVkProfile = before;
          message = 'Просмотр подтверждён. Повторите сохранение без нового ролика.';
        } else {
          pendingPack = undefined;
          pendingVkProfile = undefined;
          guestState = grant.state;
          void queueVkSave?.(true);
          paint(profileFrame(grant.state));
          message = grant.amount ? `Начислено за набор: ${rubles(grant.amount)}.`
            : `Просмотр сохранён: ${grant.state.adPacks[id]}/${adPacks[id].views}.`;
        }
      }
    } finally { watching = false; }
    if (shop.open) openShop(message);
  }

  function openShop(message = '') {
    if (!frame) return;
    const before = frame;
    const { screen } = before.view;
    if (adsOnly && guestState) {
      const eligible = !temporary && canWatchAdPack(guestState);
      renderAdShop(shop, { bank: screen.bank, progress: guestState.adPacks ?? emptyAdPacks,
        vkSmallUsed: vkDev && vkSmallAdUsed(guestState),
        ...(vkDev ? { cooldown: { medium: vkAdCooldownDays(guestState, 'medium'), large: vkAdCooldownDays(guestState, 'large') } } : {}),
        available: eligible && platform.canReward(), accumulatedAds,
        busy: watching, pending: eligible ? pendingPack : undefined, message,
        ...(before.view.grantAvailableInShop ? { aid: async () => {
          await submit({ type: 'recoverCapital', expectedRevision: screen.revision });
          if (shop.open) openShop();
        } } : {}),
        watch: id => { void watchPack(id); } });
      return;
    }
    const week = weekOf(before.view.calendar.day);
    const remaining = before.videoRemaining;
    const retryCredit = confirmedVideoFor === before;
    const bonus = actionButton(retryCredit ? 'Повторить начисление' : platform.canReward()
      ? 'Посмотреть видео · +1 000 ₽' : 'Видео сейчас недоступно.',
      'garage__button garage__button--primary', async () => {
      if (watching || paymentBusy || frame !== before) return;
      watching = true;
      bonus.disabled = true;
      const result = retryCredit ? 'rewarded' : await watchVideo();
      let credited = false;
      if (result === 'rewarded' && frame === before) {
        confirmedVideoFor = before;
        credited = await submit({type:'creditVideo', week, expectedRevision: screen.revision});
        if (credited || frame !== before) confirmedVideoFor = undefined;
      }
      watching = false;
      if (shop.open) openShop(result === 'unavailable' ? 'Видео сейчас недоступно.' : result === 'closed' ? 'Просмотр завершён без награды.'
        : !credited ? 'Начисление не подтверждено. Проверьте сообщение игры.' : 'Начислено 1 000 игровых рублей.');
    });
    bonus.disabled = !remaining || watching || paymentBusy || (!platform.canReward() && !retryCredit);
    const active = (id: SaleProduct) => id === 'review_protection_7d' && before.reviewDays > 0;
    if (!message && legacyTestWarning) message = 'Есть необработанная покупка предыдущего теста. Проверьте её в тестовом черновике.';
    renderShop(shop,{
      bank:screen.bank, paidBalance:before.paidBalance, allowPaidBids:yandexRelease, remaining, message, bonus, catalog, checkout,
      active, daysLeft:before.reviewDays, coinPacksOnly: social,
      ...(before.view.grantAvailableInShop ? {aid:async ()=>{
        await submit({type:'recoverCapital',expectedRevision:screen.revision});
        if (shop.open) openShop();
      }} : {}),
      ...(account || unsignedMock || cloud ? { restore: restorePurchases } : {}),
      ...(checkout === 'error' && (account || unsignedMock || cloud) ? { retryCatalog: restorePurchases } : {}),
      ...(account?.mayImport && guestState ? { importGuest } : {}),
      ...(account ? { continueAsGuest } : {}),
      ...(api && !account ? { signIn: () => { void connect(true); } } :
        sdkCheckout && !cloud ? { signIn: () => { void connectCloud(true); } } : {}),
      buy:async id=>{
        if (paymentBusy || watching || frame !== before || active(id) || !catalog.some(offer => offer.id === id)) return;
        const item = socialItems.get(id);
        if (item && account?.canCheckout && platform.orderBox) {
          const open = platform.orderBox;
          paymentBusy = true;
          checkout = 'purchasing';
          if (shop.open) openShop();
          try {
            const result = await platformWindow<OrderResult>(() => open(item), { status: 'unavailable' });
            checkout = result.status === 'closed' ? 'cancelled' : result.status === 'submitted' ? 'pending' : 'unavailable';
            if (result.status === 'submitted') { lastSocialOrder = result.order; restoreAttempts = 0; }
          } finally {
            paymentBusy = false;
            if (shop.open) openShop();
          }
          if (lastSocialOrder) await restorePurchases();
          return;
        }
        if (account && api && signedProvider && sandboxCheckout && account.canCheckout) {
          await buySigned(id, before, api, account, signedProvider);
          return;
        }
        if (cloud) { await buyCloud(id); return; }
        if (!payments || account || !unsignedMock) return;
        paymentBusy = true;
        let saved = false;
        let accepted = false;
        try {
          const provider = payments;
          checkout = 'purchasing';
          if (shop.open) openShop();
          const purchase = await platformWindow(() => provider.purchase({id}), undefined);
          if (!purchase) { checkout = 'unavailable'; return; }
          accepted = true;
          if (purchase.productID !== id) throw Error('Unexpected product');
          await settlePurchase(provider,purchase,(product,token)=> {
            saved = grant(product,token);
            return saved;
          });
          checkout = 'granted';
        } catch {
          checkout = accepted ? 'pending' : 'cancelled';
        } finally {
          paymentBusy = false;
          if (shop.open) openShop(saved && checkout === 'pending'
            ? 'Начисление сохранено. Завершите обработку через восстановление покупок.' : '');
        }
      },
    });
  }

  async function buySigned(id: SaleProduct, before: ProfileFrame, service: NonNullable<typeof api>, current: Account,
    provider: SignedPayments) {
    paymentBusy = true;
    checkout = 'purchasing';
    if (shop.open) openShop();
    try {
      const signature = await platform.credentials(false);
      if (!signature) throw new AccountError(401, 'session_required');
      if (!availableOffers(await provider.getCatalog(), true).some(offer => offer.id === id))
        throw new AccountError(409, 'test_catalog_required');
      const { intent } = await service.intent(current.session, id, signature, before.view.screen.revision);
      let purchase;
      try { purchase = await platformWindow(() => provider.purchase({ id, developerPayload: intent }), undefined); }
      catch {
        checkout = 'cancelled';
        try {
          const result = await service.settle(current.session, (await provider.getPurchases()).signature);
          const consumed = await acceptSettlement(result, current, provider, service);
          if (!result.pending && !result.unresolved) await service.releaseIntent(current.session, intent);
          if (!consumed || result.pending || result.unresolved) checkout = 'pending';
          else if (result.consume.length)
            checkout = 'granted';
        } catch { checkout = 'pending'; retryRestore(); }
        return;
      }
      if (!purchase) {
        await service.releaseIntent(current.session, intent);
        checkout = 'cancelled';
        return;
      }
      const result = await service.settle(current.session, purchase.signature, intent);
      const consumed = await acceptSettlement(result, current, provider, service);
      checkout = signedPending || result.unresolved || !consumed ? 'pending' : 'granted';
    } catch (error) {
      checkout = 'pending';
      if (error instanceof AccountError && ['session_required', 'account_changed'].includes(error.code)) {
        accountFailure(new AccountError(401, error.code), () => { void connect(true); });
      } else retryRestore();
    } finally {
      paymentBusy = false;
      if (shop.open) openShop();
    }
  }

  async function acceptSettlement(result: Awaited<ReturnType<NonNullable<typeof api>['settle']>>,
    current: Account, provider: SignedPayments, service: NonNullable<typeof api>) {
    adoptFrame(result.frame);
    signedPending = result.pending > 0;
    rightsChecked = !signedPending && !result.unresolved;
    if (result.consume.length) current.mayImport = false;
    const consumed = await finishConsumption(provider, result.consume, token => service.acknowledge(current.session, token));
    if (!consumed) retryRestore();
    return consumed;
  }
  let auctionTimer: number | undefined;
  function paint(next: ProfileFrame, message = '', animateVisit = false) {
    const previous = frame;
    confirmedVideoFor = undefined;
    frame = next;
    notify(message);
    const view = next.view;
    if (previous?.view.screen.phase !== view.screen.phase) root.scrollTop = 0;
    const auctionRef = view.auction && view.screen.phase === 'inspection'
      ? { lotNumber: view.screen.lotNumber, offerIndex: view.auction.offerIndex } : undefined;
    const send: Stage7Dispatch = command => dispatch(auctionRef ? { ...command, auctionRef } : command);
    window.clearTimeout(auctionTimer);
    if (view.auction && next.auctionBids !== null) {
      const tick = () => {
        if (frame !== next) return;
        if (paused() || accountRequest || document.querySelector(overlay)) {
          auctionTimer = window.setTimeout(tick, 500);
        } else send({ type: 'auctionTick', expectedRevision: view.screen.revision });
      };
      auctionTimer = window.setTimeout(tick, 1000);
    }
    mountStage7(root, view, send, animateVisit, async () => {
      if (view.screen.phase === 'job') await submit({ type:'navigate', room:'home', expectedRevision:view.screen.revision });
      if (frame?.phase === 'hub') showShop();
    }, audio.play, yandexRelease);
    showroom.update(view);
    houseShowroom.update(view);
    phone.update(view);
    syncPause();
    audio.setPhone(Boolean(incomingRing(view)), view.phone.available && (Boolean(view.phone.session) || view.phone.houseVisit === 'talk'));
    if (!paymentBusy && next.phase === 'hub' && !next.opening && view.screen.phase !== 'relationship' && !view.paidVisit?.open) {
      if (account && signedPending) queueMicrotask(() => { void restorePurchases(); });
      else if (cloud && !cloudRecoveryQueued) {
        cloudRecoveryQueued = true;
        queueMicrotask(() => { void restorePurchases(); });
      }
      else if (!account && unsignedMock && !mockChecked) {
        mockChecked = true;
        queueMicrotask(() => { void restorePurchases(); });
      }
    }
    const menu = element('details', 'game-menu');
    const menuActions = element('div', 'game-menu__actions');
    const languagePicker = languageControl();
    menuActions.append(languagePicker);
    if (vkSaveStatus) {
      const raw = vkSaveMessages[vkSaveStatus][language.locale === 'ru' ? 0 : 1];
      const sync = element('p', '', okIntegration ? raw.replaceAll('VK', 'OK') : raw);
      sync.dataset.vkSave = '';
      menuActions.append(sync);
    }
    menu.append(element('summary', '', '🌐 Меню'), menuActions);
    const header = root.querySelector('.garage__header');
    header?.querySelector('.game-menu')?.remove();
    header?.append(menu);
    if (yandexRelease && view.screen.phase === 'home' && next.phase === 'hub' && !view.paidVisit?.open) {
      const bank = header?.querySelector('.garage__bank');
      if (bank) {
        const shopButton = actionButton('', 'garage__bank yard-bank-shop', showShop);
        const label = translateText('Открыть магазин монет', language.locale);
        shopButton.title = label;
        shopButton.setAttribute('aria-label', label);
        const icon = element('span', 'yard-bank-shop__icon', '+');
        icon.setAttribute('aria-hidden', 'true');
        shopButton.append(...bank.childNodes, icon);
        bank.replaceWith(shopButton);
      }
    }
    if (account) menuActions.append(actionButton('Перейти к отдельной гостевой игре', 'garage__button', continueAsGuest));
    if (next.opening) return view;
    const tipsToggle = actionButton('', 'garage__button', () => setTips(!tipsHidden, true));
    function setTips(hidden: boolean, focusMenu = false): void {
      tipsHidden = hidden;
      try { storage.setItem(tipsPreference, hidden ? '1' : '0'); } catch { /* Session preference still applies. */ }
      saveVkPreferences();
      root.querySelector('.first-step')?.remove();
      renderTips();
      if (focusMenu) {
        menu.open = false;
        menu.querySelector('summary')?.focus({ preventScroll: true });
      }
    }
    function renderTips(): void {
      tipsToggle.textContent = tipsHidden ? 'Показать обучение' : 'Скрыть обучение';
      if (!tipsHidden) mountFirstSteps(root, view, next.tip, () => setTips(true, true));
    }
    menuActions.prepend(actionButton('Начать заново', 'garage__button', () => {
      if (window.confirm(translateText('Начать новую игру? Текущая партия будет удалена.', language.locale))) startNew();
    }), tipsToggle);
    const sound = actionButton(muted ? 'Включить звук' : 'Выключить звук', 'garage__button', () => {
      muted = !muted;
      audio.setMuted(muted);
      sound.textContent = muted ? 'Включить звук' : 'Выключить звук';
      try { storage.setItem('storage-wars.mute-sounds', muted ? '1' : '0'); } catch { /* Use session preference. */ }
      saveVkPreferences();
    });
    if (!yandexRelease && next.phase === 'hub' && !view.paidVisit?.open)
      menuActions.prepend(actionButton('Магазин монет', 'garage__button', () => { menu.open = false; showShop(); }));
    languagePicker.before(sound);
    renderTips();
    return view;
  }

  async function startNew(): Promise<void> {
    if (cloudBusy) return;
    if (account && api && frame) {
      if (accountRequest) return;
      const current = account;
      accountRequest = true;
      try {
        const result = await api.command(current.session, { type: 'restart', expectedRevision: frame.view.screen.revision });
        if (current !== account) return;
        current.mayImport = false;
        adoptFrame(result.frame, result.kind === 'stale' ? 'Состояние обновилось с другого устройства.' : '');
      } catch (error) { accountFailure(error, () => { void startNew(); }); }
      finally { accountRequest = false; }
      return;
    }
    const restart = restartProfile(guestState);
    const cooldown = vkDev && guestState ? {
      ...(vkAdCooldownDays(guestState, 'medium') ? { medium: 1 } : {}),
      ...(vkAdCooldownDays(guestState, 'large') ? { large: 1 } : {}),
    } : {};
    const fresh = { ...restart, ...(vkDev && guestState && vkSmallAdUsed(guestState) ? { vkSmallAdWeek: 0 } : {}),
      ...(Object.keys(cooldown).length ? { vkAdCooldown: cooldown } : {}) };
    const result = resetSave(storage, fresh);
    if (result.ok) {
      mockChecked = false;
      pendingPack = undefined;
      pendingVkProfile = undefined;
      guestState = fresh;
      scheduleCloud();
      void queueVkSave?.(true);
      paint(profileFrame(fresh));
    } else {
      notify(result.message, { label: 'Начать новую игру', run: startNew });
    }
  }

  function resume(): void {
    const result = load(storage);
    guestState = undefined;
    switch (result.kind) {
      case 'loaded':
        guestState = result.state;
        paint(profileFrame(result.state));
        break;
      case 'recovered':
        guestState = result.state;
        paint(profileFrame(result.state), result.message);
        break;
      case 'new':
        if (vkCloudExpected && !queueVkSave) {
          root.replaceChildren();
          notify(okIntegration ? 'Не удалось загрузить сохранение ОК. Проверьте соединение и попробуйте ещё раз.' : 'Не удалось загрузить сохранение VK. Проверьте соединение и попробуйте ещё раз.',
            { label: 'Повторить загрузку', run: () => window.location.reload() });
          break;
        }
        guestState = newGame();
        paint(profileFrame(guestState), temporary ? 'Браузер ограничил сохранение. В этой вкладке можно играть до её закрытия.' : '');
        break;
      case 'damaged':
        frame = undefined;
        root.replaceChildren();
        notify(result.message, { label: 'Начать новую игру', run: startNew });
        break;
      case 'unavailable':
        frame = undefined;
        root.replaceChildren();
        notify(result.message, { label: 'Повторить загрузку', run: resume });
        break;
    }
  }

  resume();
  refreshLanguage();
  if (sdkCheckout) void connectCloud(false);
  if (api) {
    if (!choseGuest) void connect(false);
    window.addEventListener('focus', () => { void checkIdentity(); });
    document.addEventListener('visibilitychange', () => { void checkIdentity(); });
  }
  // The opening scene can still be downloading when its controls are mounted.
  const openingImage = root.querySelector('img');
  const painted = () => requestAnimationFrame(() => {
    if (!social) void platform.ready(value => { sdkPaused = value; syncPause(); });
  });
  if (openingImage) void openingImage.decode().catch(() => {}).then(painted);
  else painted();
}

const root = document.getElementById('app');
if (root) void start(root);
