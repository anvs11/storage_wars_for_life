import type { GarageItemView } from '../game/stage5-contract';
import { actionButton, element } from './dom';
import { garageSprite } from './scene-sprites';
import type { HouseLevel } from '../game/houses';
import chest1 from './assets/jewelry-chest-1.png';
import chest2 from './assets/jewelry-chest-2.png';
import chest3 from './assets/jewelry-chest-3.png';
import chest4 from './assets/jewelry-chest-4.png';
import chest5 from './assets/jewelry-chest-5.png';

type Surface = 'upper' | 'middle' | 'lower' | 'bench' | 'floor' | 'oversize';
type Slot = readonly [surface: Surface, x: number, y: number, width: number, height: number];

// Each point is a contact point on the 3:2 garage photograph. Width and height bound
// the visible silhouette, so a thin level and a tall lamp can sit on the same surface.
const builtInSlots: readonly Slot[] = [
  ['upper', .107, .331, .117, .132],
  ['middle', .106, .518, .117, .146],
  ['lower', .113, .693, .132, .136],
  ['bench', .805, .508, .145, .185],
  ['middle', .935, .528, .103, .134],
  ['lower', .936, .711, .103, .147],
  ['floor', .687, .83, .224, .238],
  ['floor', .515, .95, .24, .26],
  ['floor', .843, .94, .22, .27],
  ['oversize', .281, .858, .292, .32],
];
const debug = import.meta.env.DEV && new URLSearchParams(location.search).has('garage-layout');

// Each base sits just behind the front lip, on the photographed shelf surface.
const chests = [
  [chest1, .110, .331, .091, 9],
  [chest2, .110, .370, .089, 7],
  [chest3, .088, .293, .077, 11],
  [chest4, .095, .294, .053, 12],
  [chest5, .063, .389, .060, 10],
] as const;

export function jewelryChest(level: HouseLevel, open: () => void): HTMLButtonElement {
  const [image, x, y, width, shelfSlope] = chests[level - 1]!;
  const chest = actionButton('', 'garage-piece garage-placement garage-jewelry-chest', open);
  chest.dataset.screenFocus = 'jewelry-chest';
  chest.setAttribute('aria-label', 'Открыть шкатулку');
  chest.setAttribute('aria-haspopup', 'dialog');
  chest.style.setProperty('--x', `${x * 100}%`);
  chest.style.setProperty('--y', `${y * 100}%`);
  chest.style.setProperty('--w', `${width * 100}%`);
  chest.style.setProperty('--shelf-slope', `${shelfSlope}deg`);
  chest.style.setProperty('--depth', String(Math.round(y * 100) + 2));
  const art = element('img', 'garage-jewelry-chest__art');
  art.src = image;
  art.alt = '';
  chest.append(art, element('span', 'garage-piece__label', 'Шкатулка'));
  return chest;
}

function homeSurfaces(item: GarageItemView): readonly Surface[] {
  if (item.position === 'jewelryBox') return [];
  if (/велосипед|напольный светильник|ширма/i.test(item.name)) return ['oversize'];
  if (item.position === 'floor') return ['floor', 'oversize'];
  if (/гаечных ключей|тиски|дрель|усилитель|проигрыватель|швейная машина/i.test(item.name)) return ['bench', 'lower', 'floor'];
  if (/радиоприёмник|колонка|чайник|настольная лампа/i.test(item.name)) return ['bench', 'floor', 'lower'];
  return ['middle', 'upper', 'lower', 'bench'];
}

function piece(item: GarageItemView, inspect: (item: GarageItemView, source: HTMLElement) => void): HTMLButtonElement {
  const button: HTMLButtonElement = actionButton('', 'garage-piece', () => inspect(item, button));
  button.dataset.screenFocus = 'scene:' + item.id;
  button.setAttribute('aria-label', `Осмотреть: ${item.name}`);
  return button;
}

export function placeGarageItems(board: HTMLElement, items: readonly GarageItemView[],
  inspect: (item: GarageItemView, source: HTMLElement) => void, level: HouseLevel = 1, outside = false): HTMLElement {
  const slots: Slot[] = level === 1 ? [...builtInSlots] : [];
  if (outside) {
    const gate = [.72, .75, .68, .74, .70][level - 1]!;
    slots.splice(0, slots.length, ['oversize', gate, .84, .30, .25], ['oversize', gate - .30, .90, .33, .28]);
  } else if (level > 1) {
    // Contact lines measured against each empty interior, normalized to the photograph.
    const shelfY = [[.39,.51,.62], [.34,.46,.57], [.36,.46,.55], [.40,.48,.56]][level - 2]!;
    for (const [row, surface] of (['upper','middle','lower'] as const).entries()) {
      for (const x of [.065,.165]) slots.push([surface, x, shelfY[row]!, .09, .115]);
    }
    slots.push(['bench', .82, [.52,.55,.51,.54][level - 2]!, .13,.14],
      ['bench', .945, [.55,.58,.54,.56][level - 2]!, .10,.13], ...builtInSlots.filter(s => s[0] === 'floor' || s[0] === 'oversize'));
  }
  if (!outside) {
    const [, x, , width] = chests[level - 1]!;
    for (let index = slots.length - 1; index >= 0; index--) {
      const [surface, slotX, , slotWidth] = slots[index]!;
      if (surface === 'upper' && Math.abs(slotX - x) < (width + slotWidth) / 2) slots.splice(index, 1);
    }
  }
  const occupied = new Set<Slot>();
  const overflow = element('details', 'garage-overflow');
  const list = element('div', 'garage-overflow__list');
  let hidden = 0;
  for (const item of items) {
    const sprite = garageSprite(item.name);
    const surfaces = homeSurfaces(item);
    // The inventory is ordered by acquisition. Appending items can only use loose slots.
    const slot = surfaces.map(surface => slots.find(candidate => candidate[0] === surface && !occupied.has(candidate)))
      .find(candidate => candidate !== undefined);
    const button = piece(item, inspect);
    const name = element('span', 'garage-piece__label', item.name);
    if (!slot || !sprite) {
      if (sprite) button.append(sprite.picture);
      button.append(name);
      if (debug) button.append(element('small', '', !sprite ? 'Нет спрайта' : surfaces.length ? 'Поверхности заняты' : 'Шкатулка'));
      list.append(button);
      hidden++;
      continue;
    }
    occupied.add(slot);
    const [surface, x, y, maxWidth, maxHeight] = slot;
    const [minX, minY, maxX, maxY] = sprite.bounds;
    const bboxWidth = maxX - minX;
    const bboxHeight = maxY - minY;
    const artWidth = Math.min(maxWidth / bboxWidth, maxHeight / (bboxHeight * 1.5 / sprite.aspect));
    button.classList.add('garage-placement');
    button.style.setProperty('--x', `${x * 100}%`);
    button.style.setProperty('--y', `${y * 100}%`);
    button.style.setProperty('--w', `${artWidth * bboxWidth * 100}%`);
    button.style.setProperty('--h', `${artWidth * bboxHeight * 150 / sprite.aspect}%`);
    button.style.setProperty('--sprite-w', `${100 / bboxWidth}%`);
    button.style.setProperty('--sprite-x', `${-minX / bboxWidth * 100}%`);
    button.style.setProperty('--sprite-y', `${-minY / bboxHeight * 100}%`);
    button.style.setProperty('--depth', String(Math.round(y * 100)));
    const visual = element('span', 'garage-placement__visual');
    visual.append(sprite.picture);
    button.append(visual, name);
    if (debug) {
      button.classList.add('garage-placement--debug');
      name.textContent = `${surface} · ${item.name} · ${Math.round(artWidth * 100)}%`;
    }
    board.append(button);
  }
  if (debug) for (const [surface, x, y, width, height] of slots) {
    const marker = element('span', 'garage-placement__debug', surface);
    marker.style.cssText = `left:${x * 100}%;top:${y * 100}%;width:${width * 100}%;height:${height * 100}%`;
    board.append(marker);
  }
  overflow.hidden = hidden === 0;
  overflow.append(element('summary', '', `Ещё вещи · ${hidden}`), list);
  return overflow;
}
