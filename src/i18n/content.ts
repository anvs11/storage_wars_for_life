import { garageFinds } from '../game/garage-finds';
import socialScenes from '../game/social-scenes.json';
import english from './en.json';
import socialEnglish from './social-en.json';
import type { Locale } from './settings';

const text = new Map<string, string>(Object.entries(english));
for (const find of garageFinds) {
  text.set(find.name, find.en);
  text.set(find.clue, find.clueEn);
}
for (const scene of socialScenes) {
  const translation = socialEnglish[scene.id as keyof typeof socialEnglish];
  text.set(scene.line, translation.line);
  text.set(scene.perspective, translation.perspective);
  scene.answers.forEach((source, i) => text.set(source, translation.answers[i]!));
  scene.reactions.forEach((source, i) => text.set(source, translation.reactions[i]!));
}

const parameter = /\{(\d+)\}/g;
const cyrillic = /\p{Script=Cyrillic}/u;
const escape = (literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = [...text].filter(([source]) => source.match(parameter))
  .map(([source, target]) => {
    const parts = [...source.matchAll(parameter)];
    let offset = 0;
    const tokens = parts.map(match => {
      const prefix = source.slice(offset, match.index);
      offset = match.index! + match[0].length;
      return escape(prefix.trimEnd()).replace(/\s+/g, '\\s+') +
        (prefix.trimEnd() !== prefix ? '\\s+' : '') + '(.+?)';
    });
    const tail = escape(source.slice(offset)).replace(/\s+/g, '\\s+');
    return { target, parts, pattern: new RegExp('^' + tokens.join('') + tail + '$'), weight: source.replace(parameter, '').length };
  })
  .sort((a, b) => b.weight - a.weight);

function translate(value: string, depth: number): string {
  if (!cyrillic.test(value) || depth > 4) return value;
  const source = value.trim();
  const exact = text.get(source) ?? text.get(value);
  let translated = exact;
  // History can prefix a scene with another canonical line. Inspection labels likewise
  // combine an item name and a clue. Resolve known segments while keeping their punctuation.
  if (translated === undefined) {
    for (const boundary of source.matchAll(/[.?!…]\s+/g)) {
      const index = boundary.index!;
      const end = index + 1;
      const next = index + boundary[0].length;
      const prefix = source.slice(0, end);
      const full = text.get(prefix);
      const bare = text.get(prefix.slice(0, -1));
      if (full === undefined && bare === undefined) continue;
      const leading = full === undefined ? bare!.replace(/[.?!…]$/, '') + prefix.at(-1) : full;
      translated = leading + source.slice(end, next) + translate(source.slice(next), depth + 1);
      break;
    }
  }
  if (translated === undefined) {
    for (const { pattern, parts, target } of patterns) {
      const match = pattern.exec(source);
      if (!match) continue;
      const slots = new Map(parts.map((part, i) => [part[1], match[i + 1]!]));
      translated = target.replace(parameter, (token, key: string) => {
        const part = slots.get(key);
        return part === undefined ? token : translate(part, depth + 1);
      });
      break;
    }
  }
  if (translated === undefined && / [·—•→+] |: /.test(source)) {
    translated = source.split(/( [·—•→+] |: )/).map(piece => translate(piece, depth + 1)).join('');
  }
  if (translated === undefined) return value;
  return value.replace(source, () => translated);
}

export function translateText(value: string, locale: Locale): string {
  return locale === 'en' ? translate(value, 0) : value;
}
