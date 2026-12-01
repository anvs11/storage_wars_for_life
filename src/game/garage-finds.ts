import type { AuctionTier } from './stage3-contract';
import { draw } from './random';
import type { Stage6Find } from './stage6-catalog';

export const garageFinds = [
  { key: "jeans", group: "everyday", name: "Старые рваные джинсы", en: "Worn ripped jeans",
    range: [250, 500], condition: "worn", clue: "Джинсовая ткань выцвела, на коленях прорехи.", clueEn: "The denim is faded and worn through at the knees." },
  { key: "sneakers", group: "everyday", name: "Поношенные кроссовки", en: "Worn sneakers",
    range: [350, 600], condition: "worn", clue: "Подошвы потёрты, шнурки на месте.", clueEn: "The soles are worn, but the laces are still there." },
  { key: "ducks", group: "everyday", name: "Набор надувных уточек", en: "Set of inflatable bath ducks",
    range: [150, 350], condition: "good", clue: "Уточки целые, клапаны на месте.", clueEn: "The ducks and their valves are intact." },
  { key: "soap", group: "everyday", name: "Набор хозяйственного мыла", en: "Set of household soap bars",
    range: [150, 350], condition: "good", clue: "Несколько целых брусков в бумажной упаковке.", clueEn: "Several whole bars in paper wrappers." },
  { key: "gloves", group: "everyday", name: "Рабочие перчатки", en: "Work gloves",
    range: [100, 250], condition: "worn", clue: "Ткань потёрлась, крупных разрывов нет.", clueEn: "The fabric is worn, with no large tears." },
  { key: "cap", group: "everyday", name: "Старая бейсболка", en: "Worn baseball cap",
    range: [200, 400], condition: "worn", clue: "Козырёк выцвел, застёжка цела.", clueEn: "The brim has faded, but the fastener still works." },
  { key: "towel", group: "everyday", name: "Сложенное полотенце", en: "Folded towel",
    range: [200, 450], condition: "worn", clue: "Края слегка растрепались.", clueEn: "The edges are slightly frayed." },
  { key: "cups", group: "everyday", name: "Набор пластиковых стаканов", en: "Set of plastic cups",
    range: [100, 250], condition: "good", clue: "Стаканы целые, на стенках мелкие царапины.", clueEn: "The cups are intact, with fine scratches on the sides." },
  { key: "pencils", group: "everyday", name: "Набор цветных карандашей", en: "Set of colored pencils",
    range: [200, 400], condition: "good", clue: "Упаковка помята, большинство карандашей на месте.", clueEn: "The box is dented, but most of the pencils are there." },
  { key: "domino", group: "everyday", name: "Домино в старой коробке", en: "Domino set in a worn box",
    range: [300, 550], condition: "worn", clue: "Коробка потёрта, комплект выглядит обычным.", clueEn: "A worn box with an ordinary set of tiles." },
  { key: "lunchbox", group: "everyday", name: "Пластиковый контейнер для еды", en: "Plastic food container",
    range: [250, 450], condition: "worn", clue: "Крышка закрывается, пластик поцарапан.", clueEn: "The lid closes, but the plastic is scratched." },
  { key: "umbrella", group: "everyday", name: "Складной зонтик", en: "Folding umbrella",
    range: [350, 600], condition: "worn", clue: "Чехол потёрт, ручка цела.", clueEn: "The sleeve is worn, but the handle is intact." },
  { key: "leather-belt", group: "selected", name: "Кожаный ремень", en: "Leather belt",
    range: [650, 1100], condition: "worn", clue: "Кожа потёрта, пряжка исправна.", clueEn: "The leather is worn, but the buckle works." },
  { key: "vanity-case", group: "selected", name: "Винтажный дорожный несессер", en: "Vintage toiletry case",
    range: [700, 1400], condition: "worn", clue: "Застёжка работает, подкладка цела.", clueEn: "The clasp works and the lining is intact." },
  { key: "glassware", group: "selected", name: "Набор стеклянных бокалов", en: "Set of drinking glasses",
    range: [800, 1600], condition: "good", clue: "Бокалы без сколов, комплект неполный.", clueEn: "There are no chips, but the set is incomplete." },
  { key: "leather-gloves", group: "selected", name: "Кожаные перчатки", en: "Leather gloves",
    range: [900, 1700], condition: "worn", clue: "Швы целы, кожа слегка выцвела.", clueEn: "The seams are intact, and the leather has faded slightly." },
  { key: "carved-box", group: "antique", name: "Деревянная резная шкатулка", en: "Carved wooden box",
    range: [1200, 2400], condition: "worn", clue: "Резьба сохранилась, петли потёрты.", clueEn: "The carving is intact, but the hinges are worn." },
  { key: "brass-inkwell", group: "antique", name: "Латунная чернильница", en: "Brass inkwell",
    range: [1400, 2800], condition: "worn", clue: "Латунь потемнела, крышка цела.", clueEn: "The brass has tarnished, but the lid is intact." },
  { key: "writing-set", group: "antique", name: "Винтажный набор для письма", en: "Vintage writing set",
    range: [1000, 2200], condition: "worn", clue: "Футляр потёрт, принадлежности на месте.", clueEn: "The case is worn, but the writing tools are all there." },
  { key: "ceramic-figurine", group: "antique", name: "Керамическая статуэтка", en: "Ceramic figurine",
    range: [1500, 3000], condition: "good", clue: "Глазурь целая, маркировки производителя нет.", clueEn: "The glaze is intact, with no maker’s mark." },
  { key: "socks", group: "everyday", name: "Упаковка носков", en: "Pack of socks",
    range: [100, 550], condition: "worn", clue: "Обёртка помята, внутри несколько целых пар.", clueEn: "The wrapper is creased, but several pairs are intact." },
] as const;

export type GarageFindKey = (typeof garageFinds)[number]['key'];

const pools = {
  everyday: garageFinds.filter(item => item.group === 'everyday'),
  selected: garageFinds.filter(item => item.group === 'selected'),
  antique: garageFinds.filter(item => item.group === 'antique'),
};

export function garageBoxFind(tier: AuctionTier, seed: number, boxId: string, premiumUsed: boolean) {
  // Streams depend on the permanent container ID, never on a player action or another draw.
  let key = seed;
  for (const char of boxId) key = Math.imul(key ^ char.charCodeAt(0), 0x01000193);
  const ticket = draw(key ^ 0x6da22013).value;
  let group: keyof typeof pools = 'everyday';
  if (!premiumUsed && tier === 'selected' && ticket >= .75) group = 'selected';
  if (!premiumUsed && tier === 'antique' && ticket >= .65) group = ticket < .85 ? 'selected' : 'antique';
  const pool = pools[group];
  const variant = pool[Math.floor(draw(key ^ 0xc37982f1).value * pool.length)]!;
  const [min, max] = variant.range;
  const item: Stage6Find & { catalogKey: typeof variant.key } = {
    catalogKey: variant.key, id: boxId + '-item-1', name: variant.name, condition: variant.condition,
    size: 1, storage: 'shelf', salePrice: min + Math.floor(draw(key ^ 0x4156beb7).value * (max - min + 1)),
    hint: { text: variant.clue, estimatedSalePrice: { min, max } },
  };
  return { item, premium: group !== 'everyday' };
}
