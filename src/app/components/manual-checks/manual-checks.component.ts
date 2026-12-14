import { Component, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MANUAL_CHECKS } from '../../models/audit.models';

@Component({
  selector: 'app-manual-checks',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './manual-checks.component.html',
  styleUrl: './manual-checks.component.scss',
})
export class ManualChecksComponent {
  readonly items = MANUAL_CHECKS;
  readonly done = signal<boolean[]>(MANUAL_CHECKS.map(() => false));
  readonly doneCount = computed(() => this.done().filter(Boolean).length);
  toggle(index: number, value: boolean): void {
    this.done.update((done) => done.map((d, i) => (i === index ? value : d)));
  }
}
