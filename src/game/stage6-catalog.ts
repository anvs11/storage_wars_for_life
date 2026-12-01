import type { LotFind } from './catalog';
import { draw } from './random';
import type { AuctionTier } from './stage3-contract';

interface Variant {
  readonly name: string;
  readonly condition: LotFind['condition'];
  readonly size: 1 | 2;
  readonly range: readonly [number, number];
  readonly clue: string;
}

const sets: Record<AuctionTier, readonly Variant[]> = {
  ordinary: [
    { name: 'Керамический сервиз', condition: 'damaged', size: 2, range: [550, 950], clue: 'На чашке скол, двух блюдец не хватает.' },
    { name: 'Бытовой сервиз', condition: 'worn', size: 2, range: [1400, 2400], clue: 'Рисунок местами стёрся, все чашки на месте.' },
  ],
  selected: [
    { name: 'Фарфоровый сервиз', condition: 'worn', size: 2, range: [5500, 9000], clue: 'Клеймо читается. На одном блюдце тонкая трещина.' },
    { name: 'Комплектный фарфоровый сервиз', condition: 'good', size: 2, range: [11000, 18000], clue: 'Клеймо и серия совпадают на всех предметах, сколов нет.' },
  ],
  antique: [
    { name: 'Реплика золочёного сервиза', condition: 'worn', size: 2, range: [1400, 2900], clue: 'Печатная кайма повторяет рисунок старой серии. Клеймо современное.' },
    { name: 'Коллекционный сервиз с гжельской росписью', condition: 'good', size: 2, range: [29000, 54000], clue: 'Роспись от руки, сохранились номер серии и совпадающие клейма.' },
  ],
};

const jewelry = [
  { name: 'Серебряные серьги', condition: 'good', size: 1, range: [3600, 6500], clue: 'Застёжки целы, проба читается на обеих серьгах.' },
  { name: 'Золотое кольцо', condition: 'worn', size: 1, range: [17000, 32000], clue: 'Клеймо читается, на ободке заметны царапины.' },
  { name: 'Коллекционное ожерелье', condition: 'good', size: 1, range: [93000, 125000], clue: 'На застёжке клеймо и номер серии, звенья целы.' },
] as const satisfies readonly Variant[];

const jewelryChance: Record<AuctionTier, number> = { ordinary: 0.005, selected: 0.01, antique: 0.02 };

const everyday = [
  { name: 'Упаковка носков', condition: 'good', size: 1, range: [120, 380], clue: 'Упаковка цела.' },
  { name: 'Защитное стекло', condition: 'good', size: 1, range: [150, 450], clue: 'Плёнка цела, на коробке указана модель телефона.' },
  { name: 'Дорожный фен', condition: 'worn', size: 1, range: [650, 1350], clue: 'Корпус потёрт, шнур цел.' },
] as const satisfies readonly Variant[];

export type Stage6Find = LotFind & {
  readonly size: Variant['size'];
  readonly storage: 'shelf' | 'jewelryBox';
};

function itemFor(variant: Variant, id: string, seed: number, storage: Stage6Find['storage']): Stage6Find {
  const [min, max] = variant.range;
  return {
    id, name: variant.name, condition: variant.condition, size: variant.size, storage,
    salePrice: min + Math.floor(draw(seed).value * (max - min + 1)),
    hint: { text: variant.clue, estimatedSalePrice: { min, max } },
  };
}

const smallBoxFinds = [
  { name: 'Рваные джинсы', condition: 'damaged', size: 1, range: [100, 350], clue: 'Колено протёрлось, но карманы и молния целы.' },
  { name: 'Потёртые кроссовки', condition: 'worn', size: 1, range: [220, 600], clue: 'Носы сбиты, подошва держится крепко.' },
  { name: 'Надувная уточка', condition: 'worn', size: 1, range: [100, 300], clue: 'Краска на клюве стёрлась, клапан держит воздух.' },
  { name: 'Набор мыла', condition: 'good', size: 1, range: [150, 500], clue: 'Под бечёвкой три целых бруска в бумаге.' },
  everyday[0],
] as const satisfies readonly Variant[];

export function smallBoxFind(id: string, seed: number): Stage6Find {
  const choice = draw(seed);
  return itemFor(smallBoxFinds[Math.floor(choice.value * smallBoxFinds.length)]!, id, choice.seed, 'shelf');
}

export function tablewareFor(tier: AuctionTier, id: string, seed: number): Stage6Find {
  const choice = draw(seed);
  const variants = sets[tier];
  const variant = variants[Math.floor(choice.value * variants.length)]!;
  return itemFor(variant, id, choice.seed, 'shelf');
}

export function jewelryFor(tier: AuctionTier, id: string, seed: number): Stage6Find | null {
  const chance = draw(seed);
  if (chance.value >= jewelryChance[tier]) return null;
  const choice = draw(chance.seed);
  const variant = jewelry[Math.floor(choice.value * jewelry.length)]!;
  return itemFor(variant, id, choice.seed, 'jewelryBox');
}

export function collectionJewel(id: string, seed: number) {
  const roll = draw(seed);
  return itemFor(jewelry[Math.floor(roll.value * jewelry.length)]!, id, roll.seed, 'jewelryBox');
}

export function everydayFor(id: string, seed: number): Stage6Find | null {
  const choice = draw(seed);
  if (choice.value >= 0.16) return null;
  const variant = draw(choice.seed);
  return itemFor(everyday[Math.floor(variant.value * everyday.length)]!, id, variant.seed, 'shelf');
}

// New lot edition only. Existing garages keep the catalogue used at purchase.
const findsByTier: Record<AuctionTier, readonly Variant[]> = {
  ordinary: [
    { name: 'Трубный ключ', condition: 'worn', size: 1, range: [650, 2100], clue: 'На губках косая насечка, регулировочная гайка цела.' },
    { name: 'Оцинкованная лейка', condition: 'worn', size: 1, range: [380, 890], clue: 'Носик не погнут, по шву следы окисления.' },
    { name: 'Плетёная корзина', condition: 'worn', size: 1, range: [420, 1200], clue: 'Ручка плетёная, один прут на боку выскочил.' },
    { name: 'Складной метр', condition: 'worn', size: 1, range: [340, 1150], clue: 'Латунные шарниры, цифры у края затёрты.' },
    { name: 'Эмалированный чайник', condition: 'worn', size: 1, range: [450, 1200], clue: 'На синей эмали мелкие сколы, ручка держится ровно.' },
    { name: 'Столярный рубанок', condition: 'good', size: 1, range: [900, 2600], clue: 'Колодка целая, видна кромка стального ножа.' },
    { name: 'Жестяная шкатулка', condition: 'worn', size: 1, range: [300, 950], clue: 'Цветочный рисунок потёрт по краям крышки.' },
  ],
  selected: [
    { name: 'Ручная кофемолка', condition: 'good', size: 1, range: [2300, 6600], clue: 'Деревянный ящичек и съёмная ручка на месте.' },
    { name: 'Карманный радиоприёмник', condition: 'good', size: 1, range: [2200, 5500], clue: 'Красный корпус, хромированная ручка, целая шкала.' },
    { name: 'Скрипка в футляре', condition: 'good', size: 2, range: [8500, 19000], clue: 'В бархатном гнезде лежат смычок и скрипка.' },
    { name: 'Латунный микроскоп', condition: 'good', size: 1, range: [7500, 22500], clue: 'Есть зеркало и поворотная головка с объективами.' },
    { name: 'Звонок портье', condition: 'good', size: 1, range: [2800, 6900], clue: 'Латунный купол ровный, деревянная подставка цела.' },
    { name: 'Театральный бинокль', condition: 'worn', size: 1, range: [4100, 9800], clue: 'Перламутровые накладки целы, на ободке потёртости.' },
    { name: 'Каминные часы', condition: 'worn', size: 2, range: [5500, 14500], clue: 'Под стеклом видны отверстия для заводного ключа.' },
  ],
  antique: [
    { name: 'Морской секстант', condition: 'good', size: 1, range: [26000, 77000], clue: 'На лимбе выгравирована шкала, на оправе виден номер.' },
    { name: 'Музыкальная шкатулка', condition: 'good', size: 1, range: [15000, 43000], clue: 'Под откидной крышкой видны цилиндр и стальная гребёнка.' },
    { name: 'Бронзовая цапля', condition: 'good', size: 1, range: [23000, 62000], clue: 'На литой подставке читается подпись.' },
    { name: 'Золотые карманные часы', condition: 'good', size: 1, range: [61000, 118000], clue: 'На внутренней крышке выбита проба, цепочка сохранилась.' },
    { name: 'Серебряный подсвечник', condition: 'good', size: 1, range: [19000, 48500], clue: 'На основании различимо старое клеймо мастера.' },
    { name: 'Складная фотокамера', condition: 'good', size: 1, range: [32000, 76000], clue: 'Мех собран ровно, сохранился родной объектив.' },
    { name: 'Французские каминные часы', condition: 'good', size: 2, range: [48000, 108000], clue: 'Фигурный корпус из ореха, на циферблате подпись мастерской.' },
  ],
};

export function galleryFind(tier: AuctionTier, id: string, seed: number) {
  const roll = draw(seed);
  const pool = findsByTier[tier];
  return itemFor(pool[Math.floor(roll.value * pool.length)]!, id, roll.seed, 'shelf');
}
