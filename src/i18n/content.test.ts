import { expect, it } from 'vitest';
import socialScenes from '../game/social-scenes.json';
import { garageFinds } from '../game/garage-finds';
import socialEnglish from './social-en.json';
import { translateText } from './content';
import { languageSettings, resolveLocale } from './settings';

it.each([['ru','ru'], ['ru-RU','ru'], ['en','en'], ['en-GB','en'], ['tr','en'], ['','en']] as const)(
  'resolves %s to %s in Auto', (system, expected) => expect(resolveLocale('auto', system)).toBe(expected),
);

it('keeps preferences apart from the game and Auto recovers the platform locale', () => {
  const values = new Map([['game', '{"bank":5000}']]);
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const settings = languageSettings('ru', storage);
  settings.choose('en');
  expect(languageSettings('ru', storage).locale).toBe('en');
  settings.choose('auto');
  expect(languageSettings('ru', storage).locale).toBe('ru');
  expect(values.get('game')).toBe('{"bank":5000}');
  const blocked = () => { throw Error('unavailable'); };
  const session = languageSettings('en', { getItem: blocked, setItem: blocked });
  session.choose('ru');
  expect(session.locale).toBe('ru');
});

it('covers every social scene and preserves the answer and reaction indices', () => {
  expect(Object.keys(socialEnglish)).toEqual(socialScenes.map(scene => scene.id));
  for (const scene of socialScenes) {
    const localized = socialEnglish[scene.id as keyof typeof socialEnglish];
    expect(localized.answers.length).toBe(scene.answers.length);
    expect(localized.reactions.length).toBe(scene.reactions.length);
    for (const line of [localized.line, localized.perspective, ...localized.answers, ...localized.reactions])
      expect(line).not.toMatch(/\p{Script=Cyrillic}/u);
  }
  for (const find of garageFinds) {
    expect(translateText(find.name, 'en')).toBe(find.en);
    expect(translateText(find.clue, 'en')).toBe(find.clueEn);
  }
});

it.each([
  ['Язык', 'Language'],
  ['Авто', 'Auto'],
  ['Русский', 'Русский'],
  ['Понедельник · день 12', 'Monday · day 12'],
  ['Договорились! Встреча в календаре · день 12', 'It’s a date! Scheduled for day 12'],
  ['· билет 500 ₽', '· ticket 500 ₽'],
  ['Телефон · новых уведомлений 2', 'Phone · 2 new notifications'],
  ['К объявлению', 'Create listing'],
  ['До', 'To'],
] as const)('translates %s at the display boundary', (source, expected) => {
  expect(translateText(source, 'en')).toBe(expected);
  expect(translateText(source, 'ru')).toBe(source);
});
