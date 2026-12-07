import { products, type SaleProduct } from '../game/purchases';
import type { PlatformProduct } from '../platform/purchases';
import { adPacks, type AdPack, type AdPackProgress } from '../game/ad-packs';
import { actionButton, element, rubles } from './dom';
import purse from './assets/shop-purse.jpg';
import tin from './assets/shop-tin.jpg';
import safe from './assets/shop-safe.jpg';
import './coin-shop.css';

const packs = [
  { id:'coins_25000', name:'Стартовый капитал', amount:25000, image:purse },
  { id:'coins_70000', name:'Оборотный капитал', amount:70000, image:tin },
  { id:'coins_150000', name:'Большой капитал', amount:150000, image:safe },
] as const;

export type ShopState = 'loading' | 'available' | 'purchasing' | 'cancelled' | 'pending' | 'granted' | 'error' | 'unavailable';

function shopHeader(dialog: HTMLDialogElement, bank: number) {
  const header = element('header', 'coin-shop__header');
  const close = actionButton('×', 'coin-shop__close', () => dialog.close());
  close.setAttribute('aria-label', 'Закрыть магазин');
  close.dataset.shopFocus = 'close';
  header.append(element('h2', '', 'Магазин монет'), element('strong', 'coin-shop__bank', 'Банк · ' + rubles(bank)), close);
  return { header, close };
}

function focusShop(dialog: HTMLDialogElement, close: HTMLButtonElement, lastFocus: string | undefined) {
  if (!dialog.open) {
    dialog.showModal();
    close.focus({ preventScroll: true });
    return;
  }
  const target = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-shop-focus]'))
    .find(button => button.dataset.shopFocus === lastFocus);
  (target && !target.disabled ? target : close).focus({ preventScroll: true });
  if (lastFocus) dialog.dataset.lastFocus = lastFocus;
}

export function renderAdShop(dialog: HTMLDialogElement, options: {
  bank: number; progress: AdPackProgress; available: boolean; accumulatedAds: boolean; busy: boolean;
  pending: AdPack | undefined; message: string; watch: (id: AdPack) => void; aid?: () => void; vkSmallUsed?: boolean;
  cooldown?: { medium: number; large: number };
}) {
  const lastFocus = dialog.dataset.lastFocus;
  const { header, close } = shopHeader(dialog, options.bank);
  const grid = element('section', 'coin-shop__packs');
  grid.setAttribute('aria-label', 'Пакеты за рекламу');
  const cards = [
    ['small', 'Малый набор', 'За 1 завершённый просмотр', purse],
    ['medium', 'Средний набор', 'За 3 завершённых просмотра', tin],
    ['large', 'Большой набор', 'За 5 завершённых просмотров', safe],
  ] as const;
  for (const [id, name, requirement, image] of cards) {
    const pack = adPacks[id];
    const exhausted = id === 'small' && options.vkSmallUsed === true;
    const remaining = id === 'small' ? 0 : options.cooldown?.[id] ?? 0;
    const watched = exhausted ? pack.views : options.progress[id];
    const card = element('article', 'coin-pack');
    const img = element('img', 'coin-pack__image');
    img.src = image;
    img.alt = '';
    const label = element('div', 'coin-pack__label coin-pack__label--ad');
    label.append(element('h3', '', name), element('strong', 'coin-pack__amount', rubles(pack.amount)),
      element('p', '', requirement));
    const progress = element('progress', 'coin-pack__progress');
    progress.max = pack.views;
    progress.value = watched;
    progress.setAttribute('aria-label', `${name} · Просмотрено`);
    label.append(progress, element('span', 'coin-pack__count', `${watched}/${pack.views}`));
    const enabled = id === 'small' || options.accumulatedAds;
    const button = actionButton(exhausted ? 'Доступно в игровой понедельник' : remaining ? `Доступно через игровых дней: ${remaining}` : !enabled ? 'Пока недоступно'
      : options.pending === id ? 'Сохранить просмотр' : 'Посмотреть один ролик',
      'coin-shop__price', () => options.watch(id));
    button.dataset.shopFocus = 'ad-' + id;
    button.disabled = exhausted || remaining > 0 || !enabled || options.busy || (options.pending !== undefined ? options.pending !== id : !options.available);
    card.append(img, label, button);
    grid.append(card);
  }
  const status = element('p', 'coin-shop__status', options.message || (!options.available ? 'Видео сейчас недоступно.' : ''));
  status.setAttribute('role', 'status');
  dialog.replaceChildren(header, grid,
    element('p', 'coin-shop__terms', 'Каждый завершённый ролик добавляет один просмотр выбранному набору. Выплата после заполнения шкалы.'),
    status);
  if (options.aid) {
    dialog.append(actionButton('Получить стартовый капитал', 'garage__button', options.aid));
  }
  focusShop(dialog, close, lastFocus);
}

const checkoutStatus: Partial<Record<ShopState, string>> = {
  loading: 'Загружаем предложения…',
  purchasing: 'Открываем окно покупки…',
  cancelled: 'Окно покупки закрыто. При необходимости проверьте покупки.',
  pending: 'Покупка ожидает подтверждения. Проверьте покупки повторно.',
  granted: 'Покупка сохранена.',
  error: 'Не удалось проверить покупки. Попробуйте ещё раз.',
};

export function renderShop(dialog: HTMLDialogElement, options: {
  bank:number; paidBalance:number; allowPaidBids?:boolean; remaining:number; message:string; catalog:readonly PlatformProduct[];
  checkout: ShopState; coinPacksOnly?: boolean;
  active:(id:SaleProduct)=>boolean; daysLeft:number; buy:(id:SaleProduct)=>Promise<void>;
  bonus:HTMLButtonElement; aid?:()=>void; restore?:()=>void;
  signIn?:()=>void; continueAsGuest?:()=>void; retryCatalog?:()=>void; importGuest?:()=>void;
}) {
  const lastFocus = dialog.dataset.lastFocus;
  const { header, close } = shopHeader(dialog, options.bank);
  const grid = element('section','coin-shop__packs');
  grid.setAttribute('aria-label','Пакеты игровых рублей');
  function purchase(id:SaleProduct) {
    const offer = options.catalog.find(p=>p.id===id);
    const active = options.active(id);
    const disabled = active || !offer || options.checkout === 'purchasing' || options.checkout === 'loading';
    const button = actionButton(active ? 'Действует' : offer ? (options.coinPacksOnly
      ? `${offer.priceValue} ${offer.priceCurrencyCode}` : offer.price) : 'Пока недоступно','coin-shop__price',async()=>{
      button.disabled = true;
      try { await options.buy(id); }
      finally { if (button.isConnected) button.disabled = disabled; }
    });
    button.disabled = disabled;
    button.dataset.shopFocus = id;
    if (offer?.description) button.title = offer.description;
    if (offer && !active && !options.coinPacksOnly) {
      try {
        const currencyIcon = new URL(offer.getPriceCurrencyImage('small'), window.location.href);
        if (currencyIcon.protocol === 'https:') {
          const icon = element('img', 'coin-shop__currency');
          icon.alt = '';
          icon.src = currencyIcon.href;
          icon.addEventListener('error', () => icon.remove(), { once: true });
          button.append(icon);
        }
      } catch {
        // The SDK-provided currency code still accompanies the price.
      }
    }
    return button;
  }
  for (const pack of packs) {
    const card = element('article','coin-pack');
    const img = element('img','coin-pack__image');
    img.src = pack.image;
    img.alt = '';
    const label = element('div','coin-pack__label');
    label.append(element('h3','',pack.name),element('strong','coin-pack__amount',rubles(pack.amount)));
    card.append(img,label,purchase(pack.id));
    grid.append(card);
  }
  const details = element('p','coin-shop__terms', options.allowPaidBids
    ? 'Купленные игровые рубли можно тратить на ставки и другие покупки в игре.'
    : 'Пакеты дают игровые рубли для покупок с известной ценой. На аукционе можно ставить заработанные деньги.');
  if (options.paidBalance) details.append(' Остаток купленных рублей · ' + rubles(options.paidBalance));
  const free = element('section','coin-shop__free');
  const copy = element('div','');
  options.bonus.dataset.shopFocus = 'bonus';
  copy.append(element('h3','','Бесплатные монеты'),element('p','',options.remaining ?
    `Видео на этой игровой неделе · ${options.remaining} из 3` : 'Новые просмотры откроются в понедельник.'));
  free.append(copy,options.bonus);
  if (options.aid) free.append(actionButton('Получить стартовый капитал','garage__button',options.aid));
  const extras = element('section','coin-shop__extras');
  for (const id of options.coinPacksOnly ? [] : ['review_protection_7d'] as const) {
    if (!options.catalog.length && !options.active(id)) continue;
    const row = element('article','');
    row.append(element('strong','',products[id]),purchase(id));
    row.append(element('p', '', 'Защищает от новых отрицательных отзывов. Уже опубликованные отзывы сохраняются.'));
    if (id==='review_protection_7d' && options.daysLeft>0) row.append(element('small','',`Осталось дней · ${options.daysLeft}`));
    extras.append(row);
  }
  const status = element('p','coin-shop__status', options.message ||
    (options.coinPacksOnly && options.checkout === 'unavailable' ? 'Покупка пакетов здесь пока недоступна.' : checkoutStatus[options.checkout]));
  status.setAttribute('role','status');
  const hasCatalog = options.catalog.length > 0;
  dialog.replaceChildren(header, ...(hasCatalog ? [grid] : []), ...(hasCatalog || options.paidBalance ? [details] : []),
    free, ...(extras.childElementCount ? [extras] : []), status);
  function addAction(label: string, key: string, run: (() => void) | undefined) {
    if (!run) return;
    const button = actionButton(label, 'garage__button', run);
    button.dataset.shopFocus = key;
    dialog.append(button);
  }
  addAction(options.coinPacksOnly ? 'Подключить профиль' : 'Войти с Яндекс ID', 'sign-in', options.signIn);
  addAction('Восстановить покупки', 'restore', options.restore);
  addAction('Повторить загрузку предложений', 'catalog', options.retryCatalog);
  addAction('Перенести гостевой прогресс', 'import', options.importGuest);
  addAction('Перейти к отдельной гостевой игре', 'guest', options.continueAsGuest);
  focusShop(dialog, close, lastFocus);
}
