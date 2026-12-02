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

it.each([
  ['Полагаю, 834 ₽?', 'I’d say 834 ₽?'],
  ['Хм, примерно 834 ₽?', 'Hmm, maybe 834 ₽?'],
  ['Думаю, 834 ₽?', 'Maybe 834 ₽?'],
  ['Максимум 834 ₽?', 'At most 834 ₽?'],
  ['Не более 834 ₽?', 'No more than 834 ₽?'],
  ['Около 834 ₽?', 'Around 834 ₽?'],
  ['Хм, 834 ₽?', 'Hmm, 834 ₽?'],
  ['Продать за 4\u00a0300 ₽', 'Sell for 4\u00a0300 ₽'],
  ['Оформить доставку за 2\u00a0000 ₽', 'Arrange delivery for 2\u00a0000 ₽'],
  ['4\u00a0300 ₽ · новое', '4\u00a0300 ₽ · new'],
  ['Без ставок — раз…', 'No bids — going once…'],
  ['2\u00a0000 ₽ — два…', '2\u00a0000 ₽ — going twice…'],
  ['2\u00a0000 ₽ — три…', '2\u00a0000 ₽ — final call…'],
  ['Лидер · 3\u00a0000 ₽', 'Leader · 3\u00a0000 ₽'],
  ['Электрический чайник · вне рейтинга', 'Electric kettle · excluded from rating'],
  ['Да → Нет', 'Yes → No'],
  ['Жигули → Скутер', 'Zhiguli → scooter'],
  ['Продать «Дрель + Разводной ключ» за 800 ₽', 'Sell “Power drill + Adjustable wrench” for 800 ₽'],
  ['Нужно улучшить дом и машину.', 'Upgrade your home and car first.'],
  ['Удлинитель. Провод надрезан у корпуса.', 'Extension cord. The cord is nicked where it enters the housing.'],
] as const)('translates the complete dynamic string %s', (source, expected) => {
  expect(translateText(source, 'en')).toBe(expected);
  expect(translateText(source, 'ru')).toBe(source);
});

it('translates both parts of the dating discussion and a remembered event', () => {
  const memory = 'Помнишь, как мы после кино никак не могли договориться, кто из героев прав?';
  const prompt = 'Ты хотел мне что-то сказать? Я слушаю.';
  const scene = socialScenes[0]!.line;
  for (const second of [prompt, scene]) {
    const english = translateText(memory + ' ' + second, 'en');
    expect(english).toBe(translateText(memory, 'en') + ' ' + translateText(second, 'en'));
    expect(english).not.toMatch(/\p{Script=Cyrillic}/u);
  }
});

it.each([
  ['Купить цветы', 'Buy flowers'],
  ['Пригласить в кино', 'Invite her to the movies'],
  ['Пригласить на ужин', 'Invite her to dinner'],
  ['Съехаться', 'Move in together'],
] as const)('localizes the relationship action %s with its live price', (source, english) => {
  const price = '1\u00a0500 ₽';
  const paidAction = `${source} за ${price}`;
  expect(translateText(source, 'en')).toBe(english);
  expect(translateText(paidAction, 'en')).toBe(`${english} for ${price}`);
  expect(translateText(paidAction, 'ru')).toBe(paidAction);
});
