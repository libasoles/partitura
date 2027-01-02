// Envío del enlace de acceso (magic link). El proveedor está detrás de `MailSender`, así el resto del Worker no sabe
// si el correo sale por Cloudflare Email Service (binding `EMAIL`) o, en desarrollo, queda guardado para las pruebas.

export type Lang = 'es' | 'en' | 'pt' | 'fr';

export interface MagicLinkMail {
  to: string;
  url: string;
  lang: Lang;
}

export interface MailSender {
  send(mail: MagicLinkMail): Promise<void>;
}

/** Lo mínimo del binding `send_email` que se usa (Email Service). */
export interface SendEmailBinding {
  send(message: { to: string; from: string | { email: string; name: string }; subject: string; html?: string; text?: string }): Promise<unknown>;
}

const LANGS: Lang[] = ['es', 'en', 'pt', 'fr'];

/**
 * El idioma del correo: el que manda el cliente (`metadata.lang`), si no el de la página a la que vuelve el enlace
 * (`/en/...`), si no `Accept-Language`; por defecto español.
 */
export function pickLang(explicit: unknown, callbackURL: unknown, acceptLanguage: string | null): Lang {
  if (typeof explicit === 'string' && LANGS.includes(explicit as Lang)) return explicit as Lang;
  if (typeof callbackURL === 'string') {
    const path = callbackURL.replace(/^https?:\/\/[^/]+/, '');
    const match = /^\/(es|en|pt|fr)(\/|$)/.exec(path);
    if (match) return match[1] as Lang;
  }
  for (const part of (acceptLanguage || '').split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (LANGS.includes(code as Lang)) return code as Lang;
  }
  return 'es';
}

const TEXTS: Record<Lang, { subject: string; intro: string; button: string; ignore: string }> = {
  es: {
    subject: 'Tu enlace para entrar a Partitura',
    intro: 'Hacé clic en el botón para entrar a tu cuenta de Partitura. El enlace vence en 15 minutos y sirve una sola vez.',
    button: 'Entrar a Partitura',
    ignore: 'Si no lo pediste, ignorá este correo: nadie puede entrar sin el enlace.',
  },
  en: {
    subject: 'Your Partitura sign-in link',
    intro: 'Click the button to sign in to your Partitura account. The link expires in 15 minutes and works only once.',
    button: 'Sign in to Partitura',
    ignore: "If you didn't request it, ignore this email: nobody can sign in without the link.",
  },
  pt: {
    subject: 'Seu link para entrar no Partitura',
    intro: 'Clique no botão para entrar na sua conta do Partitura. O link expira em 15 minutos e funciona uma única vez.',
    button: 'Entrar no Partitura',
    ignore: 'Se você não pediu, ignore este e-mail: ninguém consegue entrar sem o link.',
  },
  fr: {
    subject: 'Votre lien de connexion à Partitura',
    intro: 'Cliquez sur le bouton pour vous connecter à votre compte Partitura. Le lien expire dans 15 minutes et ne fonctionne qu’une seule fois.',
    button: 'Se connecter à Partitura',
    ignore: 'Si vous n’avez rien demandé, ignorez cet e-mail : personne ne peut se connecter sans le lien.',
  },
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function magicLinkMessage({ url, lang }: { url: string; lang: Lang }) {
  const t = TEXTS[lang];
  const href = escapeHtml(url);
  const html = `<!doctype html><html lang="${lang}"><body style="font-family:system-ui,sans-serif;color:#111;max-width:32rem;margin:auto;padding:1.5rem">
<p>${escapeHtml(t.intro)}</p>
<p><a href="${href}" style="display:inline-block;background:#111;color:#fff;padding:.7rem 1.2rem;border-radius:.4rem;text-decoration:none">${escapeHtml(t.button)}</a></p>
<p style="font-size:.85rem;color:#555;word-break:break-all">${href}</p>
<p style="font-size:.85rem;color:#555">${escapeHtml(t.ignore)}</p>
</body></html>`;
  const text = `${t.intro}\n\n${url}\n\n${t.ignore}\n`;
  return { subject: t.subject, html, text };
}

/** Cloudflare Email Service: el remitente debe pertenecer a un dominio dado de alta en Email Service. */
export function emailServiceSender(binding: SendEmailBinding, from: string): MailSender {
  return {
    async send(mail) {
      const { subject, html, text } = magicLinkMessage(mail);
      await binding.send({ to: mail.to, from: { email: from, name: 'Partitura' }, subject, html, text });
    },
  };
}

/** Brevo (API HTTP transaccional): `BREVO_API_KEY` es un secret del Worker; el remitente, de un dominio autenticado en Brevo. */
export function brevoSender(apiKey: string, from: string, fetcher: typeof fetch = fetch): MailSender {
  return {
    async send(mail) {
      const { subject, html, text } = magicLinkMessage(mail);
      const response = await fetcher('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: from, name: 'Partitura' }, to: [{ email: mail.to }], subject, htmlContent: html, textContent: text, tags: ['magic-link'] }),
      });
      if (!response.ok) throw Object.assign(new Error(`brevo ${response.status}: ${(await response.text()).slice(0, 200)}`), { code: 'E_BREVO' });
    },
  };
}

/** Solo desarrollo (`DEV_MAGIC_LINKS=1`): no envía nada, guarda el enlace para `/api/dev/last-magic-link`. */
export function devSender(db: D1Database): MailSender {
  return {
    async send(mail) {
      await ensureDevTable(db);
      await db.prepare('INSERT INTO dev_magic_links (email, url, at) VALUES (?, ?, ?)').bind(mail.to.toLowerCase(), mail.url, Date.now()).run();
    },
  };
}

async function ensureDevTable(db: D1Database) {
  await db.prepare('CREATE TABLE IF NOT EXISTS dev_magic_links (email TEXT NOT NULL, url TEXT NOT NULL, at INTEGER NOT NULL)').run();
}

export async function lastDevMagicLink(db: D1Database, email: string | null) {
  await ensureDevTable(db);
  const row = email
    ? await db.prepare('SELECT email, url, at FROM dev_magic_links WHERE email = ? ORDER BY rowid DESC LIMIT 1').bind(email.toLowerCase()).first()
    : await db.prepare('SELECT email, url, at FROM dev_magic_links ORDER BY rowid DESC LIMIT 1').first();
  return row || null;
}
