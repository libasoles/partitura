// A shared link (`/<locale>/s/?id=<token>`, SharedScorePage.astro): anyone who has it reads and plays the score, at any
// width and with no session. A removed link and a made-up one look the same.
import { viewScore } from './score-viewer.js';

async function read(token) {
  const response = await fetch(`/api/shared/${encodeURIComponent(token)}`, { credentials: 'omit', cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`shared ${response.status}`);
  return (await response.json()).score;
}

export async function openSharedScore({ bindActions }) {
  const root = document.getElementById('sharedScore');
  const fail = (text, canRetry) => {
    document.documentElement.classList.add('shared-unavailable');
    root.querySelector('.shared-score__message').textContent = text;
    const retry = root.querySelector('.shared-score__retry');
    retry.hidden = !canRetry;
    retry.onclick = () => location.reload();
  };
  let score;
  try {
    const token = new URLSearchParams(location.search).get('id');
    score = token ? await read(token) : null;
  } catch (error) {
    console.error(error);
    return fail(root.dataset.error, true);
  }
  if (!score) return fail(root.dataset.missing, false);
  const title = String(score.title || '').trim();
  if (title) {
    document.title = `${title} | ${root.dataset.site}`;
    root.querySelector('h1').textContent = title;
  }
  await viewScore({ id: 'shared', score, bindActions });
  if (window.gtag) window.gtag('event', 'shared_score_view');
}
