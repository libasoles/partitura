// Las funciones Pro se activan con ?pro en la URL (por ahora no hay cobro).
export const isPro = () => new URLSearchParams(location.search).has('pro');

// URLSearchParams serializa la marca como `pro=`: se escribe `pro`, sin el igual.
export const tidyProParam = (href) => String(href).replace(/([?&])pro=(?=[&#]|$)/, '$1pro');

// Los enlaces viejos usaban #pro: se pasa al query, conservando el resto del fragmento (p. ej. #import=…).
export function migrateProHash() {
  const parts = location.hash.replace(/^#/, '').split('&').filter(Boolean);
  if (!parts.includes('pro')) return;
  const url = new URL(location.href);
  if (!url.searchParams.has('pro')) url.searchParams.set('pro', '');
  url.hash = parts.filter((part) => part !== 'pro').join('&');
  window.history.replaceState(window.history.state, '', tidyProParam(url.href));
}
