// Better Auth sobre D1: Google (solo si están sus secrets) y enlace por email (plugin magic link). Se crea una
// instancia por pedido porque `env` y el origen (partitura.com.ar, www o localhost) cambian por pedido.
import { betterAuth } from 'better-auth';
import { magicLink } from 'better-auth/plugins/magic-link';
import { brevoSender, devSender, emailServiceSender, pickLang, type MailSender, type SendEmailBinding } from './email.ts';

export interface AuthEnv {
  DB: D1Database;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Binding `send_email` de Email Service y su remitente (dominio dado de alta en Email Service). */
  EMAIL?: SendEmailBinding;
  EMAIL_FROM?: string;
  BREVO_API_KEY?: string;
  /** Solo en desarrollo (.dev.vars): los enlaces se guardan en D1 en vez de enviarse. */
  DEV_MAGIC_LINKS?: string;
}

/** Orígenes de confianza además del propio del pedido (que siempre lo es: mismo origen). */
export const TRUSTED_ORIGINS = ['https://partitura.com.ar', 'https://www.partitura.com.ar'];

export const SESSION_SECONDS = 60 * 60 * 24 * 30;
export const MAGIC_LINK_SECONDS = 60 * 15;

export function isLocalOrigin(origin: string) {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export function trustedOrigins(requestOrigin: string) {
  return [...new Set([...TRUSTED_ORIGINS, requestOrigin])];
}

export const devLinks = (env: AuthEnv) => env.DEV_MAGIC_LINKS === '1';

/** Quién envía el enlace: en desarrollo se guarda; en producción, Brevo (con `BREVO_API_KEY`) o si no Email Service; sin ninguno, null (503). */
export function mailSender(env: AuthEnv): MailSender | null {
  if (devLinks(env)) return devSender(env.DB);
  if (env.BREVO_API_KEY && env.EMAIL_FROM) return brevoSender(env.BREVO_API_KEY, env.EMAIL_FROM);
  if (env.EMAIL && env.EMAIL_FROM) return emailServiceSender(env.EMAIL, env.EMAIL_FROM);
  return null;
}

export const hasGoogle = (env: AuthEnv) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** Estado de un pedido que el router lee después de Better Auth (p. ej. si el correo no pudo salir). */
export interface AuthRequestState {
  mailError?: unknown;
}

export function createAuth(env: AuthEnv, request: Request, state: AuthRequestState = {}) {
  const origin = new URL(request.url).origin;
  if (!env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set');
  const sender = mailSender(env);
  return betterAuth({
    appName: 'Partitura',
    baseURL: origin,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: trustedOrigins(origin),
    telemetry: { enabled: false },
    // El límite lo ponen los bindings de rate limit del Worker (index.ts): la memoria de un isolate no sirve.
    rateLimit: { enabled: false },
    session: { expiresIn: SESSION_SECONDS, updateAge: 60 * 60 * 24 },
    advanced: {
      useSecureCookies: origin.startsWith('https:'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/' },
    },
    socialProviders: hasGoogle(env)
      ? { google: { clientId: env.GOOGLE_CLIENT_ID as string, clientSecret: env.GOOGLE_CLIENT_SECRET as string, prompt: 'select_account', disableImplicitSignUp: true } }
      : {},
    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_SECONDS,
        storeToken: 'hashed',
        async sendMagicLink({ email, url, metadata }, ctx) {
          const body = (ctx && (ctx as { body?: Record<string, unknown> }).body) || {};
          const lang = pickLang(metadata && metadata.lang, body.callbackURL, request.headers.get('Accept-Language'));
          try {
            if (!sender) throw new Error('email_unavailable');
            await sender.send({ to: email, url, lang });
          } catch (error) {
            // No se propaga: Better Auth respondería 500. El router lo convierte en 503.
            console.error('magic link email failed', error instanceof Error ? error.message : error);
            state.mailError = error;
          }
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

// --- Cookie `pa` (no HttpOnly): le dice al cliente que hay sesión sin llamar a la API. ---

export const PRESENCE_COOKIE = 'pa';

export function presenceCookie(maxAge: number, secure: boolean) {
  return `${PRESENCE_COOKIE}=${maxAge > 0 ? '1' : ''}; Path=/; Max-Age=${Math.max(0, Math.floor(maxAge))}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/**
 * Si la respuesta crea, renueva o borra la cookie de sesión de Better Auth, agrega la de presencia `pa` en
 * consecuencia (misma duración). Así cubre el magic link, el callback de Google, la renovación y el sign-out.
 */
export function withPresenceCookie(response: Response, secure: boolean): Response {
  const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const session = cookies.find((cookie) => /^(__Secure-)?[\w.-]*session_token=/.test(cookie));
  if (!session) return response;
  const value = session.slice(session.indexOf('=') + 1).split(';')[0];
  const maxAge = /;\s*max-age=(-?\d+)/i.exec(session);
  const expires = /;\s*expires=([^;]+)/i.exec(session);
  const cleared = !value || (maxAge && Number(maxAge[1]) <= 0) || (expires && Date.parse(expires[1]) <= Date.now());
  const seconds = cleared ? 0 : maxAge ? Number(maxAge[1]) : SESSION_SECONDS;
  const out = new Response(response.body, response);
  out.headers.append('Set-Cookie', presenceCookie(seconds, secure));
  return out;
}
