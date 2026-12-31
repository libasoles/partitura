// Pro comes with a session (src/client/pro.js). The readable `pa` cookie is enough for the editor to turn it on; with
// the API out of reach it keeps the local store, so these tests need no account.
export async function asPro(page) {
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"unavailable"}' }));
  await page.addInitScript(() => { document.cookie = 'pa=1; path=/'; });
}

// Signs out for the next page loads (init scripts run in order, so this one wins until asPro is called again).
export async function asAnonymous(page) {
  await page.addInitScript(() => { document.cookie = 'pa=; path=/; max-age=0'; });
}
