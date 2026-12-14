import { Component, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  AuditResult, Severity, categoryForRule,
} from './models/audit.models';
import { AuditService } from './services/audit.service';
import { HistoryService } from './services/history.service';
import { AuditFormComponent } from './components/audit-form/audit-form.component';
import { IssueCardComponent } from './components/issue-card/issue-card.component';
import { ScoreRingComponent } from './components/score-ring/score-ring.component';
import { ManualChecksComponent } from './components/manual-checks/manual-checks.component';
import { HistoryListComponent } from './components/history-list/history-list.component';

type SeverityFilter = Severity | 'all';

const CHECK_GRID: { name: string; blurb: string; icon: string }[] = [
  { name: 'Headings & structure', blurb: 'h1, order, landmarks, skip link', icon: 'M4 6h16M4 12h10M4 18h13' },
  { name: 'Alt text', blurb: 'images, SVG icons, iframes', icon: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01' },
  { name: 'Form labels', blurb: 'labels, placeholders, autocomplete, fieldsets', icon: 'M5 4h14v16H5zM8 9h8M8 13h5' },
  { name: 'Colour contrast', blurb: 'WCAG AA ratios from real CSS', icon: 'M12 3a9 9 0 1 0 0 18zM12 3v18' },
  { name: 'Keyboard & focus', blurb: 'tab order, focus outline, clickable divs', icon: 'M4 7h16v10H4zM7 11h.01M11 11h.01M15 11h.01M7 15h10' },
  { name: 'ARIA', blurb: 'roles, typos, broken references, duplicate ids', icon: 'M12 4l7 4v5c0 4-3 6-7 7-4-1-7-3-7-7V8zM9 12l2 2 4-4' },
  { name: 'Links & buttons', blurb: 'accessible names, generic text, new tabs', icon: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7L12.5 18.5' },
  { name: 'Document', blurb: 'language, title, zoom, media captions', icon: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5' },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule, FormsModule, AuditFormComponent, IssueCardComponent,
    ScoreRingComponent, ManualChecksComponent, HistoryListComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  // Signals: Angular 22 is zoneless by default, so plain fields mutated
  // after an await never trigger change detection. Every piece of state
  // the template reads is a signal.
  readonly loading = signal(false);
  readonly error = signal('');
  readonly result = signal<AuditResult | null>(null);
  readonly history = signal<AuditResult[]>([]);
  readonly filter = signal<SeverityFilter>('all');
  readonly category = signal('all');
  readonly copiedMarkdown = signal(false);
  readonly filters: SeverityFilter[] = ['all', 'critical', 'serious', 'warning'];
  readonly checkGrid = CHECK_GRID;

  constructor(
    private audit: AuditService,
    private historyService: HistoryService,
  ) {}

  ngOnInit(): void {
    this.history.set(this.historyService.list());
  }

  readonly methodLabel = computed(() => {
    const result = this.result();
    if (!result) return '';
    if (result.fetchedVia === 'paste') return 'Pasted HTML';
    if (result.fetchedVia === 'direct') return 'Initial HTML only';
    return 'Rendered DOM (SPA-ready)';
  });

  readonly methodNote = computed(() => {
    const result = this.result();
    if (!result) return '';
    if (result.fetchedVia === 'paste') {
      return 'Pasted HTML was checked as supplied; external stylesheets were not loaded.';
    }
    if (result.fetchedVia === 'direct') {
      return 'Only the initial HTML could be fetched, so JavaScript-rendered content may be missing.';
    }
    return 'The page was rendered in a real browser before checking, so SPA content is included.';
  });

  readonly presentCategories = computed(() => {
    const result = this.result();
    if (!result) return [];
    return [...new Set(result.issues.map((i) => categoryForRule(i.ruleId)))];
  });

  readonly filteredIssues = computed(() => {
    const result = this.result();
    if (!result) return [];
    const filter = this.filter();
    const category = this.category();
    return result.issues.filter((issue) =>
      (filter === 'all' || issue.severity === filter)
      && (category === 'all' || categoryForRule(issue.ruleId) === category));
  });

  readonly groupedIssues = computed((): { ruleId: string; issues: AuditResult['issues'] }[] => {
    const map = new Map<string, AuditResult['issues']>();
    for (const issue of this.filteredIssues()) {
      map.set(issue.ruleId, [...(map.get(issue.ruleId) ?? []), issue]);
    }
    const rank = { critical: 0, serious: 1, warning: 2 } as const;
    return Array.from(map, ([ruleId, issues]) => ({ ruleId, issues }))
      .sort((a, b) => rank[a.issues[0].severity] - rank[b.issues[0].severity]
        || b.issues.length - a.issues.length);
  });

  readonly totalGroups = computed(() => {
    const result = this.result();
    if (!result) return 0;
    return new Set(result.issues.map((i) => i.ruleId)).size;
  });

  readonly passedList = computed(() => this.result()?.passed ?? []);

  countFor(severity: Severity): number {
    return this.result()?.issues.filter((i) => i.severity === severity).length ?? 0;
  }

  openHistory(entry: AuditResult): void {
    this.result.set(entry);
    this.filter.set('all');
    this.category.set('all');
    document.querySelector('.report')?.scrollIntoView({ behavior: 'smooth' });
  }

  async auditUrl(url: string): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const { html, via } = await this.audit.fetchHtml(url);
      const result = this.audit.auditHtml(html, url, via);
      this.result.set(result);
      this.filter.set('all');
      this.category.set('all');
      this.history.set(this.historyService.save(result));
    } catch (err) {
      this.error.set(
        'Could not fetch that page. It may block bots, require login, or ' +
        'refuse cross-origin requests. Try Paste HTML mode, or start the ' +
        'local render server in server/. ' +
        (err instanceof Error ? `(${err.message})` : ''));
    } finally {
      this.loading.set(false);
    }
  }

  auditPasted(event: { html: string; name: string }): void {
    this.error.set('');
    const result = this.audit.auditHtml(
      event.html, event.name || 'Pasted HTML', 'paste');
    this.result.set(result);
    this.filter.set('all');
    this.category.set('all');
    this.history.set(this.historyService.save(result));
  }

  async copyMarkdown(): Promise<void> {
    const result = this.result();
    if (!result) return;
    try {
      await navigator.clipboard.writeText(this.audit.toMarkdown(result));
      this.copiedMarkdown.set(true);
      setTimeout(() => this.copiedMarkdown.set(false), 2000);
    } catch { /* clipboard unavailable */ }
  }

  downloadMarkdown(): void {
    const result = this.result();
    if (!result) return;
    const blob = new Blob([this.audit.toMarkdown(result)],
      { type: 'text/markdown' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `accessibility-audit-${result.id}.md`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  removeHistory(id: string): void {
    this.history.set(this.historyService.remove(id));
    if (this.result()?.id === id) this.result.set(null);
  }
}
