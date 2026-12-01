export type Locale = 'ru' | 'en';
export type LanguagePreference = Locale | 'auto';

const key = 'storage-wars-language-v1';
export function resolveLocale(preference: LanguagePreference, system: string): Locale {
  if (preference !== 'auto') return preference;
  return system.toLowerCase().split(/[-_]/)[0] === 'ru' ? 'ru' : 'en';
}

export function languageSettings(system: string, storage: Pick<Storage, 'getItem' | 'setItem'>) {
  let preference: LanguagePreference = 'auto';
  try {
    const saved = storage.getItem(key);
    if (saved === 'en' || saved === 'ru') preference = saved;
  } catch { /* Private browsing can block preference storage. */ }
  return {
    get preference() { return preference; },
    get locale() { return resolveLocale(preference, system); },
    choose(next: LanguagePreference) {
      preference = next;
      try { storage.setItem(key, next); } catch { /* Keep the choice for this session. */ }
    },
  };
}
