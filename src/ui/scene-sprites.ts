import { garageFinds, type GarageFindKey } from '../game/garage-finds';
import carvedBox from './assets/find-carved-box.webp';
import brassInkwell from './assets/find-brass-inkwell.webp';
import writingSet from './assets/find-writing-set.webp';
import ceramicFigurine from './assets/find-ceramic-figurine.webp';
import leatherGloves from './assets/find-leather-gloves.webp';
import vanityCase from './assets/find-vanity-case.webp';
import glassware from './assets/find-glassware.webp';
import leatherBelt from './assets/find-leather-belt.webp';
import domino from './assets/find-domino.webp';
import lunchbox from './assets/find-lunchbox.webp';
import cups from './assets/find-cups.webp';
import towel from './assets/find-towel.webp';
import cap from './assets/find-cap.webp';
import gloves from './assets/find-gloves.webp';
import pencils from './assets/find-pencils.webp';
import umbrella from './assets/find-umbrella.webp';
import ducks from './assets/find-ducks.webp';
import soap from './assets/find-soap.webp';
import duck from './assets/find-duck.webp';
import sneakers from './assets/find-sneakers.webp';
import jeans from './assets/find-jeans.webp';
import gzhel from './assets/find-gzhel.webp';
import goldTea from './assets/find-goldTea.webp';
import blueTea from './assets/find-blueTea.webp';
import chippedTea from './assets/find-chippedTea.webp';
import pocket from './assets/find-pocket.webp';
import heron from './assets/find-heron.webp';
import musicBox from './assets/find-musicBox.webp';
import sextant from './assets/find-sextant.webp';
import microscope from './assets/find-microscope.webp';
import violin from './assets/find-violin.webp';
import portable from './assets/find-portable.webp';
import ruler from './assets/find-ruler.webp';
import grinder from './assets/find-grinder.webp';
import basket from './assets/find-basket.webp';
import watering from './assets/find-watering.webp';
import pipe from './assets/find-pipe.webp';
import folder from './assets/find-folder.webp';
import silver from './assets/find-silver.webp';
import binoculars from './assets/find-binoculars.webp';
import mantel from './assets/find-mantel.webp';
import tin from './assets/find-tin.webp';
import bell from './assets/find-bell.webp';
import plane from './assets/find-plane.webp';
import enamel from './assets/find-enamel.webp';
import travel from './assets/find-travel.webp';
import socks from './assets/find-socks.webp';
import dryer from './assets/find-dryer.webp';
import necklace from './assets/find-necklace.webp';
import ring from './assets/find-ring.webp';
import earrings from './assets/find-earrings.webp';
import scales from './assets/find-scales.webp';
import cord from './assets/find-cord.webp';
import kettle from './assets/scene-kettle.png';
import lamp from './assets/scene-lamp.png';
import spanners from './assets/scene-spanners.png';
import box from './assets/scene-box.png';
import screen from './assets/scene-screen.png';
import drill from './assets/scene-drill.png';
import vise from './assets/scene-vise.png';
import level from './assets/scene-level.png';
import wrench from './assets/scene-wrench.png';
import toolbox from './assets/scene-toolbox.png';
import bicycle from './assets/scene-bicycle.png';
import glass from './assets/scene-glass.png';
import openTools from './assets/scene-open-tools.png';
import boxes from './assets/scene-stacked-boxes.png';

import radio from './assets/scene-radio.png';
import camera from './assets/scene-camera.png';
import speaker from './assets/scene-speaker.png';
import amplifier from './assets/scene-amplifier.png';
import turntable from './assets/scene-turntable.png';
import floorlamp from './assets/scene-floorlamp.png';
import sewing from './assets/scene-sewing.png';
import trunk from './assets/scene-trunk.png';
import vase from './assets/scene-vase.png';
import tableware from './assets/scene-tableware.png';
import clock from './assets/scene-clock.png';
import candlestick from './assets/scene-candlestick.png';

const catalogArt: Record<GarageFindKey, string> = {
  'ducks': ducks,
  'umbrella': umbrella,
  'pencils': pencils,
  'gloves': gloves,
  'cap': cap,
  'towel': towel,
  'cups': cups,
  'lunchbox': lunchbox,
  'domino': domino,
  'leather-belt': leatherBelt,
  'glassware': glassware,
  'vanity-case': vanityCase,
  'leather-gloves': leatherGloves,
  'ceramic-figurine': ceramicFigurine,
  'writing-set': writingSet,
  'brass-inkwell': brassInkwell,
  'carved-box': carvedBox,
  'jeans': jeans,
  'sneakers': sneakers,
  'soap': soap,
  'socks': socks,
};
const artByName = new Map<string, string>(garageFinds.map(find => [find.name, catalogArt[find.key]]));

const artwork: readonly [RegExp, string][] = [
  [/гжельской росписью/i, gzhel],
  [/золочёного сервиза|комплектный фарфоровый/i, goldTea],
  [/бытовой сервиз|фарфоровый сервиз/i, blueTea],
  [/керамический сервиз/i, chippedTea],
  [/карманные часы/i, pocket],
  [/бронзовая цапля/i, heron],
  [/музыкальная шкатулка/i, musicBox],
  [/морской секстант/i, sextant],
  [/латунный микроскоп/i, microscope],
  [/скрипка в футляре/i, violin],
  [/карманный радиоприёмник/i, portable],
  [/складной метр/i, ruler],
  [/ручная кофемолка/i, grinder],
  [/плетёная корзина/i, basket],
  [/оцинкованная лейка/i, watering],
  [/трубный ключ/i, pipe],
  [/складная фотокамера/i, folder],
  [/серебряный подсвечник/i, silver],
  [/театральный бинокль/i, binoculars],
  [/каминные часы/i, mantel],
  [/жестяная шкатулка/i, tin],
  [/звонок портье/i, bell],
  [/рубанок/i, plane],
  [/эмалированный чайник/i, enamel],
  [/дорожный набор/i, travel],
  [/рваные джинсы/i, jeans],
  [/потёртые кроссовки/i, sneakers],
  [/надувная уточка/i, duck],
  [/набор мыла/i, soap],
  [/упаковка носков/i, socks],
  [/дорожный фен/i, dryer],
  [/коллекционное ожерелье/i, necklace],
  [/золотое кольцо/i, ring],
  [/серебряные серьги/i, earrings],
  [/кухонные весы/i, scales],
  [/удлинитель/i, cord],
  [/чайник/i, kettle], [/настольная лампа/i, lamp], [/набор гаечных ключей/i, spanners],
  [/ящик для инструментов/i, toolbox], [/(закрытая|картонная) коробка/i, box], [/за ширмой/i, screen], [/дрель/i, drill],
  [/тиски/i, vise], [/строительный уровень/i, level], [/разводной ключ/i, wrench],
  [/радиоприёмник/i, radio], [/фотоаппарат/i, camera], [/колонка/i, speaker], [/усилитель/i, amplifier],
  [/проигрыватель/i, turntable], [/напольный светильник/i, floorlamp], [/швейная машина/i, sewing], [/сундук/i, trunk],
  [/ваза/i, vase], [/сервиз|расписная керамика/i, tableware], [/часы/i, clock], [/подсвечник/i, candlestick],
  [/велосипед/i, bicycle], [/защитное стекло/i, glass], [/инструмент из коробки/i, openTools],
];

function sprite(src: string): HTMLImageElement {
  const image = document.createElement('img');
  image.src = src;
  const bounds = opaqueBounds.get(src);
  if (bounds) image.style.setProperty('--art-base', (1 - bounds[3]) * 100 + '%');
  image.alt = '';
  image.draggable = false;
  return image;
}

export function sceneSprite(name: string): HTMLImageElement | null {
  const src = artByName.get(name) ?? artwork.find(([pattern]) => pattern.test(name))?.[1];
  return src ? sprite(src) : null;
}

// Normalized opaque bounds measured from the square PNGs at alpha >= 36.
const opaqueBounds = new Map<string, readonly [number, number, number, number]>([
  [ducks, [0.031, 0.403, 0.969, 0.934]],
  [umbrella, [0.031, 0.375, 0.969, 0.931]],
  [pencils, [0.138, 0.037, 0.863, 0.938]],
  [gloves, [0.034, 0.253, 0.969, 0.938]],
  [cap, [0.034, 0.2, 0.969, 0.934]],
  [towel, [0.031, 0.328, 0.969, 0.944]],
  [cups, [0.231, 0.037, 0.769, 0.938]],
  [lunchbox, [0.031, 0.328, 0.969, 0.938]],
  [domino, [0.031, 0.084, 0.969, 0.938]],
  [leatherBelt, [0.031, 0.3, 0.969, 0.934]],
  [glassware, [0.031, 0.322, 0.969, 0.931]],
  [vanityCase, [0.031, 0.306, 0.969, 0.938]],
  [leatherGloves, [0.031, 0.266, 0.969, 0.938]],
  [ceramicFigurine, [0.172, 0.037, 0.828, 0.941]],
  [writingSet, [0.031, 0.269, 0.969, 0.941]],
  [brassInkwell, [0.159, 0.037, 0.838, 0.931]],
  [carvedBox, [0.031, 0.303, 0.969, 0.934]],
  [cord, [0.05, 0.328, 0.959, 0.906]],
  [scales, [0.169, 0.106, 0.85, 0.956]],
  [earrings, [0.191, 0.184, 0.791, 0.884]],
  [ring, [0.125, 0.338, 0.863, 0.85]],
  [necklace, [0.15, 0.062, 0.869, 0.959]],
  [dryer, [0.091, 0.131, 0.944, 0.944]],
  [jeans, [0.034, 0.091, 0.969, 0.925]],
  [sneakers, [0.047, 0.194, 0.956, 0.931]],
  [duck, [0.031, 0.159, 0.969, 0.925]],
  [soap, [0.037, 0.047, 0.959, 0.925]],
  [socks, [0.059, 0.178, 0.934, 0.897]],
  [travel, [0.031, 0.219, 0.941, 0.894]],
  [enamel, [0.05, 0.059, 0.891, 0.912]],
  [plane, [0.031, 0.147, 0.953, 0.884]],
  [bell, [0.097, 0.15, 0.922, 0.897]],
  [tin, [0.072, 0.175, 0.944, 0.853]],
  [mantel, [0.034, 0.166, 0.972, 0.906]],
  [binoculars, [0.087, 0.219, 0.966, 0.856]],
  [silver, [0.169, 0.05, 0.85, 0.934]],
  [folder, [0.075, 0.028, 0.863, 0.941]],
  [pipe, [0.097, 0.222, 0.816, 0.95]],
  [watering, [0.022, 0.15, 0.947, 0.938]],
  [basket, [0.166, 0.203, 0.884, 0.934]],
  [grinder, [0.184, 0.081, 0.859, 0.975]],
  [ruler, [0.084, 0.284, 0.925, 0.819]],
  [portable, [0.128, 0.184, 0.869, 0.897]],
  [violin, [0.041, 0.172, 0.981, 0.872]],
  [microscope, [0.256, 0.047, 0.753, 0.959]],
  [sextant, [0.053, 0.078, 0.912, 0.928]],
  [musicBox, [0.075, 0.075, 0.922, 0.928]],
  [heron, [0.222, 0.019, 0.775, 0.953]],
  [pocket, [0.097, 0.091, 0.956, 0.931]],
  [chippedTea, [0.097, 0.278, 0.872, 0.853]],
  [blueTea, [0.034, 0.134, 0.912, 0.847]],
  [goldTea, [0.034, 0.128, 0.944, 0.872]],
  [gzhel, [0.062, 0.094, 0.95, 0.872]],
  [amplifier, [0.026, 0.315, 0.974, 0.759]],
  [bicycle, [0.05, 0.038, 0.946, 0.962]],
  [box, [0.071, 0.15, 0.913, 0.913]],
  [camera, [0.086, 0.194, 0.935, 0.897]],
  [candlestick, [0.267, 0.056, 0.728, 0.935]],
  [clock, [0.026, 0.19, 0.974, 0.849]],
  [drill, [0.129, 0.075, 0.9, 0.946]],
  [floorlamp, [0.323, 0.039, 0.685, 0.957]],
  [glass, [0.034, 0.281, 0.969, 1]],
  [kettle, [0.221, 0.129, 0.879, 0.929]],
  [lamp, [0.071, 0.038, 0.896, 0.946]],
  [level, [0.029, 0.275, 0.975, 0.754]],
  [openTools, [0.084, 0, 0.934, 1]],
  [radio, [0.043, 0.194, 0.957, 0.918]],
  [screen, [0.017, 0.05, 0.983, 0.942]],
  [sewing, [0.022, 0.151, 0.94, 0.897]],
  [spanners, [0.079, 0.079, 0.875, 0.929]],
  [speaker, [0.233, 0.06, 0.784, 0.961]],
  [boxes, [0.053, 0, 0.897, 0.95]],
  [tableware, [0.017, 0.121, 0.983, 0.841]],
  [toolbox, [0.025, 0.183, 0.975, 0.858]],
  [trunk, [0.039, 0.172, 0.966, 0.832]],
  [turntable, [0.043, 0.091, 0.966, 0.909]],
  [vase, [0.284, 0.039, 0.716, 0.961]],
  [vise, [0.025, 0.171, 0.954, 0.896]],
  [wrench, [0.063, 0.054, 0.875, 0.967]],
]);

export function garageSprite(name: string) {
  const src = artByName.get(name) ?? artwork.find(([pattern]) => pattern.test(name))?.[1];
  const bounds = src === undefined ? undefined : opaqueBounds.get(src);
  return src && bounds ? { picture: sprite(src), bounds, aspect: src === bicycle ? 500 / 260 : 1 } : null;
}

/** Same small offsets before and after purchase; the layout seed never enters pricing. */
export function placeLotStage(node: HTMLElement, seed?: number): void {
  if (seed === undefined) return;
  node.style.setProperty('--lot-shift-x', ((seed % 7) - 3) + '%');
  node.style.setProperty('--lot-shift-y', (((seed >>> 8) % 5) - 2) + '%');
}

export function screenDecor(id: string) {
  const image = sprite(screen);
  image.className = 'lot-screen-decor';
  image.dataset.instanceId = id;
  image.alt = 'Складная ширма';
  return image;
}

export function stackedBoxes(): HTMLImageElement {
  const image = sprite(boxes);
  image.className = 'scene-box-stack';
  return image;
}

export function placeProp(node: HTMLElement, name: string, index: number, contained: boolean, revealed = false): void {
  const slot = revealed ? 'opened' : contained ? 'container' : 'find';
  node.classList.add(`scene-prop--${slot}-${index}`);
  if (revealed) node.classList.add('scene-prop--revealed');
  if (/сундук|светильник|швейная машина/i.test(name)) node.classList.add('scene-prop--large');
  if (/часы|фотоаппарат|чайник|подсвечник/i.test(name)) node.classList.add('scene-prop--compact');
  if (/за ширмой/i.test(name)) node.classList.add('scene-prop--screen');
  if (/уровень|разводной ключ/i.test(name)) node.classList.add('scene-prop--slim');
  if (artByName.has(name) || /защитное стекло|серьги|кольцо|носков|бинокль|карманные часы/i.test(name)) node.classList.add('scene-prop--small');
}
