// Manifest of the installable phone app, one per language. No page links it in its HTML: phone-account.js adds it once
// there is a session, so only a signed-in phone is offered the installation.
import type { APIRoute } from 'astro';
import { locales, pathFor, strings, type Locale } from '../i18n';

export const getStaticPaths = () => locales.map((locale) => ({ params: { locale } }));

export const GET: APIRoute = ({ params }) => {
  const locale = params.locale as Locale;
  const s = strings(locale);
  return new Response(JSON.stringify({
    id: pathFor(locale),
    name: s.ui.siteName,
    short_name: s.ui.siteName,
    lang: s.htmlLang,
    start_url: pathFor(locale),
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [192, 512].flatMap((size) => ['any', 'maskable'].map((purpose) => ({ src: `/app-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose }))),
  }), { headers: { 'Content-Type': 'application/manifest+json' } });
};
