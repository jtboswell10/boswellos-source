import { describe, expect, it } from "vitest";
import { splitSpaces } from "./split-spaces";

const make = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `S${i}`, isPersonal: i === 0 }));
const ids = (list: { id: string }[]) => list.map((s) => s.id);
const none = { pinned: null, hidden: [], suggested: [] };

describe("splitSpaces", () => {
  it("shows everything when there are few, private space last", () => {
    const r = splitSpaces(make(3), none);
    expect(ids(r.main)).toEqual(["s1", "s2", "s0"]);
    expect(r.more).toEqual([]);
  });
  it("uses the busiest spaces when there are many", () => {
    const r = splitSpaces(make(12), { ...none, suggested: ["s9", "s0", "s3", "s4", "s5", "s6"] });
    expect(ids(r.main)).toEqual(["s9", "s3", "s4", "s5", "s0"]);
    expect(r.more).toHaveLength(7);
  });
  it("never leaves the menu empty", () => {
    expect(ids(splitSpaces(make(12), none).main)).toEqual(["s1", "s2", "s3", "s4", "s0"]);
  });
  it("follows the person's order, drops lost spaces and keeps hidden out", () => {
    const r = splitSpaces(make(5), { pinned: ["s3", "gone", "s1", "s2"], hidden: ["s2"], suggested: [] });
    expect(ids(r.main)).toEqual(["s3", "s1"]);
    expect(ids(r.more)).toEqual(["s0", "s4"]);
    expect(ids(r.hidden)).toEqual(["s2"]);
  });
});
