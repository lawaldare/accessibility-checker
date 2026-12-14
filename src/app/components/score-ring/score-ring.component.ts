import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-score-ring',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './score-ring.component.html',
  styleUrl: './score-ring.component.scss',
})
export class ScoreRingComponent {
  @Input({ required: true }) score = 0;
  readonly circumference = 2 * Math.PI * 44;
  get offset(): number {
    return this.circumference * (1 - Math.max(0, Math.min(100, this.score)) / 100);
  }
  get grade(): string {
    return this.score >= 90 ? 'A' : this.score >= 75 ? 'B'
      : this.score >= 60 ? 'C' : this.score >= 40 ? 'D' : 'E';
  }
  get colour(): string {
    return this.score >= 75 ? 'var(--passed)' : this.score >= 45
      ? 'var(--serious)' : 'var(--critical)';
  }
}
