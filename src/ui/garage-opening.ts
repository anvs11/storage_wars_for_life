import { actionButton, element } from './dom';
import { houses } from '../game/houses';
import type { HouseLevel } from '../game/houses';
import type { SoundEffect } from './auction-audio';

const interiors = import.meta.glob<string>('./assets/house-garage-*.jpg', {
  eager: true, import: 'default', query: '?url',
});

export function openNewGarage(root: HTMLElement, level: HouseLevel, enter: () => void, play: (cue: SoundEffect) => void): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return enter();
  const dialog = element('dialog', 'garage-opening');
  dialog.setAttribute('aria-labelledby', 'opening-house-name');
  const heading = element('h2', '', houses[level].name);
  heading.id = 'opening-house-name';
  const scene = element('div', 'garage-opening__scene');
  scene.style.backgroundImage = 'url("' + interiors['./assets/house-garage-' + level + '.jpg'] + '")';
  const shutter = element('div', 'garage-opening__shutter');
  const lock = actionButton('Открыть замок', 'garage-opening__lock', () => {
    lock.disabled = true;
    skip.focus();
    play('lock-cut');
    shutter.classList.add('garage-opening__shutter--raised');
    window.setTimeout(() => { if (dialog.isConnected) play('door-open'); }, 120);
    timer = window.setTimeout(finish, 900);
  });
  let timer: number | undefined;
  function finish(): void {
    if (!dialog.isConnected) return;
    window.clearTimeout(timer);
    if (root.inert || document.hidden) {
      timer = window.setTimeout(finish, 150);
      return;
    }
    dialog.close();
    dialog.remove();
    enter();
  }
  const skip = actionButton('Пропустить', 'garage__button', finish);
  shutter.append(lock);
  scene.append(shutter);
  dialog.append(heading, scene, skip);
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
  root.append(dialog);
  dialog.showModal();
  lock.focus();
}
