// BoswellOS databases (AGPL-3.0).
import { describe, expect, it } from "vitest";
import {
  allRows,
  applyCellPatch,
  insertRows,
  makeTempRow,
  mergeServerMeta,
  moveRow,
  patchRow,
  removeRows,
  replaceRows,
  swapRow,
  totalOf,
  type RowsData,
} from "./cache";
import type { TableRow } from "./types";

const row = (id: string, cells: TableRow["cells"] = {}): TableRow => ({
  id,
  pageId: "p",
  cells,
  position: id,
  rowPage: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

const data = (): RowsData => ({
  pageParams: [0, 3],
  pages: [
    { items: [row("a", { t: "A" }), row("b"), row("c")], total: 5, offset: 0, limit: 3 },
    { items: [row("d"), row("e")], total: 5, offset: 3, limit: 3 },
  ],
});

const ids = (d: RowsData) => allRows(d).map((r) => r.id);

describe("applyCellPatch", () => {
  it("sets, replaces and clears keys without touching the input", () => {
    const before = { a: "x", b: 1 as number };
    const after = applyCellPatch(before, { a: null, b: 2, c: true });
    expect(after).toEqual({ b: 2, c: true });
    expect(before).toEqual({ a: "x", b: 1 });
  });
});

describe("patchRow", () => {
  it("changes only that row and keeps the others identical", () => {
    const d = data();
    const next = patchRow(d, "a", { t: "B", n: 4 });
    expect(allRows(next)[0].cells).toEqual({ t: "B", n: 4 });
    expect(allRows(next)[1]).toBe(allRows(d)[1]);
    expect(allRows(d)[0].cells).toEqual({ t: "A" });
  });
  it("clears a key with null", () => {
    expect(allRows(patchRow(data(), "a", { t: null }))[0].cells).toEqual({});
  });
});

describe("removeRows", () => {
  it("removes across pages and lowers the total", () => {
    const next = removeRows(data(), ["b", "e", "nope"]);
    expect(ids(next)).toEqual(["a", "c", "d"]);
    expect(totalOf(next)).toBe(3);
  });
});

describe("insertRows", () => {
  it("appends to the last page when there is no anchor", () => {
    const next = insertRows(data(), [row("n")]);
    expect(ids(next)).toEqual(["a", "b", "c", "d", "e", "n"]);
    expect(totalOf(next)).toBe(6);
  });
  it("inserts after an anchor", () => {
    expect(ids(insertRows(data(), [row("n")], "a"))).toEqual(["a", "n", "b", "c", "d", "e"]);
    expect(ids(insertRows(data(), [row("n")], "d"))).toEqual(["a", "b", "c", "d", "n", "e"]);
  });
  it("falls back to the end for an unknown anchor, and ignores no rows", () => {
    expect(ids(insertRows(data(), [row("n")], "zzz")).pop()).toBe("n");
    const d = data();
    expect(insertRows(d, [])).toBe(d);
  });
});

describe("moveRow", () => {
  it("moves a row after another and keeps page sizes", () => {
    const next = moveRow(data(), "a", "d");
    expect(ids(next)).toEqual(["b", "c", "d", "a", "e"]);
    expect(next.pages.map((p) => p.items.length)).toEqual([3, 2]);
  });
  it("moves to the front with a null anchor", () => {
    expect(ids(moveRow(data(), "e", null))).toEqual(["e", "a", "b", "c", "d"]);
  });
  it("ignores an unknown row", () => {
    const d = data();
    expect(moveRow(d, "zzz", null)).toBe(d);
  });
});

describe("temporary rows", () => {
  it("swapRow keeps local cells and takes the server row's metadata", () => {
    const temp = makeTempRow("p", { t: "typed" });
    const d: RowsData = { pageParams: [0], pages: [{ items: [temp], total: 1, offset: 0, limit: 200 }] };
    const server = { ...row("real-1", { t: "typed" }), position: "a0" };
    const next = swapRow(patchRow(d, temp.id, { n: 9 }), temp.id, server);
    expect(allRows(next)[0].id).toBe("real-1");
    expect(allRows(next)[0].position).toBe("a0");
    expect(allRows(next)[0].cells).toEqual({ t: "typed", n: 9 });
  });
  it("makes unique ids that look temporary and skips null cells", () => {
    const a = makeTempRow("p", { x: null, y: "k" });
    const b = makeTempRow("p");
    expect(a.id).not.toBe(b.id);
    expect(a.id.startsWith("tmp-")).toBe(true);
    expect(a.cells).toEqual({ y: "k" });
  });
});

describe("server replies", () => {
  it("replaceRows swaps whole rows that are loaded", () => {
    const next = replaceRows(data(), [row("b", { t: "S" }), row("zzz")]);
    expect(allRows(next)[1].cells).toEqual({ t: "S" });
    expect(ids(next)).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("mergeServerMeta keeps local cells", () => {
    const server = { ...row("a", { t: "from server" }), rowPage: { id: "p1", slugId: "s1", title: "T", icon: null } };
    const next = mergeServerMeta(data(), server);
    expect(allRows(next)[0].cells).toEqual({ t: "A" });
    expect(allRows(next)[0].rowPage?.slugId).toBe("s1");
  });
  it("totalOf an empty cache is 0", () => {
    expect(totalOf(undefined)).toBe(0);
    expect(totalOf({ pages: [], pageParams: [] })).toBe(0);
  });
});
