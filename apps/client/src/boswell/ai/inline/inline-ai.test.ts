// BoswellOS inline writing help (AGPL-3.0).
import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyInlineAiResult, selectionMarkdown, textBeforeCursor } from "./inline-ai-apply";
import {
  createInlineAiPlugin,
  getInlineAiRange,
  isOnEmptyLine,
  setInlineAiRange,
} from "./inline-ai-plugin";
import { describeRequest } from "./inline-ai-api";

let editor: Editor;
afterEach(() => editor?.destroy());

function make(html: string) {
  editor = new Editor({ extensions: [StarterKit], content: html });
  return editor;
}

describe("inline AI apply", () => {
  it("reads the selection as Markdown", () => {
    make("<p>Hello <strong>big</strong> world</p>");
    expect(selectionMarkdown(editor, { from: 1, to: 16 })).toBe("Hello **big** world");
  });

  it("replaces only the selected words, inline", () => {
    make("<p>One two three four</p>");
    // "two three"
    applyInlineAiResult(editor, "replace", { from: 5, to: 14 }, "**2-3**");
    expect(editor.getHTML()).toBe("<p>One <strong>2-3</strong> four</p>");
  });

  it("inserts below the selected block, keeping the original", () => {
    make("<p>First line</p><p>Second</p>");
    applyInlineAiResult(editor, "below", { from: 1, to: 6 }, "- a\n- b");
    expect(editor.getHTML()).toBe(
      "<p>First line</p><ul><li><p>a</p></li><li><p>b</p></li></ul><p>Second</p>",
    );
  });

  it("writes on an empty line by replacing the line", () => {
    make("<p>Intro</p><p></p><p>End</p>");
    applyInlineAiResult(editor, "insert", { from: 8, to: 8 }, "## Packing\n\nBring boots.");
    expect(editor.getHTML()).toBe("<p>Intro</p><h2>Packing</h2><p>Bring boots.</p><p>End</p>");
  });

  it("is one undo step", () => {
    make("<p>One two three</p>");
    applyInlineAiResult(editor, "replace", { from: 5, to: 8 }, "2");
    expect(editor.getText()).toBe("One 2 three");
    editor.commands.undo();
    expect(editor.getText()).toBe("One two three");
  });

  it("gives the text before the cursor", () => {
    make("<p>Alpha</p><p>Beta</p>");
    expect(textBeforeCursor(editor, 12)).toBe("Alpha\n\nBeta");
  });
});

describe("inline AI plugin", () => {
  it("tracks the target range through edits and never changes the doc", () => {
    make("<p>One two three</p>");
    editor.registerPlugin(createInlineAiPlugin({ onSpaceOnEmptyLine: () => false }));
    const before = editor.getJSON();
    setInlineAiRange(editor, { from: 5, to: 8 });
    expect(editor.getJSON()).toEqual(before);
    editor.commands.insertContentAt(1, "Say ");
    expect(getInlineAiRange(editor.state)).toEqual({ from: 9, to: 12 });
    setInlineAiRange(editor, null);
    expect(getInlineAiRange(editor.state)).toBeNull();
  });

  it("opens on Space only on an empty line", () => {
    make("<p>Text</p><p></p>");
    const onSpace = vi.fn(() => true);
    editor.registerPlugin(createInlineAiPlugin({ onSpaceOnEmptyLine: onSpace }));
    editor.commands.setTextSelection(3);
    expect(isOnEmptyLine(editor.state)).toBe(false);
    editor.commands.setTextSelection(7);
    expect(isOnEmptyLine(editor.state)).toBe(true);
    const ev = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    editor.view.someProp("handleKeyDown", (f) => f(editor.view, ev));
    expect(onSpace).toHaveBeenCalledTimes(1);
  });
});

describe("describeRequest", () => {
  it("labels requests", () => {
    expect(describeRequest({ action: "shorter" })).toBe("Make shorter");
    expect(describeRequest({ action: "translate", language: "Spanish" })).toBe("Translate to Spanish");
    expect(describeRequest({ action: "custom", instruction: "a poem" })).toBe("a poem");
  });
});
