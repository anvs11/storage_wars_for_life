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

export function renderShop(dialog: HTMLDialogElement, options: {
  bank:number; paidBalance:number; remaining:number; message:string; catalog:readonly PlatformProduct[];
  active:(id:Product)=>boolean; daysLeft:number; buy:(id:Product)=>Promise<void>;
  bonus:HTMLButtonElement; aid?:()=>void; restore?:()=>void;
}) {
  const header = element('header','coin-shop__header');
  const close = actionButton('×','coin-shop__close',()=>dialog.close());
  close.setAttribute('aria-label','Закрыть магазин');
  header.append(element('h2','','Магазин монет'),element('strong','coin-shop__bank','Банк · ' + rubles(options.bank)),close);
  const grid = element('section','coin-shop__packs');
  grid.setAttribute('aria-label','Пакеты игровых рублей');
  function purchase(id:Product) {
    const offer = options.catalog.find(p=>p.id===id);
    const active = options.active(id);
    const button = actionButton(active ? 'Действует' : offer?.price ?? 'Пока недоступно','coin-shop__price',async()=>{
      button.disabled = true;
      await options.buy(id);
    });
    button.disabled = active || !offer;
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
  copy.append(element('h3','','Бесплатные монеты'),element('p','',options.remaining ?
    `Видео на этой игровой неделе · ${options.remaining} из 3` : 'Новые просмотры откроются в понедельник.'));
  free.append(copy,options.bonus);
  if (options.aid) free.append(actionButton('Получить стартовый капитал','garage__button',options.aid));
  const extras = element('section','coin-shop__extras');
  for (const id of ['review_protection_7d','remove_forced_ads'] as const) {
    const row = element('article','');
    row.append(element('strong','',products[id]),purchase(id));
    if (id==='review_protection_7d' && options.daysLeft>0) row.append(element('small','',`Осталось дней · ${options.daysLeft}`));
    extras.append(row);
  }
  const status = element('p','coin-shop__status',options.message);
  status.setAttribute('role','status');
  dialog.replaceChildren(header,grid,details,free,extras,status);
  if (!options.catalog.length) dialog.append(element('small','coin-shop__availability','Платные покупки откроются после подключения каталога Яндекс Игр.'));
  if (options.restore) dialog.append(actionButton('Восстановить покупки','garage__button',options.restore));
  if (!dialog.open) { dialog.showModal(); close.focus({preventScroll:true}); }
}
