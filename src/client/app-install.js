// «Instalar app» on the list of scores of a signed-in phone (phone-account.js). Adding the manifest here is what makes
// the site installable, so nobody signed out is offered it. Android opens its own dialog; iOS has no such API, so the
// button shows how to do it from the Share menu.
import { isInstalledApp } from './phone.js';

export function offerInstall(root) {
  if (isInstalledApp()) return;
  const button = root.querySelector('.mobile-library__install');
  const help = root.querySelector('.mobile-library__install-help');
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event;
    button.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    button.hidden = true;
    if (window.gtag) window.gtag('event', 'app_install');
  });
  document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: root.dataset.manifest }));

  // `navigator.standalone` only exists on Apple's browsers; with touch, an iPhone or iPad.
  const ios = 'standalone' in navigator && navigator.maxTouchPoints > 1;
  if (ios) {
    button.hidden = false;
    button.setAttribute('aria-expanded', 'false');
  }
  button.addEventListener('click', async () => {
    if (prompt) {
      const event = prompt;
      prompt = null; // each event can be used once; the browser sends another if it is dismissed
      button.hidden = true;
      await event.prompt();
    } else if (ios) {
      help.hidden = !help.hidden;
      button.setAttribute('aria-expanded', String(!help.hidden));
    }
  });
}
