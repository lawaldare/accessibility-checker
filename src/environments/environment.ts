/**
 * Runtime configuration. No secrets belong here — anything in this file
 * ships to the browser.
 *
 * Fetching external pages from a browser app is limited by CORS, and a
 * plain fetch only returns the initial HTML shell of a SPA (before
 * Angular/React/Vue renders). Options, in order of fidelity:
 *
 * 1. proxyUrl: your own backend that loads the page in a real headless
 *    browser (e.g. Playwright/Puppeteer), waits for rendering, and
 *    returns the final HTML. Expected contract:
 *      GET {proxyUrl}?url=<encoded target>
 *      -> 200, body = rendered HTML (text/html or JSON { "html": "..." })
 *    This is the only approach that reliably audits SPAs and
 *    login-walled apps (with your own session handling server-side).
 *
 * 2. Microlink (default when proxyUrl is empty): Microlink is asked
 *    to extract the page HTML. It renders pages server-side, so
 *    JS-rendered content is usually present, but extraction can be
 *    truncated on very large pages, and it cannot see pages behind
 *    a login. Without a key it uses https://api.microlink.io
 *    (5 requests/day). With a free key (dashboard.microlink.io)
 *    pasted into microlinkApiKey below, requests go to
 *    https://pro.microlink.io with an x-api-key header instead
 *    (25 requests/day; cached responses don't count). NOTE: the key
 *    ships in the browser bundle — fine for local/personal use, but
 *    do not commit it to a public repo or deploy it publicly.
 *
 * 3. Direct fetch fallback: if Microlink fails, the app tries fetching
 *    the URL directly. This only works for sites that send permissive
 *    CORS headers, and SPAs will look like empty shells.
 *
 * Paste HTML mode always works offline: paste rendered HTML (e.g. from
 * DevTools "Copy outerHTML" on <html>) or a single Angular template.
 *
 */
export const environment = {
  production: false,
  // Optional local render server (see server/ in this project). Empty by
  // default so the app goes straight to Microlink with no failed request
  // in the console. To use the local server, start it (cd server &&
  // npm install && npm start) and set this to
  // 'http://localhost:4300/render'.
  proxyUrl: '',
  microlinkApiUrl: 'https://api.microlink.io',
  // Optional free Microlink key from https://dashboard.microlink.io
  // Paste it between the quotes. When set, the app switches to the
  // pro.microlink.io endpoint and sends it as an x-api-key header,
  // raising the limit from 5 to 25 requests/day.
  microlinkApiKey: 'rpazce8fTk8kEeiUn4u4f6lW4s3pVcON57knhmyP',
  microlinkProApiUrl: 'https://pro.microlink.io',
};
