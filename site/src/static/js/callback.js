import { authResult } from './auth-result.js';

const result = authResult(location.search, location.hash);

// The address can carry a one-time code or session tokens. Keep them out of history and bookmarks.
if (location.search || location.hash) history.replaceState(null, '', location.pathname);

for (const section of document.querySelectorAll('[data-result]')) {
  section.hidden = section.dataset.result !== result;
}
const heading = document.querySelector(`[data-result="${result}"] h1`);
if (heading) document.title = `${heading.textContent} · Episodic`;
