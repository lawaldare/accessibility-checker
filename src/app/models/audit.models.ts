export type Severity = 'critical' | 'serious' | 'warning';

export interface AuditIssue {
  id: string;
  ruleId: string;
  title: string;
  severity: Severity;
  wcag: string;
  description: string;
  evidence: string;
  htmlFix: string;
  angularFix: string;
}

export interface AuditResult {
  id: string;
  source: string;
  auditedAt: string;
  score: number;
  passedChecks: number;
  totalChecks: number;
  passed?: string[];
  issues: AuditIssue[];
  fetchedVia: string;
  frameworkDetected?: string;
  stats?: ElementStats;
}

export interface ElementStats {
  elements: number;
  headings: number;
  images: number;
  links: number;
  buttons: number;
  formFields: number;
}

export const CATEGORIES = [
  'Document', 'Headings', 'Images', 'Forms', 'Links & buttons',
  'Keyboard & focus', 'ARIA', 'Colour contrast', 'Structure & media',
] as const;
export type Category = (typeof CATEGORIES)[number];

export function categoryForRule(ruleId: string): Category {
  if (/h1|heading/.test(ruleId)) return 'Headings';
  if (ruleId === 'role-img-no-label') return 'ARIA';
  if (ruleId === 'skip-link') return 'Document';
  if (/placeholder|form-label/.test(ruleId)) return 'Forms';
  if (/img|svg|image-alt/.test(ruleId)) return 'Images';
  if (/form|autocomplete|fieldset/.test(ruleId)) return 'Forms';
  if (/contrast/.test(ruleId)) return 'Colour contrast';
  if (/focus|tabindex|clickable/.test(ruleId)) return 'Keyboard & focus';
  if (/aria|role-unknown|duplicate-id/.test(ruleId)) return 'ARIA';
  if (/link|button|interactive/.test(ruleId)) return 'Links & buttons';
  if (/iframe|landmark|table|list|video|autoplay/.test(ruleId)) return 'Structure & media';
  return 'Document';
}

/** Map pre-v3 severities (moderate/minor) onto the current labels. */
export function normaliseSeverity(value: string): Severity {
  return value === 'critical' || value === 'serious' ? value : 'warning';
}

export interface ManualCheck { title: string; detail: string; }

export const MANUAL_CHECKS: ManualCheck[] = [
  { title: 'Keyboard only', detail: 'Put the mouse away. Tab through the whole page: can you reach everything, see where focus is, open menus and dialogs, and escape out of them? Is the order logical?' },
  { title: 'Screen reader pass', detail: 'Try NVDA/JAWS on Windows or VoiceOver on Mac/iPhone. Navigate by headings and landmarks, and listen to forms, errors and status messages being announced.' },
  { title: 'Zoom to 200% and 400%', detail: 'Content should reflow without horizontal scrolling or clipped text at 400% (320px wide). Check sticky headers and dialogs especially.' },
  { title: 'Text over images and gradients', detail: 'Automated contrast checks miss text on photos, video and gradients. Eyeball hero banners and captions, including hover and focus states.' },
  { title: 'Motion and animation', detail: 'Turn on reduced-motion in the OS. Carousels, parallax and animated transitions should calm down or stop, and nothing should flash more than 3 times a second.' },
  { title: 'Form errors', detail: 'Submit the form empty and with mistakes. Errors should be described in text, linked to their fields, and focus should move to an error summary or the first problem.' },
  { title: 'Touch targets', detail: 'Buttons and links should be at least about 44\u00d744px with space between them, especially icon buttons and dense tables on mobile.' },
];
