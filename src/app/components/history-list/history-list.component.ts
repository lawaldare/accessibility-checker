import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuditResult } from '../../models/audit.models';

@Component({
  selector: 'app-history-list',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './history-list.component.html',
  styleUrl: './history-list.component.scss',
})
export class HistoryListComponent {
  @Input() history: AuditResult[] = [];
  @Input() activeId: string | null = null;
  @Output() open = new EventEmitter<AuditResult>();
  @Output() rerun = new EventEmitter<AuditResult>();
  @Output() remove = new EventEmitter<string>();
  readonly confirmingId = signal<string | null>(null);

  band(score: number): string {
    return score >= 75 ? 'good' : score >= 45 ? 'ok' : 'poor';
  }
  count(entry: AuditResult, severity: string): number {
    return entry.issues.filter((i) => i.severity === severity).length;
  }
  methodLabel(entry: AuditResult): string {
    if (entry.fetchedVia === 'paste') return 'Pasted HTML';
    if (entry.fetchedVia === 'direct') return 'Initial HTML only';
    return 'Rendered DOM (SPA-ready)';
  }
  isUrl(entry: AuditResult): boolean {
    return entry.fetchedVia !== 'paste'
      && (/^https?:\/\//i.test(entry.source) || /\.[a-z]{2,}/i.test(entry.source));
  }
}
