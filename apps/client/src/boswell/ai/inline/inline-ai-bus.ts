// BoswellOS inline writing help (AGPL-3.0). Lets the bubble menu button and
// the /ai slash command open the inline AI card of a given editor.
import type { Editor } from "@tiptap/core";

export type InlineAiMode = "selection" | "write";
export interface InlineAiOpenRequest {
  editor: Editor;
  mode: InlineAiMode;
}

const listeners = new Set<(r: InlineAiOpenRequest) => void>();

export function openInlineAi(r: InlineAiOpenRequest) {
  listeners.forEach((l) => l(r));
}

export function onInlineAiOpen(l: (r: InlineAiOpenRequest) => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

// Editors that have a working inline AI card mounted (AI configured).
const ready = new WeakSet<object>();

export function setInlineAiReady(editor: Editor, on: boolean) {
  if (on) ready.add(editor);
  else ready.delete(editor);
}

export function isInlineAiReady(editor: Editor | null | undefined): boolean {
  return Boolean(editor && ready.has(editor));
}
