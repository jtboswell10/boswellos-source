// BoswellOS page sharing (AGPL-3.0).
// The extensions a guest's editor uses. The schema is the member editor's, so
// opening a page never loses a node or mark; what a guest must not use is
// swapped for a quiet "Not shared with you" view, or left out when it only adds
// menus and shortcuts. Nothing here calls a workspace API.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { LinkExtension } from "@docmost/editor-ext";
import { mainExtensions } from "@/features/editor/extensions/extensions";
import { guestFileViews } from "./guest-files";
import {
  GuestMentionView,
  NotSharedView,
  PlainContentView,
} from "./guest-views";

/** Extensions that only add menus, shortcuts, paste helpers or drag handles. They add no node or mark. */
const LEFT_OUT = new Set([
  "globalDragHandle",
  "slash-command",
  "emoji-command",
  "table-drag-and-drop",
  "table-handle-commands",
  "integrationPasteMenu",
  "linkPasteMenu",
  "basePasteMenu",
  "diagramClipboard",
  "markdownClipboard",
  "searchAndReplace",
  "placeholder",
  "characterCount",
]);

/** Nodes that read other pages, other people or uploads. They stay in the page and show as a placeholder. */
export const NOT_SHARED_NODES = new Set([
  "subpages",
  "recentlyUpdated",
  "itemsByLabel",
  "integrationCard",
  "integrationMention",
  "linkCard",
  "linkMention",
  "microsoftFile",
  "microsoftFolder",
  "transclusionReference",
  "base",
  "drawio",
  "excalidraw",
  "templatePlaceholder",
]);

/** Nodes a guest can't paste in. */
const NOT_PASTED = new Set([
  ...NOT_SHARED_NODES,
  "mention",
  "image",
  "video",
  "audio",
  "pdf",
  "attachment",
  "transclusionSource",
]);

function withoutNodes(fragment: Fragment, blocked: Set<string>): Fragment {
  const kept: PMNode[] = [];
  fragment.forEach((node) => {
    if (blocked.has(node.type.name)) return;
    kept.push(node.content.size ? node.copy(withoutNodes(node.content, blocked)) : node);
  });
  return Fragment.fromArray(kept);
}

/**
 * A guest can't take a "Not shared with you" block out of the page: it holds
 * content they can't see. Changes that come from other editors always go through.
 */
const ProtectUnseen = Extension.create({
  name: "guestProtectUnseen",
  addProseMirrorPlugins() {
    const isUnseen = (node: PMNode) =>
      NOT_SHARED_NODES.has(node.type.name);
    const count = (doc: PMNode) => {
      let n = 0;
      doc.descendants((node) => {
        if (isUnseen(node)) n++;
      });
      return n;
    };
    return [
      new Plugin({
        key: new PluginKey("guestProtectUnseen"),
        filterTransaction(tr, state) {
          if (!tr.docChanged || isChangeOrigin(tr)) return true;
          let touched = false;
          tr.steps.forEach((step, i) => {
            if (touched) return;
            step.getMap().forEach((from, to) => {
              if (touched || to <= from) return;
              tr.docs[i].nodesBetween(from, to, (node) => {
                if (isUnseen(node)) touched = true;
              });
            });
          });
          return !touched || count(tr.doc) >= count(state.doc);
        },
      }),
    ];
  },
});

/** Keeps pasted content to what a guest may add. */
const GuestPaste = Extension.create({
  name: "guestPaste",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("guestPaste"),
        props: {
          transformPasted: (slice) =>
            new Slice(
              withoutNodes(slice.content, NOT_PASTED),
              slice.openStart,
              slice.openEnd,
            ),
        },
      }),
    ];
  },
});

const renderer = (view: any) => () => ReactNodeViewRenderer(view);

function forGuest(ext: any) {
  if (LEFT_OUT.has(ext.name)) return null;
  if (ext.name === "link") {
    // the member editor's link view looks up page titles; a guest gets a plain link
    return LinkExtension.configure({
      openOnClick: true,
      HTMLAttributes: { target: "_blank", rel: "noopener noreferrer nofollow" },
    });
  }
  if (ext.name === "mention") {
    return ext.extend({
      addProseMirrorPlugins: () => [],
      addNodeView: renderer(GuestMentionView),
    });
  }
  if (ext.name === "transclusionSource") {
    return ext.extend({ addNodeView: renderer(PlainContentView) });
  }
  if (ext.name in guestFileViews) {
    const view = guestFileViews[ext.name];
    return ext.extend({
      addNodeView: () =>
        ReactNodeViewRenderer(view, {
          // the player's own controls get their clicks, as in the member editor
          ...(ext.name === "audio" && {
            stopEvent: ({ event }) => {
              if (event.type.startsWith("drag") || event.type === "drop") return false;
              return !!(event.target as HTMLElement | null)?.closest?.("[data-audio-controls]");
            },
          }),
        }),
    });
  }
  if (NOT_SHARED_NODES.has(ext.name)) {
    return ext.extend({
      addProseMirrorPlugins: () => [],
      addNodeView: renderer(NotSharedView),
    });
  }
  return ext;
}

export const guestExtensions: any[] = [
  ...(mainExtensions as any[]).map(forGuest).filter(Boolean),
  ProtectUnseen,
  GuestPaste,
];
