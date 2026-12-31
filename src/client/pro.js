// `pa=1` is a readable cookie the Worker sets next to the HttpOnly session: it tells the page there is a session
// without asking the API, so anonymous visitors never call it.
export const hasSessionCookie = () => /(?:^|;\s*)pa=1(?:;|$)/.test(document.cookie);

// Promotion: every signed-in user is Pro (there is no charge). `enablePro` is for the internal debugger, which has no
// accounts.
let forced = false;
export const enablePro = () => { forced = true; };
export const isPro = () => forced || hasSessionCookie();

// Pro used to be `?pro` (and `#pro` before that) in the address: old links lose the mark, the rest stays (`#import=…`).
export function dropProParam() {
  const url = new URL(location.href);
  const parts = url.hash.replace(/^#/, '').split('&').filter(Boolean);
  if (!url.searchParams.has('pro') && !parts.includes('pro')) return;
  url.searchParams.delete('pro');
  url.hash = parts.filter((part) => part !== 'pro').join('&');
  window.history.replaceState(window.history.state, '', url.href);
}
