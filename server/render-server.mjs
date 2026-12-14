// Optional local render server for the Accessibility Checker.
//
// Why this exists: a browser-only Angular app cannot reliably fetch and
// render other people's SPAs (CORS + JavaScript rendering). This tiny
// server loads the target in headless Chromium via Playwright, waits for
// the app to render, and returns the final HTML to the checker.
//
// Run:
//   cd server
//   npm install
//   npx playwright install chromium   # one-time browser download
//   npm start                          # http://localhost:4300
//
// Then run the Angular app as usual (`npm start` in the project root).
// environment.ts already points proxyUrl at this server; if it is not
// running, the app falls back to Microlink, then direct fetch.
//
// Safety: binds to 127.0.0.1 only, CORS is limited to the Angular dev
// server, and private/local addresses are refused. Do not deploy this
// as-is to the public internet — a public version needs authentication,
// rate limiting, and proper SSRF protection (including DNS checks).

import { createServer } from 'node:http';
import { chromium } from 'playwright';

const PORT = Number(process.env.PORT || 4300);
const HOST = '127.0.0.1';
const ALLOWED_ORIGINS = new Set([
  'http://localhost:4200',
  'http://127.0.0.1:4200',
]);
const MAX_HTML_BYTES = 5_000_000;

let browserPromise = null;
function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({ headless: true }).catch((err) => {
      browserPromise = null;
      throw err;
    });
  }
  return browserPromise;
}

function isPrivateHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  // IPv4 private / loopback / link-local ranges.
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  // IPv6 loopback / unique-local / link-local.
  return host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
}

function sendJson(res, status, body, origin) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
  });
  res.end(payload);
}

async function renderPage(target) {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    userAgent:
      'Mozilla/5.0 (compatible; AccessibilityChecker/0.1; +local audit tool)',
  });
  try {
    const page = await context.newPage();
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    // SPAs often keep polling, so networkidle may never fire — treat it
    // as a best-effort wait, then give the framework a beat to paint.
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    await page.waitForTimeout(500);
    const html = await page.content();
    if (Buffer.byteLength(html) > MAX_HTML_BYTES) {
      throw new Error('Rendered page is too large to audit (over 5 MB of HTML).');
    }
    return html;
  } finally {
    await context.close().catch(() => {});
  }
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  const corsOrigin = origin && ALLOWED_ORIGINS.has(origin) ? origin : undefined;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...(corsOrigin ? { 'Access-Control-Allow-Origin': corsOrigin } : {}),
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (url.pathname === '/health') {
    sendJson(res, 200, { ok: true, service: 'accessibility-checker-render-server' }, corsOrigin);
    return;
  }

  if (url.pathname !== '/render' || req.method !== 'GET') {
    sendJson(res, 404, { error: 'Use GET /render?url=<encoded target> or GET /health.' }, corsOrigin);
    return;
  }

  const rawTarget = url.searchParams.get('url');
  if (!rawTarget) {
    sendJson(res, 400, { error: 'Missing ?url= parameter.' }, corsOrigin);
    return;
  }

  let target;
  try {
    target = new URL(rawTarget);
  } catch {
    sendJson(res, 400, { error: 'That does not look like a valid URL.' }, corsOrigin);
    return;
  }
  if (!['http:', 'https:'].includes(target.protocol) || isPrivateHostname(target.hostname)) {
    sendJson(res, 400, { error: 'Only public http(s) pages can be rendered.' }, corsOrigin);
    return;
  }

  try {
    const html = await renderPage(target.toString());
    sendJson(res, 200, { html, url: target.toString() }, corsOrigin);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Rendering failed.';
    const hint = /Executable doesn't exist|playwright install/i.test(message)
      ? ' Run: npx playwright install chromium (inside the server folder).'
      : '';
    sendJson(res, 502, { error: `${message}${hint}` }, corsOrigin);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Render server listening on http://${HOST}:${PORT}`);
  console.log('Health check: /health   Render: /render?url=<encoded target>');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    server.close();
    if (browserPromise) {
      const browser = await browserPromise.catch(() => null);
      await browser?.close().catch(() => {});
    }
    process.exit(0);
  });
}
