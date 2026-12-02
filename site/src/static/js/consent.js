// Supabase Auth sends people who are connecting an AI agent here (the site URL plus the OAuth
// server's authorization path). Approving happens in the web app, where they're signed in.

const APP = 'https://app.episodic.aroncreates.com';

/** The web app's consent screen for this request, or null when the address carries no request. */
export function consentUrl(search) {
  const id = new URLSearchParams(search).get('authorization_id');
  if (!id || !/^[\w-]{1,200}$/.test(id)) return null;
  return `${APP}/oauth/consent?authorization_id=${encodeURIComponent(id)}`;
}

if (typeof location !== 'undefined') {
  const target = consentUrl(location.search);
  if (target) {
    document.querySelector('[data-continue]')?.setAttribute('href', target);
    location.replace(target);
  } else {
    document.querySelector('[data-result="ready"]')?.setAttribute('hidden', '');
    document.querySelector('[data-result="none"]')?.removeAttribute('hidden');
  }
}
