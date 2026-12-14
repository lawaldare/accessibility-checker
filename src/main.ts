import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';

// Angular 22 is zoneless by default: change detection is driven by
// signals, template event handlers and async pipe — not zone.js.
// All component state that the templates read lives in signals.
bootstrapApplication(AppComponent).catch((err) => console.error(err));
