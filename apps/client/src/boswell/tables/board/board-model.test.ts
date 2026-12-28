// BoswellOS databases (AGPL-3.0).
import { describe, expect, it } from "vitest";
import type { TableProperty, TableRow } from "../types";
import {
  NO_VALUE_KEY,
  beforeForEdge,
  buildColumns,
  freshColumnName,
  planDrop,
} from "./board-model";

const OPTS = [
  { id: "todo0001", name: "To do", color: "gray" as const },
  { id: "doing001", name: "Doing", color: "blue" as const },
  { id: "done0001", name: "Done", color: "green" as const },
];
const G = "status01";
const prop = { id: G, type: "select", typeOptions: { options: OPTS } } as unknown as TableProperty;
const ids = new Set(OPTS.map((o) => o.id));

const row = (id: string, status?: string): TableRow => ({
  id,
  pageId: "p",
  cells: status ? { [G]: status } : {},
  position: id,
  rowPage: null,
  createdAt: "",
  updatedAt: "",
});

// Overall order: a(todo) b(doing) c(todo) d(none) e(doing) f(todo)
const rows = [
  row("a", "todo0001"),
  row("b", "doing001"),
  row("c", "todo0001"),
  row("d"),
  row("e", "doing001"),
  row("f", "todo0001"),
];

const plan = (rowId: string, columnKey: string, beforeRowId: string | null, reorderOk = true, usable?: (id: string) => boolean) =>
  planDrop({ rows, groupId: G, optionIds: ids, rowId, target: { columnKey, beforeRowId }, reorderOk, usable });

describe("buildColumns", () => {
  it("puts No value first, then options in order, with empty columns", () => {
    const cols = buildColumns([row("a", "todo0001"), row("d")], prop, true);
    expect(cols.map((c) => c.key)).toEqual([NO_VALUE_KEY, "todo0001", "doing001", "done0001"]);
    expect(cols.map((c) => c.rows.length)).toEqual([1, 1, 0, 0]);
  });

  it("counts an option that no longer exists as No value", () => {
    const cols = buildColumns([row("a", "gone0000"), row("b", "todo0001")], prop, true);
    expect(cols[0].rows.map((r) => r.id)).toEqual(["a"]);
  });

  it("hides an empty No value column only when the person cannot edit", () => {
    const some = [row("a", "todo0001")];
    expect(buildColumns(some, prop, true)[0].key).toBe(NO_VALUE_KEY);
    expect(buildColumns(some, prop, false)[0].key).toBe("todo0001");
    expect(buildColumns([row("x")], prop, false)[0].key).toBe(NO_VALUE_KEY);
  });

  it("keeps the order rows came in", () => {
    const cols = buildColumns(rows, prop, true);
    expect(cols.find((c) => c.key === "todo0001")?.rows.map((r) => r.id)).toEqual(["a", "c", "f"]);
  });
});

describe("planDrop", () => {
  it("top of another column goes before that column's first card in the overall order", () => {
    // doing is b, e. Before b: the row before b is a.
    expect(plan("d", "doing001", "b")).toEqual({ rowId: "d", cell: { value: "doing001" }, afterRowId: "a" });
  });

  it("top of a column whose first card is first overall gives null (first)", () => {
    expect(plan("b", "todo0001", "a")).toEqual({ rowId: "b", cell: { value: "todo0001" }, afterRowId: null });
  });

  it("bottom of a column goes directly after its last card", () => {
    expect(plan("d", "todo0001", null)).toEqual({ rowId: "d", cell: { value: "todo0001" }, afterRowId: "f" });
  });

  it("middle goes directly after the card above", () => {
    expect(plan("d", "todo0001", "c")).toEqual({ rowId: "d", cell: { value: "todo0001" }, afterRowId: "a" });
  });

  it("dropping into an empty column only changes the cell", () => {
    expect(plan("a", "done0001", null)).toEqual({ rowId: "a", cell: { value: "done0001" }, afterRowId: undefined });
  });

  it("moving to No value sets null", () => {
    expect(plan("a", NO_VALUE_KEY, null)?.cell).toEqual({ value: null });
  });

  it("reorders inside the same column without touching the cell", () => {
    // todo is a, c, f. Move a to the bottom: after f.
    expect(plan("a", "todo0001", null)).toEqual({ rowId: "a", cell: null, afterRowId: "f" });
    // Move f to the top: before a, nothing before a overall.
    expect(plan("f", "todo0001", "a")).toEqual({ rowId: "f", cell: null, afterRowId: null });
  });

  it("does nothing when a card is dropped where it already is", () => {
    expect(plan("c", "todo0001", "f")).toBeNull();
    expect(plan("c", "todo0001", "c")).toBeNull();
    expect(plan("f", "todo0001", null)).toBeNull();
    expect(plan("a", "todo0001", "c")).toBeNull();
  });

  it("without reorder only the column changes, and the same column does nothing", () => {
    expect(plan("d", "doing001", "b", false)).toEqual({ rowId: "d", cell: { value: "doing001" }, afterRowId: undefined });
    expect(plan("a", "todo0001", null, false)).toBeNull();
  });

  it("skips temporary ids when picking the row to go after", () => {
    const usable = (id: string) => id !== "c";
    // After c would be the answer; c is temporary, so it falls back to the row before it (b).
    expect(plan("d", "todo0001", "f", true, usable)).toEqual({ rowId: "d", cell: { value: "todo0001" }, afterRowId: "b" });
  });

  it("returns null for an unknown row", () => {
    expect(plan("zzz", "todo0001", null)).toBeNull();
  });
});

describe("beforeForEdge", () => {
  const col = [row("a"), row("b"), row("c")];
  it("top is the card itself, bottom is the next one", () => {
    expect(beforeForEdge(col, "x", "b", "top")).toBe("b");
    expect(beforeForEdge(col, "x", "b", "bottom")).toBe("c");
    expect(beforeForEdge(col, "x", "c", "bottom")).toBeNull();
  });
  it("skips the dragged card", () => {
    expect(beforeForEdge(col, "c", "b", "bottom")).toBeNull();
    expect(beforeForEdge(col, "a", "b", "top")).toBe("b");
  });
});

describe("freshColumnName", () => {
  it("adds a number only when the name is taken", () => {
    expect(freshColumnName("Status", ["Name"])).toBe("Status");
    expect(freshColumnName("Status", ["status"])).toBe("Status 2");
    expect(freshColumnName("Status", ["Status", "Status 2"])).toBe("Status 3");
  });
});
