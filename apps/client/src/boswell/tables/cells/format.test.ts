// BoswellOS databases (AGPL-3.0).
import { describe, expect, it } from "vitest";
import {
  cellToText,
  clampWidth,
  cleanCellValue,
  emailHref,
  filterOptions,
  formatDateValue,
  formatNumber,
  hasOptionNamed,
  hrefFor,
  isEmptyCell,
  isValidEmail,
  joinDateTime,
  nextOptionColor,
  normalizeDateValue,
  numberToInput,
  parseCellText,
  parseNumberInput,
  phoneHref,
  pillStyle,
  splitDateTime,
  toggleId,
  urlHref,
  visibleProperties,
  widthFor,
} from "./format";
import type { SelectOption, TableProperty } from "../types";

const prop = (id: string, extra: Partial<TableProperty> = {}): TableProperty => ({
  id,
  pageId: "p1",
  name: id,
  type: "text",
  position: id,
  isPrimary: false,
  typeOptions: null,
  ...extra,
});

describe("isEmptyCell", () => {
  it.each([
    [undefined, true],
    [null, true],
    ["", true],
    ["   ", true],
    [[], true],
    [NaN, true],
    [{ start: "" }, true],
    [{ pageId: "" }, true],
    ["a", false],
    [0, false],
    [false, false],
    [["x"], false],
    [{ start: "2026-01-01" }, false],
    [{ pageId: "abc" }, false],
  ])("%j -> %s", (value, expected) => {
    expect(isEmptyCell(value)).toBe(expected);
  });
});

describe("cleanCellValue", () => {
  it("never returns an empty string, empty array or NaN", () => {
    expect(cleanCellValue("text", "")).toBeNull();
    expect(cleanCellValue("text", "  ")).toBeNull();
    expect(cleanCellValue("multiSelect", [])).toBeNull();
    expect(cleanCellValue("number", NaN)).toBeNull();
    expect(cleanCellValue("number", Infinity)).toBeNull();
    expect(cleanCellValue("select", "")).toBeNull();
  });
  it("keeps real values", () => {
    expect(cleanCellValue("text", "hello")).toBe("hello");
    expect(cleanCellValue("number", 0)).toBe(0);
    expect(cleanCellValue("number", -4.5)).toBe(-4.5);
    expect(cleanCellValue("select", "abc12345")).toBe("abc12345");
  });
  it("treats unchecked as an empty cell", () => {
    expect(cleanCellValue("checkbox", true)).toBe(true);
    expect(cleanCellValue("checkbox", false)).toBeNull();
  });
  it("dedupes multi select and drops junk", () => {
    expect(cleanCellValue("multiSelect", ["a", "b", "a", "", 3])).toEqual(["a", "b"]);
  });
  it("drops an empty end date", () => {
    expect(cleanCellValue("date", { start: "2026-01-02", end: "" })).toEqual({ start: "2026-01-02" });
    expect(cleanCellValue("date", { start: "" })).toBeNull();
  });
  it("keeps only pageId on a page cell", () => {
    expect(cleanCellValue("page", { pageId: "x", extra: 1 })).toEqual({ pageId: "x" });
    expect(cleanCellValue("page", { pageId: "" })).toBeNull();
  });
});

describe("numbers", () => {
  it("formats each style", () => {
    expect(formatNumber(1234.5, "plain")).toBe("1234.5");
    expect(formatNumber(1234567.891, "comma")).toBe("1,234,567.891");
    expect(formatNumber(1234.5, "currency")).toBe("$1,234.50");
    expect(formatNumber(-5, "currency")).toBe("-$5.00");
    expect(formatNumber(50, "percent")).toBe("50%");
    expect(formatNumber(0, "plain")).toBe("0");
  });
  it("defaults to plain and tolerates missing values", () => {
    expect(formatNumber(7)).toBe("7");
    expect(formatNumber(null)).toBe("");
    expect(formatNumber(undefined)).toBe("");
    expect(formatNumber(NaN)).toBe("");
  });
  it("parses what people type", () => {
    expect(parseNumberInput("42")).toEqual({ ok: true, value: 42 });
    expect(parseNumberInput(" -3.5 ")).toEqual({ ok: true, value: -3.5 });
    expect(parseNumberInput("1,234.5")).toEqual({ ok: true, value: 1234.5 });
    expect(parseNumberInput("$12")).toEqual({ ok: true, value: 12 });
    expect(parseNumberInput("50%")).toEqual({ ok: true, value: 50 });
    expect(parseNumberInput(".5")).toEqual({ ok: true, value: 0.5 });
    expect(parseNumberInput("1e3")).toEqual({ ok: true, value: 1000 });
    expect(parseNumberInput("")).toEqual({ ok: true, value: null });
    expect(parseNumberInput("   ")).toEqual({ ok: true, value: null });
  });
  it("rejects text", () => {
    expect(parseNumberInput("abc").ok).toBe(false);
    expect(parseNumberInput("12abc").ok).toBe(false);
    expect(parseNumberInput("1.2.3").ok).toBe(false);
    expect(parseNumberInput("--1").ok).toBe(false);
  });
  it("round trips through the edit box", () => {
    expect(parseNumberInput(numberToInput(0.1)).value).toBe(0.1);
    expect(numberToInput(undefined)).toBe("");
  });
});

describe("dates", () => {
  it("splits date only and datetime", () => {
    expect(splitDateTime("2026-12-06")).toEqual({ date: "2026-12-06", time: null });
    expect(splitDateTime(undefined)).toEqual({ date: null, time: null });
    expect(splitDateTime("garbage")).toEqual({ date: null, time: null });
    const local = joinDateTime("2026-12-06", "15:30");
    expect(splitDateTime(local)).toEqual({ date: "2026-12-06", time: "15:30" });
  });
  it("joins without a time as the plain date", () => {
    expect(joinDateTime("2026-12-06", null)).toBe("2026-12-06");
    expect(joinDateTime("2026-12-06", "")).toBe("2026-12-06");
  });
  it("formats a date, a range and times", () => {
    expect(formatDateValue({ start: "2026-12-06" })).toBe("Dec 6, 2026");
    expect(formatDateValue({ start: "2026-12-06", end: "2026-12-09" })).toBe(
      "Dec 6, 2026 → Dec 9, 2026",
    );
    expect(formatDateValue({ start: joinDateTime("2026-12-06", "15:30") }, true)).toBe(
      "Dec 6, 2026 3:30 PM",
    );
    expect(formatDateValue({ start: joinDateTime("2026-12-06", "15:30") }, false)).toBe("Dec 6, 2026");
    expect(formatDateValue(null)).toBe("");
    expect(formatDateValue({ start: "" })).toBe("");
  });
  it("drops an end before the start", () => {
    expect(normalizeDateValue({ start: "2026-12-06", end: "2026-12-01" })).toEqual({ start: "2026-12-06" });
    expect(normalizeDateValue({ start: "2026-12-06", end: "2026-12-06" })).toEqual({
      start: "2026-12-06",
      end: "2026-12-06",
    });
  });
});

describe("links", () => {
  it("adds https to bare addresses", () => {
    expect(urlHref("example.com")).toBe("https://example.com/");
    expect(urlHref("http://a.org/x?y=1")).toBe("http://a.org/x?y=1");
  });
  it("refuses unsafe schemes", () => {
    expect(urlHref("javascript:alert(1)")).toBeNull();
    expect(urlHref("data:text/html,hi")).toBeNull();
    expect(urlHref("ftp://x.org")).toBeNull();
  });
  it("builds mailto and tel links", () => {
    expect(emailHref("a@b.co")).toBe("mailto:a@b.co");
    expect(emailHref("nope")).toBeNull();
    expect(phoneHref("(832) 430-6855")).toBe("tel:8324306855");
    expect(phoneHref("+1 832 430 6855")).toBe("tel:+18324306855");
    expect(phoneHref("none")).toBeNull();
    expect(hrefFor("email", "a@b.co")).toBe("mailto:a@b.co");
    expect(hrefFor("text", "a")).toBeNull();
  });
  it("checks emails loosely", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail(" a@b.co ")).toBe(true);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a b@c.d")).toBe(false);
  });
});

describe("parseCellText", () => {
  it("text keeps spaces and newlines, clears when blank", () => {
    expect(parseCellText("text", "a\nb")).toEqual({ ok: true, value: "a\nb" });
    expect(parseCellText("text", "  ")).toEqual({ ok: true, value: null });
  });
  it("validates email, url and phone", () => {
    expect(parseCellText("email", "x@y.zz").ok).toBe(true);
    expect(parseCellText("email", "x@y").ok).toBe(false);
    expect(parseCellText("email", "").value).toBeNull();
    expect(parseCellText("url", "example.com").ok).toBe(true);
    expect(parseCellText("url", "javascript:1").ok).toBe(false);
    expect(parseCellText("phone", "+1 (832) 430-6855").ok).toBe(true);
    expect(parseCellText("phone", "call me").ok).toBe(false);
    expect(parseCellText("number", "x").ok).toBe(false);
    expect(parseCellText("date", "x").ok).toBe(false);
  });
});

describe("select options", () => {
  const opts: SelectOption[] = [
    { id: "a1", name: "Open", color: "green" },
    { id: "b2", name: "Closed", color: "red" },
    { id: "c3", name: "On hold", color: "gray" },
  ];
  it("filters by name, case-insensitively", () => {
    expect(filterOptions(opts, "o").map((o) => o.id)).toEqual(["a1", "b2", "c3"]);
    expect(filterOptions(opts, "HOLD").map((o) => o.id)).toEqual(["c3"]);
    expect(filterOptions(opts, "  ")).toBe(opts);
    expect(filterOptions(opts, "zzz")).toEqual([]);
  });
  it("knows when a name exists", () => {
    expect(hasOptionNamed(opts, " open ")).toBe(true);
    expect(hasOptionNamed(opts, "Opened")).toBe(false);
  });
  it("toggles ids", () => {
    expect(toggleId(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleId(["a", "b"], "a")).toEqual(["b"]);
  });
  it("picks a palette color and falls back to gray", () => {
    expect(["gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink"]).toContain(
      nextOptionColor(opts),
    );
    expect(pillStyle("blue").background).toContain("blue");
    expect(pillStyle("not-a-color").background).toContain("gray");
  });
});

describe("cellToText", () => {
  const select = prop("s", {
    type: "select",
    typeOptions: { options: [{ id: "a1", name: "Open", color: "green" }] },
  });
  it("describes every type", () => {
    expect(cellToText(prop("t"), "hi")).toBe("hi");
    expect(cellToText(prop("n", { type: "number", typeOptions: { format: "currency" } }), 3)).toBe("$3.00");
    expect(cellToText(prop("c", { type: "checkbox" }), true)).toBe("Checked");
    expect(cellToText(prop("c", { type: "checkbox" }), undefined)).toBe("Unchecked");
    expect(cellToText(prop("d", { type: "date" }), { start: "2026-12-06" })).toBe("Dec 6, 2026");
    expect(cellToText(select, "a1")).toBe("Open");
    expect(cellToText(select, "gone")).toBe("");
    expect(cellToText({ ...select, type: "multiSelect" }, ["a1", "gone"])).toBe("Open");
    expect(cellToText(prop("p", { type: "page" }), { pageId: "x" }, () => "Home")).toBe("Home");
    expect(cellToText(prop("t"), undefined)).toBe("");
  });
});

describe("columns of a view", () => {
  const props = [
    prop("title", { isPrimary: true, position: "a" }),
    prop("b", { position: "b" }),
    prop("c", { position: "c" }),
    prop("d", { position: "d" }),
  ];
  it("keeps the title first and in base order by default", () => {
    expect(visibleProperties(props, [], []).map((p) => p.id)).toEqual(["title", "b", "c", "d"]);
    expect(visibleProperties(props, undefined, undefined).map((p) => p.id)).toEqual(["title", "b", "c", "d"]);
  });
  it("applies order, with unlisted columns after", () => {
    expect(visibleProperties(props, [], ["d", "b"]).map((p) => p.id)).toEqual(["title", "d", "b", "c"]);
  });
  it("hides columns but never the title", () => {
    expect(visibleProperties(props, ["c", "title"], []).map((p) => p.id)).toEqual(["title", "b", "d"]);
  });
  it("ignores order and hidden ids that no longer exist", () => {
    expect(visibleProperties(props, ["zz"], ["yy", "c"]).map((p) => p.id)).toEqual(["title", "c", "b", "d"]);
  });
  it("clamps widths and falls back to type defaults", () => {
    expect(clampWidth(10)).toBe(80);
    expect(clampWidth(5000)).toBe(800);
    expect(clampWidth(200.4)).toBe(200);
    expect(widthFor(props[1], { b: 300 })).toBe(300);
    expect(widthFor(props[1], { b: 1 })).toBe(80);
    expect(widthFor(props[0], undefined)).toBe(260);
    expect(widthFor(prop("n", { type: "number" }), {})).toBe(140);
  });
});
