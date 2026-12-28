// BoswellOS inline writing help (AGPL-3.0). Reads the selection for the AI
// and writes the result back, converting Markdown the same way a Markdown
// paste does. One transaction per apply, so one undo step.
import type { Editor } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { htmlToMarkdown, withoutTemplatePlaceholders } from "@docmost/editor-ext";
import { markdownToSlice } from "@/features/editor/extensions/markdown-clipboard";
import type { InlineAiRange } from "./inline-ai-plugin";

export type ApplyKind = "replace" | "below" | "insert";

const MAX_SELECTION_CHARS = 20_000;

/** The selected range as Markdown, keeping lists, links and bold. */
export function selectionMarkdown(editor: Editor, range: InlineAiRange): string {
  const { doc, schema } = editor.state;
  const plain = doc.textBetween(range.from, range.to, "\n\n", " ");
  try {
    const slice = doc.slice(range.from, range.to);
    const div = document.createElement("div");
    div.appendChild(
      DOMSerializer.fromSchema(schema).serializeFragment(
        withoutTemplatePlaceholders(slice.content),
      ),
    );
    const md = htmlToMarkdown(div.innerHTML).trim();
    return (md || plain).slice(0, MAX_SELECTION_CHARS);
  } catch {
    return plain.slice(0, MAX_SELECTION_CHARS);
  }
}

/** Plain text just before the cursor, for "continue writing". */
export function textBeforeCursor(editor: Editor, pos: number, max = 4000): string {
  const { doc } = editor.state;
  return doc.textBetween(Math.max(0, pos - max), pos, "\n\n", " ");
}

/**
 * Puts the AI's Markdown into the page.
 * - replace: replaces the selected range
 * - below: inserts after the block that holds the end of the selection
 * - insert: writes at the cursor; an empty line is replaced outright
 */
export function applyInlineAiResult(
  editor: Editor,
  kind: ApplyKind,
  range: InlineAiRange,
  markdown: string,
): boolean {
  const md = markdown.trim();
  if (!md || editor.isDestroyed) return false;
  const { state } = editor;
  const slice = markdownToSlice(state.schema, md);
  const tr = state.tr;
  const size = state.doc.content.size;
  const from = Math.min(range.from, size);
  const to = Math.min(Math.max(range.to, from), size);

  if (kind === "replace") {
    tr.replaceRange(from, to, slice);
  } else if (kind === "below") {
    const $to = state.doc.resolve(to);
    const after = $to.depth > 0 ? $to.after($to.depth) : to;
    tr.replaceRange(after, after, slice);
  } else {
    const $pos = state.doc.resolve(from);
    const parent = $pos.parent;
    if (from === to && $pos.depth > 0 && parent.isTextblock && parent.content.size === 0) {
      tr.replaceRange($pos.before(), $pos.after(), slice);
    } else {
      tr.replaceRange(from, to, slice);
    }
  }
  const end = tr.mapping.map(to, 1);
  try {
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(end, tr.doc.content.size)), -1));
  } catch {
    // keep the mapped selection
  }
  tr.scrollIntoView();
  editor.view.dispatch(tr);
  editor.commands.focus();
  return true;
}
