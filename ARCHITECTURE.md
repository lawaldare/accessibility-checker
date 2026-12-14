# Architecture: how the codebase fits together

One idea runs through the whole app: **get the rendered HTML, parse it
locally, run 38 rules against the DOM, show the report.** No backend, no
AI, no database. Standalone Angular 22 components, signals for state, one
injectable service running the checks, Microlink only for fetching
rendered HTML, history in `localStorage` — nothing leaves the browser
except the URL being audited.

## The flow

1. A URL is typed into the form and **Run audit** is clicked.
2. `AppComponent.auditUrl()` sets `loading` to true and calls
   `AuditService.fetchHtml(url)`.
3. `fetchHtml` tries, in order: your own render server (if `proxyUrl` is
   set) → Microlink (keyless `api.microlink.io`, or `pro.microlink.io`
   with an `x-api-key` header when a key is configured) → direct fetch as
   a last resort. Every attempt has a timeout, so the UI can never hang
   waiting on a stalled request.
4. The HTML comes back and `AuditService.auditHtml()` parses it with
   `DOMParser` and runs all 38 checks against that document, collecting
   issues, passed checks, element stats and a score.
5. The result lands in a signal, `HistoryService` saves it to
   `localStorage`, `loading` flips off, and the report renders.
6. Paste HTML mode skips fetching entirely: pasted markup goes straight
   into `auditHtml()`. A fragment (e.g. an Angular template with no
   `<html>` tag) is wrapped in a minimal document first, and
   document-level checks (title, `lang`, viewport) are skipped for it.

## Services (`src/app/services/`)

**`audit.service.ts`** — the heart of the app (~880 lines). Three public
methods:

- `fetchHtml(url)` — the fetching chain above. Reads
  `src/environments/environment.ts` to decide where to go and whether to
  send the Microlink key.
- `auditHtml(html, source, via)` — the 38 hand-written WCAG 2.2 rules.
  Each rule calls `check(passed, label)` or `add(issue)` with a severity
  (critical / serious / warning), WCAG criterion, plain-English
  description, the offending element as evidence, and both an HTML and an
  Angular fix. Scoring is weighted (critical −10, serious −6, warning −2)
  but capped per rule type, so 86 instances of one warning cannot sink a
  score on their own. It also detects the framework (Angular / React /
  Vue / Svelte) from the markup and counts elements, headings, images,
  links, buttons and form fields. Helper functions compute an element's
  accessible name (aria-label → aria-labelledby → text), truncate evidence
  snippets, and do the colour parsing + relative-luminance maths for the
  contrast rule; `KNOWN_ARIA` / `KNOWN_ROLES` sets catch typos like
  `aria-lable` and invalid roles.
- `toMarkdown(result)` — renders a report as Markdown for copy/download.

**`fetch-html.utils.ts`** — fetch plumbing. `fetchWithTimeout()` wraps
`fetch` with an `AbortController` so no request can stall the UI.
`extractMicrolinkHtml()` digs the HTML out of Microlink's JSON whatever
shape it arrives in; `microlinkErrorMessage()` turns failures (e.g. a 429
rate limit) into a readable message instead of silence.

**`history.service.ts`** — saves the last 30 audits to `localStorage`
(newest first) for the Past audits list. Best-effort: if storage is full
or blocked it fails silently rather than breaking the audit. Older
moderate/minor severities are mapped to warning on load.

## Data model (`src/app/models/audit.models.ts`)

TypeScript interfaces only: `AuditIssue` (one problem — rule, severity,
WCAG reference, evidence, HTML + Angular fixes), `AuditResult` (one whole
report — score, issues, passed checks, stats, how the HTML was fetched),
`categoryForRule()` mapping each rule ID to a category (Document,
Headings, Images, Forms, Links & buttons, Keyboard & focus, ARIA, Colour
contrast, Structure & media) for the filter dropdown, and the 7
`MANUAL_CHECKS` automation cannot do (keyboard-only, screen reader, 400%
zoom, …).

## Components (`src/app/components/`, each split `.ts` / `.html` / `.scss`)

All component state is **signals**. Angular 22 is zoneless by default, so
plain fields mutated after an `await` never trigger change detection —
signals (plus template event handlers) are what drive rendering, and
zone.js is not included at all.

- **`app.component`** — the conductor. Holds app state (`loading`,
  `result`, `history`, filters) as signals, wires form events to the
  service, groups issues by rule type with `computed()`, and renders the
  report or the "What gets checked" intro. It does no checking itself.
- **`audit-form`** — URL/Paste toggle, input, example chips, validation.
  Fetches nothing; emits `auditUrl` / `auditPaste` / `validationError`
  events upward and receives `loading` / `error` as inputs.
- **`score-ring`** — pure presentation: score in, SVG ring + grade (A–E)
  and colour out.
- **`issue-card`** — one grouped issue type: severity badge, ×count,
  expandable evidence snippets, HTML/Angular fix tabs with copy button.
  `open`, `tab` and `copied` are local signals.
- **`manual-checks`** — the 7 tick-boxes with a live "x of 7 done".
- **`history-list`** — Past audits: score circles, re-run, delete with
  confirmation; emits events to the parent.

## Configuration and the rest

- **`src/environments/environment.ts`** — `proxyUrl`, Microlink endpoints
  and the optional `microlinkApiKey` slot (see the key warning above).
- **`src/main.ts`** — `bootstrapApplication(AppComponent)`, deliberately
  bare: zoneless, no providers needed.
- **`src/styles.scss`** — global design tokens (colours, radius, dark-mode
  variables); component SCSS handles only its own layout. Single-column
  grids use `minmax(0, 1fr)` so long evidence snippets scroll inside
  their box instead of stretching the page.
- **`server/render-server.mjs`** — optional Playwright render proxy (see
  above). The route for internal/login-walled pages and team deployment.
- Dependencies are Angular itself, RxJS and tslib — no UI library, no CSS
  framework — so the production bundle is ~289 kB (~78 kB transferred).
