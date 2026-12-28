// BoswellOS inline writing help (AGPL-3.0). A small ProseMirror plugin that
// remembers the range the AI is working on (mapped through other edits,
// including collaborators'), highlights it while the editor is blurred, and
// opens the prompt when Space is pressed on an empty line.
import type { Editor } from "@tiptap/core";
import { EditorState, Plugin, PluginKey, Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface InlineAiRange {
  from: number;
  to: number;
}

interface PluginState {
  range: InlineAiRange | null;
}

type Meta = { set: InlineAiRange } | { clear: true };

export const inlineAiKey = new PluginKey<PluginState>("boswellInlineAi");

export function getInlineAiRange(state: EditorState): InlineAiRange | null {
  return inlineAiKey.getState(state)?.range ?? null;
}

/** True while the inline AI card is open on this editor. */
export function isInlineAiOpen(editor: Editor | null | undefined): boolean {
  return Boolean(editor && !editor.isDestroyed && getInlineAiRange(editor.state));
}

export function setInlineAiRange(editor: Editor, range: InlineAiRange | null) {
  const meta: Meta = range ? { set: range } : { clear: true };
  const tr = editor.state.tr.setMeta(inlineAiKey, meta).setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

/** An empty top-level paragraph with the cursor in it. */
export function isOnEmptyLine(state: EditorState): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  return (
    $from.depth === 1 &&
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0
  );
}

export function createInlineAiPlugin(opts: { onSpaceOnEmptyLine: () => boolean }) {
  return new Plugin<PluginState>({
    key: inlineAiKey,
    state: {
      init: () => ({ range: null }),
      apply(tr: Transaction, value: PluginState): PluginState {
        const meta = tr.getMeta(inlineAiKey) as Meta | undefined;
        if (meta && "set" in meta) return { range: { ...meta.set } };
        if (meta && "clear" in meta) return { range: null };
        if (!value.range || !tr.docChanged) return value;
        const from = tr.mapping.map(value.range.from, 1);
        const to = Math.max(from, tr.mapping.map(value.range.to, -1));
        return { range: { from, to } };
      },
    },
    props: {
      decorations(state) {
        const range = getInlineAiRange(state);
        if (!range || range.from >= range.to) return null;
        return DecorationSet.create(state.doc, [
          Decoration.inline(range.from, range.to, { class: "boswell-ai-target" }),
        ]);
      },
      handleKeyDown(view, event) {
        if (
          event.key !== " " ||
          event.shiftKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.isComposing
        ) {
          return false;
        }
        if (getInlineAiRange(view.state) || !isOnEmptyLine(view.state)) return false;
        return opts.onSpaceOnEmptyLine();
      },
    },
  });
}
