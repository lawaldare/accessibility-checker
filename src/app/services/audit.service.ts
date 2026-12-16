import { Injectable } from '@angular/core';
import { AuditIssue, AuditResult, Severity } from '../models/audit.models';
import { environment } from '../../environments/environment';
import {
  extractMicrolinkHtml,
  fetchWithTimeout,
  microlinkErrorMessage,
} from './fetch-html.utils';

const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 10,
  serious: 6,
  warning: 2,
};

const KNOWN_ARIA = new Set([
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-hidden',
  'aria-expanded',
  'aria-controls',
  'aria-current',
  'aria-live',
  'aria-atomic',
  'aria-busy',
  'aria-checked',
  'aria-disabled',
  'aria-haspopup',
  'aria-invalid',
  'aria-pressed',
  'aria-readonly',
  'aria-required',
  'aria-selected',
  'aria-sort',
  'aria-valuemax',
  'aria-valuemin',
  'aria-valuenow',
  'aria-valuetext',
  'aria-modal',
  'aria-orientation',
  'aria-placeholder',
  'aria-posinset',
  'aria-setsize',
  'aria-level',
  'aria-multiline',
  'aria-multiselectable',
  'aria-owns',
  'aria-activedescendant',
  'aria-autocomplete',
  'aria-colcount',
  'aria-colindex',
  'aria-colspan',
  'aria-rowcount',
  'aria-rowindex',
  'aria-rowspan',
  'aria-keyshortcuts',
  'aria-roledescription',
  'aria-details',
  'aria-errormessage',
  'aria-flowto',
  'aria-relevant',
]);

const KNOWN_ROLES = new Set([
  'alert',
  'alertdialog',
  'application',
  'article',
  'banner',
  'button',
  'cell',
  'checkbox',
  'columnheader',
  'combobox',
  'complementary',
  'contentinfo',
  'definition',
  'dialog',
  'directory',
  'document',
  'feed',
  'figure',
  'form',
  'grid',
  'gridcell',
  'group',
  'heading',
  'img',
  'link',
  'list',
  'listbox',
  'listitem',
  'log',
  'main',
  'marquee',
  'math',
  'menu',
  'menubar',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'navigation',
  'none',
  'note',
  'option',
  'presentation',
  'progressbar',
  'radio',
  'radiogroup',
  'region',
  'row',
  'rowgroup',
  'rowheader',
  'scrollbar',
  'search',
  'searchbox',
  'separator',
  'slider',
  'spinbutton',
  'status',
  'switch',
  'tab',
  'table',
  'tablist',
  'tabpanel',
  'term',
  'textbox',
  'timer',
  'toolbar',
  'tooltip',
  'tree',
  'treegrid',
  'treeitem',
]);

let uid = 0;
function nextId(): string {
  uid += 1;
  return `issue-${Date.now()}-${uid}`;
}

function snippet(el: Element): string {
  const html = el.outerHTML.replace(/\s+/g, ' ').trim();
  return html.length > 240 ? `${html.slice(0, 240)}…` : html;
}

function accessibleName(el: Element, doc: Document): string {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() ?? '')
      .join(' ')
      .trim();
    if (text) return text;
  }
  const title = el.getAttribute('title')?.trim();
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text || title || '';
}

/** Parse a CSS colour (#rgb, #rrggbb, rgb(), rgba(), a few names) to [r,g,b]. */
function parseColor(value: string): [number, number, number] | null {
  const v = value.trim().toLowerCase();
  const named: Record<string, [number, number, number]> = {
    white: [255, 255, 255],
    black: [0, 0, 0],
    red: [255, 0, 0],
    green: [0, 128, 0],
    blue: [0, 0, 255],
    gray: [128, 128, 128],
    grey: [128, 128, 128],
    silver: [192, 192, 192],
    yellow: [255, 255, 0],
  };
  if (named[v]) return named[v];
  const hex = v.match(/^#([0-9a-f]{3,8})$/);
  if (hex && [3, 4, 6, 8].includes(hex[1].length)) {
    let h = hex[1];
    if (h.length <= 4) h = h.split('').map((c) => c + c).join('');
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgb = v.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  const hsl = v.match(
    /^hsla?\(\s*(\d+(?:\.\d+)?)(?:deg)?[,\s]+(\d+(?:\.\d+)?)%[,\s]+(\d+(?:\.\d+)?)%/,
  );
  if (hsl) {
    const h = (Number(hsl[1]) % 360) / 360;
    const s = Number(hsl[2]) / 100;
    const l = Number(hsl[3]) / 100;
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const a = s * Math.min(l, 1 - l);
      return Math.round(
        255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))),
      );
    };
    return [f(0), f(8), f(4)];
  }
  return null;
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

@Injectable({ providedIn: 'root' })
export class AuditService {
  /**
   * Fetch a page's HTML. Tries, in order: configured proxy (best for
   * SPAs), Microlink extraction (renders server-side), direct fetch
   * (CORS permitting). See src/environments/environment.ts.
   *
   * Every attempt has a hard timeout and every failure is collected,
   * so this always settles — the UI can never sit on "Running audit…"
   * forever. In particular, a Microlink 200 whose JSON contains no
   * usable HTML is reported as an error instead of silently falling
   * through to a direct fetch that CORS will almost certainly block.
   */
  async fetchHtml(url: string): Promise<{ html: string; via: string }> {
    const target = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const failures: string[] = [];
    const describe = (err: unknown): string =>
      err instanceof Error ? err.message : String(err);

    if (environment.proxyUrl) {
      try {
        const { status, body } = await fetchWithTimeout(
          `${environment.proxyUrl}?url=${encodeURIComponent(target)}`,
          10_000,
          'Local render server',
          async (res) => ({ status: res.status, body: await res.text() }),
        );
        if (status >= 200 && status < 300) {
          try {
            const html =
              extractMicrolinkHtml(JSON.parse(body) as unknown) ??
              (JSON.parse(body) as { html?: string }).html ??
              null;
            if (html && html.length > 100) return { html, via: 'proxy' };
          } catch {
            /* body is raw HTML, handled below */
          }
          if (body.length > 100 && body.includes('<')) {
            return { html: body, via: 'proxy' };
          }
          failures.push('local render server returned no usable HTML');
        } else {
          failures.push(`local render server returned ${status}`);
        }
      } catch (err) {
        failures.push(describe(err));
      }
    }

    try {
      // Microlink's documented whole-document extraction:
      // data.html.attr=html with no selector returns the full rendered
      // document in data.html; prerender=true forces a real browser so
      // SPA content is present. (selector=html + attr=outerHTML can
      // answer 200 with no usable HTML for large pages.)
      const params = new URLSearchParams({
        url: target,
        meta: 'false',
        prerender: 'true',
        // Microlink caches responses for 24h by default; without this a
        // re-audit after fixing an issue returns the old page and the
        // same result. force bypasses the cache for a fresh render.
        force: 'true',
        // Heavy SPAs (e.g. EBI/PDBe pages) can still be rendering when
        // the default wait ends, returning an empty shell that then
        // scores misleadingly. Wait for the network to settle, plus a
        // short fixed pause for late client-side rendering.
        waitUntil: 'networkidle2',
        waitForTimeout: '2000',
        'data.html.attr': 'html',
      });
      // With a free Microlink key configured, keyed requests must go
      // to the pro endpoint with an x-api-key header (25 req/day);
      // without one, the public endpoint allows 5 req/day.
      const apiKey = environment.microlinkApiKey.trim();
      const { status, payload } = await fetchWithTimeout(
        `${apiKey ? environment.microlinkProApiUrl : environment.microlinkApiUrl}?${params}`,
        60_000,
        'Microlink',
        async (res) => ({
          status: res.status,
          payload: (await res.json().catch(() => null)) as unknown,
        }),
        apiKey ? { headers: { 'x-api-key': apiKey } } : undefined,
      );
      const html = extractMicrolinkHtml(payload);
      if (html) return { html, via: 'microlink' };
      const reason = microlinkErrorMessage(payload);
      failures.push(
        status === 429
          ? 'Microlink rate limit reached (free tier) — wait a while or start the local render server'
          : `Microlink returned ${status} but no usable HTML${reason ? ` (${reason})` : ''}`,
      );
    } catch (err) {
      failures.push(describe(err));
    }

    try {
      const { status, body } = await fetchWithTimeout(
        target,
        15_000,
        'Direct fetch',
        async (res) => ({ status: res.status, body: await res.text() }),
      );
      if (status >= 200 && status < 300 && body.length > 100) {
        return { html: body, via: 'direct' };
      }
      failures.push(
        status >= 200 && status < 300
          ? 'direct fetch returned no usable HTML'
          : `direct fetch returned ${status}`,
      );
    } catch (err) {
      // CORS blocks surface as a generic TypeError ("Failed to fetch").
      failures.push(`direct fetch failed (${describe(err)})`);
    }

    throw new Error(`Could not load the page: ${failures.join('; ')}.`);
  }

  /** Run all checks against an HTML string (full page or template fragment). */
  auditHtml(html: string, source: string, fetchedVia: string): AuditResult {
    const isFragment = !/<html[\s>]/i.test(html);
    const wrapped = isFragment
      ? `<!doctype html><html lang="en"><head><title>Template</title></head><body>${html}</body></html>`
      : html;
    const doc = new DOMParser().parseFromString(wrapped, 'text/html');
    const issues: AuditIssue[] = [];
    let totalChecks = 0;
    let passedChecks = 0;
    const passed: string[] = [];

    const check = (passedOk: boolean, label?: string) => {
      totalChecks += 1;
      if (passedOk) {
        passedChecks += 1;
        if (label && !passed.includes(label)) passed.push(label);
      }
    };
    const add = (issue: Omit<AuditIssue, 'id'>) =>
      issues.push({ ...issue, id: nextId() });

    // --- Document basics (skipped for template fragments) ---
    if (!isFragment) {
      const title = doc.querySelector('title')?.textContent?.trim();
      check(!!title, 'Page has a title');
      if (!title)
        add({
          ruleId: 'document-title',
          title: 'Page has no <title>',
          severity: 'serious',
          wcag: '2.4.2 Page Titled (A)',
          description:
            'Screen reader users hear the page title first. Without one, they cannot tell which page they landed on.',
          evidence: '<head>…</head> (no <title>)',
          htmlFix: '<title>Descriptive page title — Site name</title>',
          angularFix:
            "constructor(private title: Title) { this.title.setTitle('Descriptive page title'); }",
        });

      const lang = doc.documentElement.getAttribute('lang');
      check(!!lang, 'Page language is set');
      if (!lang)
        add({
          ruleId: 'html-lang',
          title: '<html> has no lang attribute',
          severity: 'critical',
          wcag: '3.1.1 Language of Page (A)',
          description:
            'Without a language, screen readers may pronounce the page with the wrong accent or rules.',
          evidence: snippet(doc.documentElement).slice(0, 80),
          htmlFix: '<html lang="en">',
          angularFix: '<!-- src/index.html -->\n<html lang="en">',
        });

      const viewport =
        doc.querySelector('meta[name="viewport"]')?.getAttribute('content') ??
        '';
      const zoomDisabled =
        /user-scalable\s*=\s*no/i.test(viewport) ||
        /maximum-scale\s*=\s*1(\.0)?\b/i.test(viewport);
      check(!zoomDisabled, 'Zoom is not disabled');
      if (zoomDisabled)
        add({
          ruleId: 'meta-viewport-zoom',
          title: 'Zoom is disabled in the viewport meta',
          severity: 'serious',
          wcag: '1.4.4 Resize Text (AA)',
          description:
            'People with low vision need to pinch-zoom. Disabling it locks them out.',
          evidence: `<meta name="viewport" content="${viewport}">`,
          htmlFix:
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
          angularFix:
            '<!-- src/index.html -->\n<meta name="viewport" content="width=device-width, initial-scale=1">',
        });
    }

    // --- Headings ---
    const headings = Array.from(doc.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    const h1s = headings.filter((h) => h.tagName === 'H1');
    check(h1s.length === 1, 'Exactly one h1 heading');
    if (h1s.length === 0)
      add({
        ruleId: 'missing-h1',
        title: 'No <h1> heading',
        severity: 'serious',
        wcag: '1.3.1 Info and Relationships (A)',
        description:
          'The h1 is the page headline screen reader users jump to first. Every page/view should have exactly one.',
        evidence: headings[0] ? snippet(headings[0]) : '(no headings found)',
        htmlFix: '<h1>Main page heading</h1>',
        angularFix: '<h1>{{ pageTitle }}</h1>',
      });
    if (h1s.length > 1)
      add({
        ruleId: 'multiple-h1',
        title: `${h1s.length} <h1> headings`,
        severity: 'warning',
        wcag: '1.3.1 Info and Relationships (A)',
        description:
          'Multiple h1s blur the page outline. Keep one h1 and demote the rest.',
        evidence: snippet(h1s[1]),
        htmlFix: '<h2>Section heading</h2>',
        angularFix: '<h2>{{ sectionTitle }}</h2>',
      });

    let lastLevel = 0;
    let headingOrderOk = true;
    for (const h of headings) {
      const level = Number(h.tagName[1]);
      if (lastLevel && level > lastLevel + 1) {
        headingOrderOk = false;
        add({
          ruleId: 'heading-order',
          title: `Heading level jumps from h${lastLevel} to h${level}`,
          severity: 'warning',
          wcag: '1.3.1 Info and Relationships (A)',
          description:
            'Skipped heading levels make the document outline confusing when navigating by headings.',
          evidence: snippet(h),
          htmlFix: `<h${lastLevel + 1}>${h.textContent?.trim() ?? 'Heading'}</h${lastLevel + 1}>`,
          angularFix: `<h${lastLevel + 1}>{{ heading }}</h${lastLevel + 1}>`,
        });
      }
      if (!(h.textContent ?? '').trim() && !accessibleName(h, doc)) {
        headingOrderOk = false;
        add({
          ruleId: 'empty-heading',
          title: 'Empty heading',
          severity: 'serious',
          wcag: '2.4.6 Headings and Labels (AA)',
          description:
            'An empty heading is announced as a blank stop when navigating by headings.',
          evidence: snippet(h),
          htmlFix: '<h2>Meaningful heading text</h2>',
          angularFix: '<h2>{{ heading }}</h2>',
        });
      }
      lastLevel = level;
    }
    check(headingOrderOk, 'Heading order is logical');

    // --- Images ---
    doc.querySelectorAll('img').forEach((img) => {
      const hasAlt = img.hasAttribute('alt');
      check(hasAlt);
      if (!hasAlt)
        add({
          ruleId: 'img-alt',
          title: 'Image has no alt attribute',
          severity: 'critical',
          wcag: '1.1.1 Non-text Content (A)',
          description:
            'Screen readers announce the file name or nothing. Add alt text, or alt="" if purely decorative.',
          evidence: snippet(img),
          htmlFix:
            '<img src="…" alt="Describe the image, or leave empty if decorative">',
          angularFix: '<img [src]="imageUrl" [alt]="imageDescription">',
        });
    });

    doc.querySelectorAll('svg').forEach((svg) => {
      const hidden = svg.getAttribute('aria-hidden') === 'true';
      const named = !!accessibleName(svg, doc) || !!svg.querySelector('title');
      check(hidden || named);
      if (!hidden && !named)
        add({
          ruleId: 'svg-name',
          title: 'SVG has no accessible name',
          severity: 'warning',
          wcag: '1.1.1 Non-text Content (A)',
          description:
            'Informative SVGs need a name; decorative ones should be hidden from assistive tech.',
          evidence: snippet(svg),
          htmlFix:
            '<svg role="img" aria-label="Description">…</svg>\n<!-- or decorative: -->\n<svg aria-hidden="true">…</svg>',
          angularFix: '<svg role="img" [attr.aria-label]="label">…</svg>',
        });
    });

    // --- Form controls ---
    doc.querySelectorAll('input, select, textarea').forEach((el) => {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type))
        return;
      const id = el.getAttribute('id');
      const hasLabel =
        !!accessibleName(el, doc) ||
        (!!id && !!doc.querySelector(`label[for="${CSS.escape(id)}"]`)) ||
        !!el.closest('label');
      check(hasLabel);
      if (!hasLabel) {
        const placeholderOnly = !!el.getAttribute('placeholder');
        add({
          ruleId: placeholderOnly ? 'placeholder-only' : 'form-label',
          title: placeholderOnly
            ? 'Form field relies on placeholder as its label'
            : 'Form field has no label',
          severity: placeholderOnly ? 'serious' : 'critical',
          wcag: '3.3.2 Labels or Instructions (A)',
          description:
            'Placeholders disappear while typing and are not reliably announced. Every field needs a real, persistent label.',
          evidence: snippet(el),
          htmlFix:
            '<label for="email">Email address</label>\n<input id="email" type="email" autocomplete="email">',
          angularFix:
            '<label for="email">Email address</label>\n<input id="email" type="email" formControlName="email" autocomplete="email">',
        });
      }
      if (
        ['email', 'tel', 'password', 'name'].includes(type) ||
        /email|phone|name/i.test(id ?? '')
      ) {
        const hasAutocomplete = el.hasAttribute('autocomplete');
        check(hasAutocomplete);
        if (!hasAutocomplete)
          add({
            ruleId: 'autocomplete',
            title: 'Personal-data field has no autocomplete',
            severity: 'warning',
            wcag: '1.3.5 Identify Input Purpose (AA)',
            description:
              'autocomplete helps browsers and assistive tech fill personal details correctly.',
            evidence: snippet(el),
            htmlFix: '<input type="email" autocomplete="email">',
            angularFix:
              '<input type="email" autocomplete="email" formControlName="email">',
          });
      }
    });

    // --- Buttons and links ---
    doc.querySelectorAll('button, [role="button"]').forEach((el) => {
      const named = !!accessibleName(el, doc);
      check(named);
      if (!named)
        add({
          ruleId: 'button-name',
          title: 'Button has no accessible name',
          severity: 'critical',
          wcag: '4.1.2 Name, Role, Value (A)',
          description:
            'Icon-only buttons are announced as just "button". Give them an aria-label.',
          evidence: snippet(el),
          htmlFix: '<button aria-label="Close dialog">✕</button>',
          angularFix:
            '<button type="button" aria-label="Close dialog" (click)="close()">✕</button>',
        });
    });

    doc.querySelectorAll('a[href]').forEach((a) => {
      const name = accessibleName(a, doc);
      const vague = /^(click here|here|read more|more|link|this)$/i.test(name);
      check(!!name && !vague);
      if (!name)
        add({
          ruleId: 'link-name',
          title: 'Link has no accessible name',
          severity: 'critical',
          wcag: '2.4.4 Link Purpose (In Context) (A)',
          description:
            'A link with no text (e.g. only an image without alt) is a mystery stop for screen reader users.',
          evidence: snippet(a),
          htmlFix:
            '<a href="/about" aria-label="About us"><img src="…" alt=""></a>',
          angularFix: '<a routerLink="/about" aria-label="About us">…</a>',
        });
      else if (vague)
        add({
          ruleId: 'link-text-vague',
          title: `Vague link text: "${name}"`,
          severity: 'warning',
          wcag: '2.4.4 Link Purpose (In Context) (A)',
          description:
            'Screen reader users often list links out of context. "Click here" tells them nothing.',
          evidence: snippet(a),
          htmlFix: '<a href="/report">Read the 2026 accessibility report</a>',
          angularFix:
            '<a [routerLink]="reportUrl">Read the {{ year }} accessibility report</a>',
        });
    });

    // --- Clickable non-interactive elements ---
    doc
      .querySelectorAll(
        'div[onclick], span[onclick], [ng-click], div[tabindex]',
      )
      .forEach((el) => {
        const role = el.getAttribute('role');
        check(role === 'button' || role === 'link');
        if (role !== 'button' && role !== 'link')
          add({
            ruleId: 'clickable-div',
            title: 'Clickable element is not a button or link',
            severity: 'serious',
            wcag: '4.1.2 Name, Role, Value (A)',
            description:
              'Divs with click handlers are not focusable or announced as interactive. Use a real <button>.',
            evidence: snippet(el),
            htmlFix: '<button type="button">Do the thing</button>',
            angularFix:
              '<button type="button" (click)="doThing()">Do the thing</button>',
          });
      });

    // --- Tabindex, duplicate ids, ARIA validity ---
    doc.querySelectorAll('[tabindex]').forEach((el) => {
      const value = Number(el.getAttribute('tabindex'));
      check(!(value > 0));
      if (value > 0)
        add({
          ruleId: 'positive-tabindex',
          title: `Positive tabindex="${value}"`,
          severity: 'warning',
          wcag: '2.4.3 Focus Order (A)',
          description:
            'Positive tabindex hijacks the natural tab order and almost always creates a confusing sequence.',
          evidence: snippet(el),
          htmlFix:
            '<!-- remove tabindex; rely on DOM order, or use tabindex="0" -->',
          angularFix: '<!-- remove tabindex; order the template logically -->',
        });
    });

    const ids = new Map<string, number>();
    doc.querySelectorAll('[id]').forEach((el) => {
      const id = el.getAttribute('id') as string;
      ids.set(id, (ids.get(id) ?? 0) + 1);
    });
    let duplicateIds = 0;
    ids.forEach((count, id) => {
      if (count > 1) {
        duplicateIds += 1;
        add({
          ruleId: 'duplicate-id',
          title: `Duplicate id "${id}" (${count}×)`,
          severity: 'serious',
          wcag: '4.1.1 Parsing (A)',
          description:
            'Duplicate ids break label/aria references — assistive tech may point at the wrong element.',
          evidence: `id="${id}" appears ${count} times`,
          htmlFix: '<!-- give each element a unique id -->',
          angularFix:
            '<div [id]="uniqueId">…</div> <!-- e.g. from a counter or @for index -->',
        });
      }
    });
    check(duplicateIds === 0, 'No duplicate ids');

    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name.startsWith('aria-') && !KNOWN_ARIA.has(attr.name)) {
          check(false);
          add({
            ruleId: 'aria-unknown',
            title: `Unknown ARIA attribute "${attr.name}"`,
            severity: 'warning',
            wcag: '4.1.2 Name, Role, Value (A)',
            description:
              'A typo like aria-lable is silently ignored by browsers, so the accessible name never reaches screen readers.',
            evidence: snippet(el),
            htmlFix: '<button aria-label="Close">✕</button>',
            angularFix:
              '<button type="button" [attr.aria-label]="label">✕</button>',
          });
        }
      }
      const role = el.getAttribute('role');
      if (role && !KNOWN_ROLES.has(role.toLowerCase())) {
        check(false);
        add({
          ruleId: 'role-unknown',
          title: `Unknown role "${role}"`,
          severity: 'warning',
          wcag: '4.1.2 Name, Role, Value (A)',
          description:
            'Unknown roles are ignored, so the element keeps its native (possibly wrong) semantics.',
          evidence: snippet(el),
          htmlFix:
            '<div role="button" tabindex="0">…</div> <!-- better: a real <button> -->',
          angularFix: '<button type="button" (click)="action()">…</button>',
        });
      }
    });

    // --- Iframes, tables, lists, media ---
    doc.querySelectorAll('iframe').forEach((frame) => {
      const titled = !!frame.getAttribute('title')?.trim();
      check(titled);
      if (!titled)
        add({
          ruleId: 'iframe-title',
          title: 'Iframe has no title',
          severity: 'serious',
          wcag: '4.1.2 Name, Role, Value (A)',
          description:
            'Screen reader users need a title to decide whether to enter the frame.',
          evidence: snippet(frame),
          htmlFix:
            '<iframe src="…" title="Map of our office location"></iframe>',
          angularFix:
            '<iframe [src]="safeUrl" title="Map of our office location"></iframe>',
        });
    });

    doc.querySelectorAll('table').forEach((table) => {
      const hasHeaders = !!table.querySelector('th');
      check(hasHeaders);
      if (!hasHeaders)
        add({
          ruleId: 'table-headers',
          title: 'Table has no header cells',
          severity: 'warning',
          wcag: '1.3.1 Info and Relationships (A)',
          description:
            'Without <th>, screen readers cannot announce row/column headers for each cell. If this table is only for layout, use CSS instead.',
          evidence: snippet(table),
          htmlFix:
            '<table><tr><th scope="col">Name</th><th scope="col">Score</th></tr>…</table>',
          angularFix:
            '<table><tr><th scope="col">Name</th></tr><tr *ngFor="let row of rows">…</tr></table>',
        });
    });

    doc.querySelectorAll('ul, ol').forEach((list) => {
      const badChild = Array.from(list.children).some(
        (child) => !['LI', 'SCRIPT', 'TEMPLATE'].includes(child.tagName),
      );
      check(!badChild);
      if (badChild)
        add({
          ruleId: 'list-structure',
          title: 'List contains non-<li> children',
          severity: 'warning',
          wcag: '1.3.1 Info and Relationships (A)',
          description:
            'Lists should contain only list items, otherwise item counts announced by screen readers are wrong.',
          evidence: snippet(list),
          htmlFix: '<ul><li>One</li><li>Two</li></ul>',
          angularFix: '<ul><li *ngFor="let item of items">{{ item }}</li></ul>',
        });
    });

    doc.querySelectorAll('video').forEach((video) => {
      const hasCaptions = !!video.querySelector(
        'track[kind="captions"], track[kind="subtitles"]',
      );
      check(hasCaptions);
      if (!hasCaptions)
        add({
          ruleId: 'video-captions',
          title: 'Video has no captions track',
          severity: 'warning',
          wcag: '1.2.2 Captions (Prerecorded) (A)',
          description:
            'Deaf and hard-of-hearing users need captions for spoken content.',
          evidence: snippet(video),
          htmlFix:
            '<video controls><source src="…"><track kind="captions" src="captions.vtt" srclang="en" label="English"></video>',
          angularFix:
            '<video controls><source [src]="videoUrl"><track kind="captions" [src]="captionsUrl" srclang="en" label="English"></video>',
        });
    });

    // --- Inline-style contrast + focus outline removal ---
    const styleText = Array.from(doc.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .join('\n');
    const outlineRemoved =
      /outline\s*:\s*(none|0)\b/i.test(styleText) &&
      !/:focus[^{]*\{[^}]*outline\s*:\s*(?!none|0)/i.test(styleText);
    check(!outlineRemoved, 'Focus outline is not removed');
    if (outlineRemoved)
      add({
        ruleId: 'focus-outline',
        title: 'Focus outline removed without replacement',
        severity: 'serious',
        wcag: '2.4.7 Focus Visible (AA)',
        description:
          'Keyboard users navigate by the focus outline. Removing it with no alternative leaves them lost.',
        evidence: 'CSS contains "outline: none" with no :focus replacement',
        htmlFix:
          ':focus-visible { outline: 3px solid #ffbf47; outline-offset: 2px; }',
        angularFix:
          '/* styles.css */\n:focus-visible { outline: 3px solid #ffbf47; outline-offset: 2px; }',
      });

    // --- Contrast: inline styles + stylesheet rules ---
    // Parses <style> blocks (Microlink's rendered HTML includes them,
    // including Angular's scoped component styles), then for each text
    // element walks up its ancestors for the inherited colour and the
    // effective background, and tests the pair.
    // Honest limits: rightmost compound of each selector only (so
    // ".footer p" matches any p, not just ones in .footer), no
    // :not()/:is(), media-query rules are taken at face value,
    // gradients/images make the background "unknown" and the element is
    // skipped rather than passed, CSS variables resolved from
    // :root/html/body only.
    type Rgb = [number, number, number];
    interface CssRule {
      tag: string | null;
      id: string | null;
      classes: string[];
      spec: number;
      order: number;
    }
    const cssVars = new Map<string, string>();
    const colorRules: (CssRule & { color: Rgb })[] = [];
    const bgRules: (CssRule & { bg: Rgb | null })[] = []; // null = gradient/image
    let pageBg: Rgb | null = null;
    let ruleOrder = 0;

    const resolveVar = (value: string): string => {
      let out = value.trim();
      for (let i = 0; i < 3; i++) {
        const m = out.match(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/);
        if (!m) break;
        out = out.replace(m[0], (cssVars.get(m[1]) ?? m[2] ?? '').trim());
      }
      return out.trim();
    };

    // Rightmost compound of a selector, Angular scoping stripped:
    // ".footer[_ngcontent-x] > p[_ngcontent-x]" -> p, ".footer[_ngcontent-x]" -> .footer
    // Pseudo-element rules (::before/::after/:before/:after) style a
    // generated box, not the element's text, so they are skipped whole —
    // otherwise ".timeline:before{background:linear-gradient(...)}" would
    // make every descendant's background "unknown", and a caret's
    // background would be mistaken for its sibling text's background.
    const parseSelector = (sel: string): CssRule | null => {
      if (/[()@%]/.test(sel)) return null; // :not()/:is(), @rules, keyframes
      if (/::?[\w-]+/.test(sel.replace(/\[[^\]]*\]/g, ''))) {
        const pseudo = sel.match(/::?([\w-]+)/)?.[1].toLowerCase();
        if (pseudo && ['before', 'after', 'first-line', 'first-letter', 'selection', 'placeholder', 'marker'].includes(pseudo)) {
          return null;
        }
      }
      const compound = sel.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
      const clean = compound.replace(/\[[^\]]*\]/g, '').replace(/::?[\w-]+/g, '');
      if (!clean || clean === '*') return null;
      const tag = clean.match(/^[a-z][a-z0-9-]*/i)?.[0].toLowerCase() ?? null;
      const id = clean.match(/#([\w-]+)/)?.[1] ?? null;
      const classes = Array.from(clean.matchAll(/\.([\w-]+)/g)).map((c) => c[1]);
      if (!tag && !id && !classes.length) return null;
      return {
        tag, id, classes,
        spec: (id ? 100 : 0) + classes.length * 10 + (tag ? 1 : 0),
        order: ruleOrder++,
      };
    };

    const bgColorOf = (value: string): Rgb | null | undefined => {
      // undefined = transparent / no colour (keep walking up)
      // null      = gradient or image (background unknown, skip element)
      const v = resolveVar(value);
      if (/gradient|url\(/i.test(v)) return null;
      if (/transparent/i.test(v)) return undefined;
      // Translucent layer (rgba with alpha < 1, or 4/8-digit hex with a
      // non-opaque alpha): the real background is whatever shows through
      // from behind, so keep walking up instead of treating the layer's
      // RGB as an opaque colour. rgba(255,255,255,.035) is a faint tint
      // over the page, not a white background.
      const rgba = v.match(/rgba\(\s*\d+[\s,]+\d+[\s,]+\d+[\s,/]+([\d.]+%?)/i);
      if (rgba && parseFloat(rgba[1]) < (rgba[1].includes('%') ? 100 : 1)) {
        return undefined;
      }
      const hexAlpha = v.match(/#[0-9a-f]{4}\b|#[0-9a-f]{8}\b/i);
      if (hexAlpha) {
        const h = hexAlpha[0].slice(1);
        const alpha = h.length === 4 ? h[3] + h[3] : h.slice(6, 8);
        if (parseInt(alpha, 16) < 255) return undefined;
      }
      const token = v.match(
        /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(?:white|black|red|green|blue|gray|grey|silver|yellow)\b/i,
      );
      return token ? parseColor(token[0]) ?? undefined : undefined;
    };

    // Strip comments and @media/@supports wrappers so nested rules parse
    // as ordinary rules (media conditions are taken at face value).
    const flatCss = styleText
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@(media|supports)[^{]*\{/g, '');
    const styleBlocks = Array.from(flatCss.matchAll(/([^{}]+)\{([^{}]*)\}/g));
    // Pass 1: CSS variables, so order in the stylesheet does not matter.
    for (const block of styleBlocks) {
      const selectors = block[1].split(',').map((s) => s.trim());
      const lastCompound = (s: string) =>
        s.split(/[\s>+~]+/).filter(Boolean).pop() ?? '';
      if (selectors.some((s) => /^(:root|html|body)$/i.test(lastCompound(s)))) {
        for (const v of block[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) {
          cssVars.set(v[1], v[2].trim());
        }
      }
    }
    // Pass 2: colour and background rules.
    for (const block of styleBlocks) {
      const selectors = block[1].split(',').map((s) => s.trim());
      const decls = block[2];
      const colorDecl = decls.match(/(?:^|;)\s*color\s*:\s*([^;!]+)/i);
      const bgDecl = decls.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;!]+)/i);
      for (const sel of selectors) {
        if (/^(body|html)$/i.test(sel.split(/[\s>+~]+/).filter(Boolean).pop() ?? '') && bgDecl) {
          const bg = bgColorOf(bgDecl[1]);
          if (bg) pageBg = bg;
        }
        const rule = parseSelector(sel);
        if (!rule) continue;
        if (colorDecl) {
          const color = parseColor(resolveVar(colorDecl[1]));
          if (color) colorRules.push({ ...rule, color });
        }
        if (bgDecl) {
          const bg = bgColorOf(bgDecl[1]);
          if (bg !== undefined) bgRules.push({ ...rule, bg });
        }
      }
    }

    const matchesRule = (rule: CssRule, el: Element): boolean =>
      (!rule.tag || rule.tag === el.tagName.toLowerCase()) &&
      (!rule.id || rule.id === el.id) &&
      rule.classes.every((c) => el.classList.contains(c));

    const bestRule = <T extends CssRule>(rules: T[], el: Element): T | null =>
      rules
        .filter((r) => matchesRule(r, el))
        .sort((a, b) => a.spec - b.spec || a.order - b.order)
        .pop() ?? null;

    const inheritedColor = (el: Element): Rgb | null => {
      let bareTagFallback: Rgb | null = null;
      for (let n: Element | null = el; n; n = n.parentElement) {
        const inline = (n as HTMLElement).style?.color;
        if (inline) {
          const c = parseColor(inline);
          if (c) return c;
        }
        const rule = bestRule(colorRules, n);
        if (rule) {
          // A bare-tag rule (e.g. "span{color:...}") is weaker evidence
          // than a class rule on an ancestor the text inherits from —
          // it often comes from a descendant selector we truncated.
          // Remember it, but keep walking up for something stronger.
          if (!rule.id && !rule.classes.length && n !== el.ownerDocument.body) {
            bareTagFallback ??= rule.color;
          } else {
            return rule.color;
          }
        }
      }
      return bareTagFallback;
    };

    const effectiveBg = (el: Element): Rgb | null => {
      let bareTagFallback: Rgb | null | undefined;
      for (let n: Element | null = el; n; n = n.parentElement) {
        const inline = (n as HTMLElement).style?.backgroundColor;
        if (inline) {
          const c = parseColor(inline);
          if (c) return c;
        }
        const rule = bestRule(bgRules, n);
        if (rule) {
          if (!rule.id && !rule.classes.length && n !== el.ownerDocument.body) {
            bareTagFallback ??= rule.bg;
          } else {
            return rule.bg; // null = gradient/image, unknown
          }
        }
      }
      if (bareTagFallback !== undefined && !pageBg) return bareTagFallback;
      // No resolvable background: return null so the element is skipped
      // rather than tested against an assumed white (which manufactures
      // failures on dark sites).
      return pageBg;
    };

    // One check and at most one issue per colour pair, however many
    // elements use it — otherwise passed-check counts balloon.
    const seenPairs = new Set<string>();
    const reportContrast = (el: Element, fg: Rgb, bg: Rgb) => {
      const key = `${fg.join(',')}|${bg.join(',')}`;
      if (seenPairs.has(key)) return;
      seenPairs.add(key);
      const ratio = contrastRatio(fg, bg);
      check(ratio >= 4.5, ratio >= 4.5 ? 'Text contrast meets AA' : undefined);
      if (ratio >= 4.5) return;
      add({
        ruleId: 'contrast-inline',
        title: `Low text contrast (${ratio.toFixed(2)}:1, needs 4.5:1)`,
        severity: 'serious',
        wcag: '1.4.3 Contrast (Minimum) (AA)',
        description: 'Body text needs at least 4.5:1 contrast (3:1 for large text) so people with low vision can read it.',
        evidence: snippet(el),
        htmlFix: '<p style="color:#1a1a1a;background:#ffffff">Readable text</p>',
        angularFix: '<p class="body-text">Readable text</p>\n/* .body-text { color:#1a1a1a; background:#fff; } */',
      });
    };

    doc
      .querySelectorAll(
        'p, span, a, li, td, th, label, h1, h2, h3, h4, h5, h6, button, div,' +
          'footer, header, main, section, article, nav, aside, figcaption,' +
          'blockquote, caption, dt, dd, summary',
      )
      .forEach((el) => {
        // Screen-reader-only text is not rendered visually; contrast
        // does not apply to it.
        if (
          el.classList.contains('visually-hidden') ||
          el.classList.contains('sr-only')
        ) {
          return;
        }
        const ownText = Array.from(el.childNodes).some(
          (n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 1,
        );
        if (!ownText) return;
        const fg = inheritedColor(el);
        const bg = effectiveBg(el);
        if (fg && bg) reportContrast(el, fg, bg);
      });

    // --- Landmarks / skip link (full pages) ---
    if (!isFragment) {
      const hasMain = !!doc.querySelector('main, [role="main"]');
      check(hasMain, 'Main landmark present');
      if (!hasMain)
        add({
          ruleId: 'landmark-main',
          title: 'No <main> landmark',
          severity: 'warning',
          wcag: '1.3.1 Info and Relationships (A)',
          description:
            'Landmarks let screen reader users jump straight to the main content.',
          evidence: '(no <main> element found)',
          htmlFix: '<main>…page content…</main>',
          angularFix: '<main><router-outlet /></main>',
        });

      // Microlink rewrites relative hrefs to absolute when extracting HTML
      // (href="#main" comes back as href="https://example.com/#main"), so
      // match any anchor whose href contains a fragment, not just ones
      // starting with '#'.
      const skipLink = Array.from(doc.querySelectorAll('a[href*="#"]')).some(
        (a) => /skip/i.test(a.textContent ?? ''),
      );
      check(skipLink, 'Skip-to-content link present');
      if (!skipLink)
        add({
          ruleId: 'skip-link',
          title: 'No skip-to-content link',
          severity: 'warning',
          wcag: '2.4.1 Bypass Blocks (A)',
          description:
            'Keyboard users should not have to tab through the whole navigation on every page.',
          evidence: '(no "Skip to content" link found)',
          htmlFix:
            '<a class="skip-link" href="#main">Skip to main content</a>\n<main id="main" tabindex="-1">…</main>',
          angularFix:
            '<a class="skip-link" href="#main">Skip to main content</a>\n<main id="main" tabindex="-1"><router-outlet /></main>',
        });
    }

    // --- Additional rules (v4: toward the Space's ~35) ---
    // Fieldset/legend for radio & checkbox groups
    const groups = new Map<string, Element[]>();
    doc
      .querySelectorAll('input[type="radio"], input[type="checkbox"]')
      .forEach((el) => {
        const name = el.getAttribute('name');
        if (name) groups.set(name, [...(groups.get(name) ?? []), el]);
      });
    groups.forEach((els, name) => {
      if (els.length < 2) return;
      const grouped = els.every((el) =>
        el.closest('fieldset')?.querySelector('legend'),
      );
      check(grouped, 'Radio/checkbox groups use fieldset and legend');
      if (!grouped)
        add({
          ruleId: 'fieldset-legend',
          title: `Choice group "${name}" has no fieldset/legend`,
          severity: 'warning',
          wcag: '1.3.1 Info and Relationships (A)',
          description:
            'Screen reader users need the group question announced with each option. Wrap the group in a fieldset with a legend.',
          evidence: snippet(els[0]),
          htmlFix:
            '<fieldset><legend>Choose one</legend>…radio inputs…</fieldset>',
          angularFix: '<fieldset><legend>{{ question }}</legend>…</fieldset>',
        });
    });

    // aria-hidden containing focusable elements; broken aria references
    doc.querySelectorAll('[aria-hidden="true"]').forEach((el) => {
      const focusable =
        el.matches('a[href],button,input,select,textarea,[tabindex]') ||
        !!el.querySelector(
          'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])',
        );
      check(!focusable, 'aria-hidden content is not focusable');
      if (focusable)
        add({
          ruleId: 'aria-hidden-focusable',
          title: 'aria-hidden element can still receive focus',
          severity: 'critical',
          wcag: '4.1.2 Name, Role, Value (A)',
          description:
            'Keyboard users can tab to something screen readers say does not exist.',
          evidence: snippet(el),
          htmlFix: '<div aria-hidden="true" inert>…</div>',
          angularFix:
            '<div [attr.aria-hidden]="hidden" [inert]="hidden">…</div>',
        });
    });
    doc
      .querySelectorAll(
        '[aria-labelledby], [aria-describedby], [aria-controls], [aria-owns]',
      )
      .forEach((el) => {
        for (const attr of [
          'aria-labelledby',
          'aria-describedby',
          'aria-controls',
          'aria-owns',
        ]) {
          const refs =
            el.getAttribute(attr)?.split(/\s+/).filter(Boolean) ?? [];
          const broken = refs.filter((id) => !doc.getElementById(id));
          if (!refs.length) continue;
          check(broken.length === 0, 'ARIA references point at real elements');
          if (broken.length)
            add({
              ruleId: 'aria-broken-reference',
              title: `${attr} points at missing id "${broken[0]}"`,
              severity: 'serious',
              wcag: '4.1.2 Name, Role, Value (A)',
              description:
                'Broken ARIA references mean names/descriptions silently never reach assistive tech.',
              evidence: snippet(el),
              htmlFix: `<div id="${broken[0]}">Label text</div>`,
              angularFix: `<div [id]="labelId">Label text</div>`,
            });
        }
      });

    // Links opening new tabs / empty or javascript hrefs
    doc.querySelectorAll('a[href]').forEach((a) => {
      const href = (a.getAttribute('href') ?? '').trim();
      if (a.getAttribute('target') === '_blank') {
        const warned = /new (tab|window)|opens in/i.test(
          accessibleName(a, doc),
        );
        check(warned, 'New-tab links warn the user');
        if (!warned) {
          // Only mention rel="noopener" when it is actually missing —
          // the warning itself is about the missing announcement.
          const rel = (a.getAttribute('rel') ?? '').toLowerCase().split(/\s+/);
          const hasNoopener =
            rel.includes('noopener') || rel.includes('noreferrer');
          add({
            ruleId: 'link-new-tab',
            title: 'Link opens a new tab without warning',
            severity: 'warning',
            wcag: '3.2.5 Change on Request (AAA)',
            description:
              'Unexpected new tabs disorient screen reader and magnification users, so the link should say so in its text (visible, or visually hidden for screen readers).' +
              (hasNoopener
                ? ''
                : ' This link is also missing rel="noopener", which stops the new page reaching back through window.opener.'),
            evidence: snippet(a),
            htmlFix:
              '<a href="…" target="_blank" rel="noopener">Report <span class="visually-hidden">(opens in new tab)</span></a>',
            angularFix:
              '<a [href]="url" target="_blank" rel="noopener">Report <span class="visually-hidden">(opens in new tab)</span></a>',
          });
        }
      }
    });

    // Image alt quality: filename / redundant phrasing; input image & area alt
    doc.querySelectorAll('img[alt]').forEach((img) => {
      const alt = (img.getAttribute('alt') ?? '').trim();
      if (!alt) return;
      const poor =
        /\.(png|jpe?g|gif|webp|svg)$/i.test(alt) ||
        /^(image|picture|photo) of\b/i.test(alt);
      check(!poor, 'Alt text is descriptive, not a filename');
      if (poor)
        add({
          ruleId: 'image-alt-quality',
          title: `Alt text is not descriptive: "${alt}"`,
          severity: 'warning',
          wcag: '1.1.1 Non-text Content (A)',
          description:
            'Screen readers already announce "image". Describe what matters in the picture, not its file name.',
          evidence: snippet(img),
          htmlFix: '<img src="team.jpg" alt="The PDBe team at Hinxton">',
          angularFix: '<img [src]="src" [alt]="description">',
        });
    });
    // Audio, autoplay, moving content, meta refresh
    doc.querySelectorAll('video[autoplay], audio[autoplay]').forEach((el) => {
      const muted = el.hasAttribute('muted');
      check(muted, 'Autoplaying media is muted');
      if (!muted)
        add({
          ruleId: 'media-autoplay',
          title: 'Media autoplays with sound',
          severity: 'warning',
          wcag: '1.4.2 Audio Control (A)',
          description:
            'Autoplaying audio interferes with screen reader speech. Never autoplay with sound.',
          evidence: snippet(el),
          htmlFix: '<video autoplay muted playsinline>…</video>',
          angularFix: '<video autoplay muted playsinline [src]="src"></video>',
        });
    });
    if (!isFragment) {
      const refresh = doc.querySelector('meta[http-equiv="refresh" i]');
      check(!refresh, 'No meta-refresh redirect');
      if (refresh)
        add({
          ruleId: 'meta-refresh',
          title: 'Page uses meta refresh',
          severity: 'warning',
          wcag: '2.2.1 Timing Adjustable (A)',
          description:
            'Meta refresh moves users without warning and breaks the back button for screen reader users.',
          evidence: snippet(refresh),
          htmlFix: '<!-- use a server redirect (301) instead -->',
          angularFix:
            '<!-- use the Angular router / server redirect instead -->',
        });
      const navs = Array.from(doc.querySelectorAll('nav, [role="navigation"]'));
      if (navs.length > 1) {
        const unlabelled = navs.filter((n) => !accessibleName(n, doc));
        check(unlabelled.length === 0, 'Multiple nav landmarks are labelled');
        unlabelled.forEach((n) =>
          add({
            ruleId: 'landmark-nav-label',
            title: 'Navigation landmark has no label',
            severity: 'warning',
            wcag: '1.3.1 Info and Relationships (A)',
            description:
              'With several navs, screen reader users need labels to tell "Main" from "Footer".',
            evidence: snippet(n),
            htmlFix: '<nav aria-label="Main">…</nav>',
            angularFix: '<nav aria-label="Main">…</nav>',
          }),
        );
      }
    }

    // Interactive nesting; role=img without label
    doc
      .querySelectorAll(
        'a[href] a[href], a[href] button, button a[href], button button',
      )
      .forEach((el) => {
        check(false);
        add({
          ruleId: 'interactive-nesting',
          title: 'Interactive element nested inside another',
          severity: 'serious',
          wcag: '4.1.2 Name, Role, Value (A)',
          description:
            'Nested links/buttons confuse keyboard focus and screen reader announcements.',
          evidence: snippet(el),
          htmlFix: '<a href="/page">Go to page</a>',
          angularFix: '<a routerLink="/page">Go to page</a>',
        });
      });
    doc.querySelectorAll('[role="img"]').forEach((el) => {
      const named = !!accessibleName(el, doc);
      check(named, 'role="img" elements have labels');
      if (!named)
        add({
          ruleId: 'role-img-no-label',
          title: 'role="img" without a label',
          severity: 'serious',
          wcag: '1.1.1 Non-text Content (A)',
          description:
            'An element announced as an image needs a text alternative.',
          evidence: snippet(el),
          htmlFix:
            '<span role="img" aria-label="Star rating: 4 out of 5">★★★★☆</span>',
          angularFix:
            '<span role="img" [attr.aria-label]="ratingLabel">★★★★☆</span>',
        });
    });

    // Empty-shell guard: if almost nothing was inspected, the page
    // probably had not finished rendering when it was captured, and the
    // score describes a blank shell rather than the real page. Say so
    // in the report instead of presenting a misleading score.
    const elementCount = doc.querySelectorAll('*').length;
    if (!isFragment && elementCount < 30) {
      add({
        ruleId: 'render-shell',
        title: 'Page may not have finished rendering',
        severity: 'warning',
        wcag: 'Audit coverage',
        description:
          `Only ${elementCount} elements were inspected, which suggests the page was still loading when it was captured. ` +
          'Treat this score as unreliable and run the audit again — heavy single-page apps sometimes need a second attempt.',
        evidence: `(${elementCount} elements inspected)`,
        htmlFix: '<!-- Re-run the audit; if it persists, check the page loads without login or bot protection. -->',
        angularFix: '<!-- Re-run the audit; if it persists, check the page loads without login or bot protection. -->',
      });
    }

    // Same scoring as the Muse Space: per-rule-group deductions, capped.
    const ruleGroups = new Map<string, { severity: Severity; count: number }>();
    for (const issue of issues) {
      const g = ruleGroups.get(issue.ruleId) ?? {
        severity: issue.severity,
        count: 0,
      };
      g.count += 1;
      ruleGroups.set(issue.ruleId, g);
    }
    let penalty = 0;
    for (const g of ruleGroups.values()) {
      if (g.severity === 'critical') penalty += Math.min(14, 8 + g.count - 1);
      else if (g.severity === 'serious')
        penalty += Math.min(9, 5 + (g.count - 1) * 0.5);
      else penalty += Math.min(4, 2 + (g.count - 1) * 0.25);
    }
    const score = Math.max(0, Math.round(100 - penalty));

    return {
      id: `audit-${Date.now()}`,
      source,
      auditedAt: new Date().toISOString(),
      score,
      passedChecks,
      passed,
      totalChecks: Math.max(totalChecks, passedChecks + issues.length),
      issues: issues.sort(
        (a, b) => SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity],
      ),
      fetchedVia,
      frameworkDetected: detectFramework(html),
      stats: {
        elements: doc.querySelectorAll('*').length,
        headings: headings.length,
        images: doc.querySelectorAll('img').length,
        links: doc.querySelectorAll('a[href]').length,
        buttons: doc.querySelectorAll('button, [role="button"]').length,
        formFields: doc.querySelectorAll('input, select, textarea').length,
      },
    };
  }

  toMarkdown(result: AuditResult): string {
    const lines: string[] = [
      `# Accessibility audit — ${result.source}`,
      '',
      `- Date: ${new Date(result.auditedAt).toLocaleString()}`,
      `- Score: ${result.score}/100`,
      `- Checks passed: ${result.passedChecks}/${result.totalChecks}`,
      `- HTML obtained via: ${result.fetchedVia}`,
      result.frameworkDetected
        ? `- Framework detected: ${result.frameworkDetected}`
        : '',
      result.stats
        ? `- Elements checked: ${result.stats.elements} (${result.stats.headings} headings, ${result.stats.images} images, ${result.stats.links} links, ${result.stats.buttons} buttons, ${result.stats.formFields} form fields)`
        : '',
      '',
      `## Issues (${result.issues.length})`,
      '',
    ];
    for (const issue of result.issues) {
      lines.push(
        `### [${issue.severity.toUpperCase()}] ${issue.title}`,
        '',
        `- WCAG: ${issue.wcag}`,
        `- Why it matters: ${issue.description}`,
        `- Evidence: \`${issue.evidence.replace(/`/g, "'")}\``,
        '',
        'HTML fix:',
        '```html',
        issue.htmlFix,
        '```',
        '',
        'Angular fix:',
        '```html',
        issue.angularFix,
        '```',
        '',
      );
    }
    if (result.issues.length === 0) {
      lines.push('No automated issues found. Still run the manual checks.', '');
    }
    return lines.filter((l) => l !== undefined).join('\n');
  }
}

function detectFramework(html: string): string | undefined {
  if (/ng-version|_ngcontent|ng-app/i.test(html)) return 'Angular';
  if (/data-reactroot|__NEXT_DATA__|react/i.test(html))
    return 'React / Next.js';
  if (/data-v-[0-9a-f]{8}|__NUXT__/i.test(html)) return 'Vue / Nuxt';
  if (/svelte/i.test(html)) return 'Svelte';
  return undefined;
}
