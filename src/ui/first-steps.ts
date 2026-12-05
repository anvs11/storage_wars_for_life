import type { Tip } from '../game/first-steps';
import type { Stage7View } from '../game/stage7-engine';
import portrait from './assets/bidder-player.jpg';
import { actionButton, element } from './dom';
import './first-steps.css';

export function mountFirstSteps(root: HTMLElement, view: Stage7View, tip: Tip | null, dismiss: () => void): void {
  if (!tip || view.auction || root.querySelector('.tour-curtain')) return;
  const panel = element('aside', 'first-step');
  panel.setAttribute('aria-label', 'Обучение');
  const avatar = element('img', '');
  avatar.src = portrait;
  avatar.alt = '';
  const message = element('div', 'first-step__message');
  message.setAttribute('role', 'status');
  message.append(element('strong', '', tip.title), element('p', '', tip.body));
  panel.append(avatar, message, actionButton('×', 'first-step__dismiss', dismiss));
  panel.lastElementChild?.setAttribute('aria-label', 'Скрыть обучение');
  const auction = root.querySelector('.auction-layout');
  const yardControls = view.screen.phase === 'home' ? root.querySelector('.vk-yard-controls') : null;
  if (yardControls) yardControls.prepend(panel);
  else if (auction) auction.append(panel);
  else if (view.screen.phase === 'garage' || view.screen.phase === 'cargo')
    root.querySelector('.garage-workspace, .stage5--cargo > .stage5__layout')?.after(panel);
  else root.querySelector(view.screen.phase === 'home' ? '.yard-hero' : '.garage__header')?.after(panel);
}
