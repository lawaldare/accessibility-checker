import { Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

export type AuditMode = 'url' | 'paste';

@Component({
  selector: 'app-audit-form',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './audit-form.component.html',
  styleUrl: './audit-form.component.scss',
})
export class AuditFormComponent {
  @Input() loading = false;
  @Input() error = '';
  @Output() auditUrl = new EventEmitter<string>();
  @Output() auditPaste = new EventEmitter<{ html: string; name: string }>();
  @Output() validationError = new EventEmitter<string>();
  readonly mode = signal<AuditMode>('url');
  readonly url = signal('');
  readonly pastedHtml = signal('');
  readonly checkName = signal('');

  useExample(example: string): void {
    this.url.set(example);
    this.mode.set('url');
  }
  submitUrl(): void {
    if (!this.url().trim()) {
      this.validationError.emit('Enter a website URL first, for example https://www.gov.uk');
      return;
    }
    this.auditUrl.emit(this.url().trim());
  }
  submitPaste(): void {
    if (this.pastedHtml().trim().length < 20) {
      this.validationError.emit(
        'Paste some HTML first — rendered outerHTML from DevTools, or an Angular template.');
      return;
    }
    this.auditPaste.emit({ html: this.pastedHtml(), name: this.checkName().trim() });
  }
}
