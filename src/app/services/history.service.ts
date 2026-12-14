import { Injectable } from '@angular/core';
import { AuditResult, normaliseSeverity } from '../models/audit.models';

const STORAGE_KEY = 'accessibility-checker-history';
const MAX_ENTRIES = 30;

@Injectable({ providedIn: 'root' })
export class HistoryService {
  list(): AuditResult[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const entries = JSON.parse(raw) as AuditResult[];
      // Pre-v3 history used moderate/minor; map onto warning on load.
      for (const entry of entries) {
        for (const issue of entry.issues ?? []) {
          issue.severity = normaliseSeverity(issue.severity);
        }
      }
      return entries;
    } catch {
      return [];
    }
  }

  save(result: AuditResult): AuditResult[] {
    const entries = [result, ...this.list().filter((r) => r.id !== result.id)]
      .slice(0, MAX_ENTRIES);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Storage full/blocked: history is best-effort only.
    }
    return entries;
  }

  remove(id: string): AuditResult[] {
    const entries = this.list().filter((r) => r.id !== id);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch { /* ignore */ }
    return entries;
  }

  clear(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
  }
}
