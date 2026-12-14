# Accessibility Checker (Angular)

An accessibility checker for any website — static sites and single-page
applications (SPAs) — built as a modern Angular 22 app with standalone
components and TypeScript.

Paste a URL (or paste HTML / an Angular template) and get:

- A 0–100 score and passed/total check counts
- 38 WCAG 2.2-mapped automated rules in 9 categories (Document, Headings,
  Images, Forms, Links & buttons, Keyboard & focus, ARIA, Colour contrast,
  Structure & media), matching the in-app Space: page title, `lang`,
  zoom-disabling viewport, meta refresh, skip link, heading structure,
  image alt text and quality, SVG names, form labels (placeholder-only
  counted separately), autocomplete, fieldset/legend groups, button/link
  names, generic link text, new-tab warnings, interactive nesting,
  clickable divs, positive tabindex, focus outlines, duplicate ids,
  unknown ARIA attributes/roles, broken ARIA references, aria-hidden
  focusables, role="img" labels, iframe titles, landmarks, table headers,
  list structure, video captions, autoplay, and colour contrast with real
  ratios (inline styles and stylesheet rules that declare colour +
  background together)
- Issues grouped by rule type with a ×count and expand/collapse, sorted by
  severity then count; report shows inspected element counts
- Paste HTML mode has the optional "Name for this check" field
- Every issue explained in plain English, with the offending element as
  evidence and copyable **HTML** and **Angular** fixes (tabbed)
- Severity filters (critical / serious / warning) plus a category filter, matching the in-app Accessibility Checker Space
- No AI features and no API keys: every check is a deterministic rule that runs locally in your browser
- An interactive manual-checks checklist (7 items, with progress) for what automation cannot verify
- Copy / download the full report as Markdown
- Past audits saved in `localStorage` (re-open, re-run, or delete with confirmation; older moderate/minor severities are mapped to warning on load)
- Framework detection (Angular / React / Vue / Svelte) from the markup

The UI is a visual port of the in-app Accessibility Checker Space:
GOV.UK-style palette (`#f3f2f1` background, `#1d70b8` accent, `#ffdd00`
focus), Atkinson Hyperlegible + IBM Plex Mono, automatic dark mode (follows your OS), score ring
with grade, and matching standalone components (`app-audit-form`,
`app-score-ring`, `app-issue-card`, `app-manual-checks`, `app-history-list`).
Every component is split into separate `.ts`, `.html` and `.scss` files
(`templateUrl` / `styleUrl`); global styles live in `src/styles.scss`.

## Run it

Requires Node.js 20.19+ / 22.12+ / 24+ (Angular 22 requirement; 22 LTS or newer recommended).

```bash
npm install
npm start          # ng serve -> http://localhost:4200
```

Production build:

```bash
npm run build      # output in dist/accessibility-checker
```

## Optional: local render server (best for SPAs)

The download includes a tiny Playwright server in `server/` that loads
pages in headless Chromium and returns the rendered HTML, so SPA audits
do not rely on Microlink's free tier. It is optional — without it, the
app falls back to Microlink automatically.

```bash
cd server
npm install
npx playwright install chromium   # one-time browser download
npm start                          # http://localhost:4300
```

Leave that running, then set `proxyUrl` in
`src/environments/environment.ts` to `'http://localhost:4300/render'`
(it is empty by default, so the app uses Microlink out of the box with
no failed localhost request in the console), and start the Angular app
in a second terminal (`npm start` in the project root). The server binds
to localhost only and refuses private/local addresses; do not deploy it
publicly as-is (a public version needs auth, rate limits and full SSRF
protection).

## How pages are fetched (important limitations)

A browser-only app cannot freely fetch and render other websites:

1. **Your own proxy (best, recommended for SPAs)** — the included
   `server/` folder is exactly this; enable it by setting `proxyUrl` in
   `src/environments/environment.ts` to `'http://localhost:4300/render'`
   (empty by default). Or point
   `proxyUrl` at any backend you control that loads
   the target in a real headless browser (Playwright/Puppeteer), waits for
   Angular/React/Vue to render, and returns the final HTML:
   `GET {proxyUrl}?url=<encoded target>` → HTML, or JSON `{ "html": "…" }`.
   This is the only approach that reliably audits SPAs, and the only one
   that can handle login-walled pages (with your own server-side session).

2. **Microlink (default)** — when `proxyUrl` is empty, the app asks the
   public [Microlink API](https://microlink.io) to extract the page HTML.
   Microlink renders server-side, so JS-rendered content is usually
   present. Limits: free-tier rate limits, very large pages may be
   truncated, and it cannot see anything behind a login.

3. **Direct fetch (fallback)** — if Microlink fails, the app fetches the
   URL directly. This only works when the target sends permissive CORS
   headers, and SPAs will look like empty shells (the initial HTML before
   JavaScript runs), so results will under-report.

**Paste HTML mode always works**: paste rendered HTML (in DevTools,
right-click `<html>` → Copy → Copy outerHTML) or a single Angular
template. This is the way to check localhost and internal apps.

Other honest limits vs. a full audit tool:

- Contrast is only calculated for inline styles; colours coming from
  stylesheets/classes need computed styles from a real rendered page
  (your proxy could return those, or extend `AuditService`).
- Automated checks catch roughly a third of WCAG issues. Keyboard,
  zoom, screen-reader and cognitive checks are listed in the app as
  manual checks — they still need a human.
- One page/view per audit; route crawling is not included.

## Project structure

```
server/
  render-server.mjs                    optional Playwright render proxy
  package.json                         its own deps (playwright only)
src/
  main.ts                              bootstrapApplication entry point
  index.html
  styles.scss                          global styles, focus-visible, reduced motion
  environments/environment.ts          proxy / Microlink config
  app/
    app.component.ts                   shell UI: URL + paste modes, results,
                                       filters, history, Markdown export
    models/audit.models.ts             AuditIssue / AuditResult / manual checks
    services/audit.service.ts          fetching + all WCAG checks + scoring
    services/fetch-html.utils.ts       fetch timeouts + Microlink parsing
    services/history.service.ts        localStorage audit history
    components/                        audit-form, score-ring, issue-card,
                                       manual-checks, history-list — each
                                       split into .ts + .html + .scss
```

## Extending it

- Add checks in `AuditService.auditHtml` — each check calls `check(passed)`
  and `add({...})` with severity, WCAG reference, evidence and fixes.
- Swap the DOMParser analysis for axe-core if you want a maintained rules
  engine: run it against the rendered document your proxy returns.
- Add route crawling server-side in your proxy for whole-app audits.

## Licence

Yours to use and build on.
