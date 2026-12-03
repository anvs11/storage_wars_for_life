import { products, type Product } from '../game/purchases';
import type { PlatformProduct } from '../platform/purchases';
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

const checkoutStatus: Partial<Record<ShopState, string>> = {
  loading: 'Загружаем предложения…',
  purchasing: 'Открываем окно покупки…',
  cancelled: 'Окно покупки закрыто. При необходимости проверьте покупки.',
  pending: 'Покупка ожидает подтверждения. Проверьте покупки повторно.',
  granted: 'Покупка сохранена.',
  error: 'Не удалось проверить покупки. Попробуйте ещё раз.',
};

export function renderShop(dialog: HTMLDialogElement, options: {
  bank:number; paidBalance:number; remaining:number; message:string; catalog:readonly PlatformProduct[];
  checkout: ShopState; coinPacksOnly?: boolean;
  active:(id:Product)=>boolean; daysLeft:number; buy:(id:Product)=>Promise<void>;
  bonus:HTMLButtonElement; aid?:()=>void; restore?:()=>void;
  signIn?:()=>void; continueAsGuest?:()=>void; retryCatalog?:()=>void; importGuest?:()=>void;
}) {
  const lastFocus = dialog.dataset.lastFocus;
  const header = element('header','coin-shop__header');
  const close = actionButton('×','coin-shop__close',()=>dialog.close());
  close.setAttribute('aria-label','Закрыть магазин');
  close.dataset.shopFocus = 'close';
  header.append(element('h2','','Магазин монет'),element('strong','coin-shop__bank','Банк · ' + rubles(options.bank)),close);
  const grid = element('section','coin-shop__packs');
  grid.setAttribute('aria-label','Пакеты игровых рублей');
  function purchase(id:Product) {
    const offer = options.catalog.find(p=>p.id===id);
    const active = options.active(id);
    const disabled = active || !offer || options.checkout === 'purchasing' || options.checkout === 'loading';
    const button = actionButton(active ? 'Действует' : offer ? `${offer.priceValue} ${offer.priceCurrencyCode}` : 'Пока недоступно','coin-shop__price',async()=>{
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
  const details = element('p','coin-shop__terms','Пакеты дают игровые рубли для покупок с известной ценой. На аукционе можно ставить заработанные деньги.');
  if (options.paidBalance) details.append(' Остаток купленных рублей · ' + rubles(options.paidBalance));
  const free = element('section','coin-shop__free');
  const copy = element('div','');
  options.bonus.dataset.shopFocus = 'bonus';
  copy.append(element('h3','','Бесплатные монеты'),element('p','',options.remaining ?
    `Видео на этой игровой неделе · ${options.remaining} из 3` : 'Новые просмотры откроются в понедельник.'));
  free.append(copy,options.bonus);
  if (options.aid) free.append(actionButton('Получить стартовый капитал','garage__button',options.aid));
  const extras = element('section','coin-shop__extras');
  for (const id of options.coinPacksOnly ? [] : ['review_protection_7d','remove_forced_ads'] as const) {
    if (!options.catalog.length && !options.active(id)) continue;
    const row = element('article','');
    row.append(element('strong','',products[id]),purchase(id));
    row.append(element('p', '', id === 'review_protection_7d'
      ? 'Защищает от новых отрицательных отзывов. Уже опубликованные отзывы сохраняются.'
      : 'Навсегда отключает полноэкранную рекламу перед сном. Видео с наградой остаются доступны.'));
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
  if (!dialog.open) {
    dialog.showModal();
    close.focus({ preventScroll: true });
  } else {
    if (lastFocus) dialog.dataset.lastFocus = lastFocus;
    const target = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-shop-focus]'))
      .find(button => button.dataset.shopFocus === lastFocus);
    if (!target?.disabled) (target ?? close).focus({ preventScroll: true });
    else {
      close.focus({ preventScroll: true });
      if (lastFocus) dialog.dataset.lastFocus = lastFocus;
    }
  }
}
