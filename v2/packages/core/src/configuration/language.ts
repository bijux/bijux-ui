/** Generated interface text remains English independently of authored content. */
export const interfaceLanguage = 'en';

/** Admit one canonical language tag without detecting or translating text. */
export function documentLanguage(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 64 || !/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(value)) {
    throw new Error(`${label} must be a supported language tag`);
  }
  try {
    const [canonical] = Intl.getCanonicalLocales(value);
    if (canonical) return canonical;
  } catch { /* Invalid tags remain source errors rather than an English fallback. */ }
  throw new Error(`${label} must be a supported language tag`);
}
