// BoswellOS page sharing (AGPL-3.0).
// A guest's editor must know every node and mark the member editor knows.
// If it didn't, opening the page would make Yjs delete what it can't read from
// the real page.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MantineProvider } from "@mantine/core";
import { installDomStubs } from "@/boswell/tables/test-support";

vi.mock("@/main.tsx", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  return { queryClient: new QueryClient() };
});

import { mainExtensions } from "@/features/editor/extensions/extensions";
import { guestExtensions, NOT_SHARED_NODES } from "./guest-extensions";
import { Editor as ReactEditor, EditorContent } from "@tiptap/react";
import { GuestReadonlyBody } from "./guest-editor";
import { GuestFilesContext, guestFileUrl } from "./guest-files";

const editors: Editor[] = [];
function make(extensions: any[], content?: JSONContent) {
  const editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions,
    content,
  });
  editors.push(editor);
  return editor;
}

beforeAll(() => {
  installDomStubs();
  class Noop {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", Noop);
});
afterEach(() => {
  cleanup();
  editors.splice(0).forEach((e) => e.destroy());
});

describe("guest editor schema", () => {
  it("contains every node and mark name of the member editor, with the same attributes", () => {
    const member = make(mainExtensions).schema;
    const guest = make(guestExtensions).schema;

    expect(Object.keys(guest.nodes).sort()).toEqual(Object.keys(member.nodes).sort());
    expect(Object.keys(guest.marks).sort()).toEqual(Object.keys(member.marks).sort());

    const attrNames = (types: Record<string, any>) =>
      Object.fromEntries(Object.entries(types).map(([k, v]) => [k, Object.keys(v.attrs).sort()]));
    expect(attrNames(guest.nodes)).toEqual(attrNames(member.nodes));
    expect(attrNames(guest.marks)).toEqual(attrNames(member.marks));
    // a few the schema must never lose
    for (const name of ["comment", "link", "mention", "image", "transclusionSource", "base", "drawio"]) {
      expect(name in guest.nodes || name in guest.marks).toBe(true);
    }
  });

  it("keeps every kind of node in the document when the page opens", () => {
    const member = make(mainExtensions);
    const blocks: JSONContent[] = [];
    for (const [name, type] of Object.entries(member.schema.nodes)) {
      if (["doc", "text", "paragraph", "listItem", "taskItem"].includes(name)) continue;
      if (!type.isBlock || type.spec.group === undefined) continue;
      const node = type.createAndFill();
      if (node) blocks.push(node.toJSON());
    }
    expect(blocks.length).toBeGreaterThan(30);
    const doc: JSONContent = { type: "doc", content: blocks };

    const asMember = make(mainExtensions, doc);
    const asGuest = make(guestExtensions, doc);
    const names = (e: Editor) => {
      const out: string[] = [];
      e.state.doc.descendants((n) => {
        out.push(n.type.name);
      });
      return out.filter((n) => n !== "paragraph").sort();
    };
    expect(names(asGuest)).toEqual(names(asMember));
  });

  it("keeps a comment mark and a mention in the document", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "marked", marks: [{ type: "comment", attrs: { commentId: "c1", resolved: false } }] },
            { type: "mention", attrs: { id: "m1", label: "Dana", entityType: "user", entityId: "u1" } },
          ],
        },
      ],
    };
    const guest = make(guestExtensions, doc);
    const json = JSON.stringify(guest.getJSON());
    expect(json).toContain('"commentId":"c1"');
    expect(json).toContain('"entityId":"u1"');
  });
});

describe("what a guest is not shown", () => {
  it("renders 'Not shared with you' for what reads other pages, and still holds the node", async () => {
    const member = make(mainExtensions);
    const content: JSONContent[] = [];
    for (const name of ["subpages", "transclusionReference", "base", "drawio", "recentlyUpdated"]) {
      content.push(member.schema.nodes[name].createAndFill()!.toJSON());
    }
    await act(async () => {
      render(
        <MantineProvider env="test">
          <GuestReadonlyBody content={{ type: "doc", content }} />
        </MantineProvider>,
      );
    });
    expect((await screen.findAllByText("Not shared with you")).length).toBe(5);
  });

  it("lists exactly the nodes that are swapped out", () => {
    expect([...NOT_SHARED_NODES].sort()).toEqual(
      [
        "base", "drawio", "excalidraw", "integrationCard", "integrationMention",
        "itemsByLabel", "linkCard", "linkMention", "microsoftFile", "microsoftFolder",
        "recentlyUpdated", "subpages", "templatePlaceholder", "transclusionReference",
      ].sort(),
    );
  });

  it("does not let a guest's edit delete a placeholder block", () => {
    const member = make(mainExtensions);
    const doc: JSONContent = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "hello" }] },
        member.schema.nodes.subpages.createAndFill()!.toJSON(),
        { type: "paragraph", content: [{ type: "text", text: "bye" }] },
      ],
    };
    const guest = make(guestExtensions, doc);
    const countSubpages = () => {
      let n = 0;
      guest.state.doc.descendants((node) => {
        if (node.type.name === "subpages") n++;
      });
      return n;
    };
    expect(countSubpages()).toBe(1);
    // try to wipe the whole page
    guest.commands.setTextSelection({ from: 0, to: guest.state.doc.content.size });
    guest.commands.deleteSelection();
    expect(countSubpages()).toBe(1);
    // ordinary typing still works
    guest.commands.setTextSelection(2);
    guest.commands.insertContent("x");
    expect(guest.state.doc.textContent).toContain("x");
  });
});

describe("files on a guest's page", () => {
  const id = "01a2439a-72f6-7204-b55c-7a8de9885760";

  it("rewrites only the site's own file addresses", () => {
    expect(guestFileUrl(`/api/files/${id}/a%20b.png`, "g1")).toBe(`/api/guest/g1/files/${id}/a%20b.png`);
    expect(guestFileUrl(`/files/${id}/a.png`, "g1")).toBe(`/api/guest/g1/files/${id}/a.png`);
    for (const url of [`/api/guest/g1/files/${id}/a.png`, "https://example.com/a.png"]) {
      expect(guestFileUrl(url, "g1")).toBe(url);
    }
    expect(guestFileUrl(`/api/files/${id}/a.png`, null)).toBe(`/api/files/${id}/a.png`);
  });

  it("shows the guest address, leaves the document alone, and hides a file that won't load", async () => {
    const src = `/api/files/${id}/bed.png`;
    const editor = new ReactEditor({
      extensions: guestExtensions,
      content: { type: "doc", content: [{ type: "image", attrs: { src, attachmentId: id } }] },
    });
    editors.push(editor);
    const { container } = render(
      <MantineProvider env="test">
        <GuestFilesContext.Provider value="g1">
          <EditorContent editor={editor} />
        </GuestFilesContext.Provider>
      </MantineProvider>,
    );
    const img = await waitFor(() => {
      const el = container.querySelector<HTMLImageElement>(`img[src*="${id}"]`);
      expect(el).toBeTruthy();
      return el!;
    });
    expect(img.getAttribute("src")).toContain(`/api/guest/g1/files/${id}/bed.png`);
    expect(JSON.stringify(editor.getJSON())).toContain(`"src":"${src}"`);
    fireEvent.error(img);
    expect(await screen.findByText("Not shared with you")).toBeTruthy();
    expect(JSON.stringify(editor.getJSON())).toContain(`"src":"${src}"`);
  });
});
