import es from './es.json';
import en from './en.json';
import pt from './pt.json';
import fr from './fr.json';

export const locales = ['es', 'en', 'pt', 'fr'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'es';

const catalogs = { es, en, pt, fr };
export type Strings = typeof es;

export function strings(locale: Locale): Strings {
  return catalogs[locale] as Strings;
}

/**
 * Every language has its own prefixed URL (/es/, /en/, /pt/, /fr/). The bare root is the x-default entry that sends
 * visitors to the language of their browser (see pages/index.astro); it never holds a language's content.
 */
export function pathFor(locale: Locale): string {
  return `/${locale}/`;
}

export const rootPath = '/';

export function urlFor(locale: Locale, site: URL | string): string {
  return new URL(pathFor(locale), site).toString();
}

export const ogLocales: Record<Locale, string> = { es: 'es_ES', en: 'en_US', pt: 'pt_BR', fr: 'fr_FR' };

/** The terms page: /terminos/, /en/terms/, /pt/termos/, /fr/conditions/. */
export function termsPath(locale: Locale): string {
  return `${pathFor(locale)}${strings(locale).termsPath}/`;
}

/** The account page (signed in, not indexed): /es/cuenta/, /en/account/, /pt/conta/, /fr/compte/. */
export function accountPath(locale: Locale): string {
  return `${pathFor(locale)}${strings(locale).accountPath}/`;
}

/** A score shared by its owner, read only (`?id=<token>`, not indexed): /es/s/, /en/s/, /pt/s/, /fr/s/. */
export function sharedPath(locale: Locale): string {
  return `${pathFor(locale)}s/`;
}

/** The Pro plan page: /es/pro/, /en/pro/, /pt/pro/, /fr/pro/. */
export function proPath(locale: Locale): string {
  return `${pathFor(locale)}${strings(locale).proPath}/`;
}

/** The tutorials section: /tutoriales/, /en/tutorials/, /pt/tutoriais/, /fr/tutoriels/ (plus a slug for one tutorial). */
export function tutorialsPath(locale: Locale, slug?: string): string {
  const base = `${pathFor(locale)}${strings(locale).tutorialsPath}/`;
  return slug ? `${base}${slug}/` : base;
}
