// Worker de partitura.com.ar: sirve el sitio estático (dist/, vía el binding ASSETS) y reserva /api/* para la API
// de cuentas y partituras en la nube. Solo /api/* pasa por acá antes que los assets (runWorkerFirst en
// cloudflare.config.ts); el resto lo resuelven los assets directamente, con _headers, _redirects y 404.html.

interface Env {
  ASSETS: Fetcher;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
