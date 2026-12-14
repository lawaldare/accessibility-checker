import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuditIssue, categoryForRule } from '../../models/audit.models';

/** Group titles as shown in the Muse Space version. */
const RULE_TITLES: Record<string, string> = {
  'html-lang': 'Page language not declared',
  'document-title': 'Missing or empty page title',
  'meta-viewport-zoom': 'Zoom disabled in viewport',
  'meta-refresh': 'Page refreshes or redirects automatically',
  'skip-link': 'No skip link',
  'missing-h1': 'No h1 heading',
  'multiple-h1': 'More than one h1',
  'heading-order': 'Heading levels skipped',
  'empty-heading': 'Empty heading',
  'img-alt': 'Image has no alt attribute',
  'image-alt-quality': 'Alt text is a file name or placeholder',
  'svg-name': 'SVG icon has no accessible name or hiding',
  'form-label': 'Form field has no label',
  'placeholder-only': 'Placeholder used as the only label',
  'autocomplete': 'Missing autocomplete on a personal-data field',
  'fieldset-legend': 'Radio/checkbox group has no fieldset and legend',
  'link-name': 'Link has no accessible name',
  'link-text-vague': 'Generic link text',
  'button-name': 'Button has no accessible name',
  'link-new-tab': 'Link opens a new tab without warning',
  'interactive-nesting': 'Interactive element nested inside another',
  'positive-tabindex': 'Positive tabindex breaks tab order',
  'clickable-div': 'Clickable element is not keyboard-focusable',
  'focus-outline': 'Focus outline removed without a replacement',
  'aria-hidden-focusable': 'Focusable element hidden from assistive tech',
  'role-unknown': 'Invalid ARIA role',
  'aria-unknown': 'Unknown aria-* attribute (likely a typo)',
  'aria-broken-reference': 'ARIA reference points to a missing id',
  'duplicate-id': 'Duplicate id values',
  'role-img-no-label': 'role="img" without a label',
  'contrast-inline': 'Text contrast too low',
  'iframe-title': 'Iframe has no title',
  'landmark-main': 'No main landmark',
  'landmark-nav-label': 'Multiple nav landmarks without labels',
  'table-headers': 'Data table has no header cells',
  'list-structure': 'List markup is broken',
  'video-captions': 'Video has no captions track',
  'media-autoplay': 'Media autoplays',
};

@Component({
  selector: 'app-issue-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './issue-card.component.html',
  styleUrl: './issue-card.component.scss',
})
export class IssueCardComponent {
  @Input({ required: true }) issues!: AuditIssue[];
  @Input() set open(value: boolean) { this.isOpen.set(value); }
  readonly isOpen = signal(false);
  readonly tab = signal<'html' | 'angular'>('angular');
  readonly copied = signal(false);

  get first(): AuditIssue { return this.issues[0]; }
  get shown(): AuditIssue[] { return this.issues.slice(0, 8); }
  get title(): string {
    return RULE_TITLES[this.first.ruleId]
      ?? this.first.title.replace(/\s*\(\d+×\)/, '');
  }
  get category(): string { return categoryForRule(this.first.ruleId); }

  async copyFix(): Promise<void> {
    const text = this.tab() === 'html' ? this.first.htmlFix : this.first.angularFix;
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
    }
  }
}
