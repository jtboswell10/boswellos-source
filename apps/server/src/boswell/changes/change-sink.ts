// BoswellOS connectors (AGPL-3.0). A tiny doorway for code outside the DI
// tree of this feature (the collaboration layer's save hook) to report a page
// text edit without importing a service or changing a constructor. Does nothing
// when the change log is not running, and can never throw.
import type { PageEditInput } from './changes.types';

export interface PageEditSink {
  recordPageEdit(input: PageEditInput): void;
}

let sink: PageEditSink | null = null;

export function setPageEditSink(next: PageEditSink | null) {
  sink = next;
}

export function recordPageEdit(input: PageEditInput): void {
  try {
    sink?.recordPageEdit(input);
  } catch {
    // never let the change log touch a save
  }
}
