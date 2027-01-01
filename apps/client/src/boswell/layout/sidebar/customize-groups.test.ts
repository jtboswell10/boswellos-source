// BoswellOS layout (AGPL-3.0).
import { expect, it } from "vitest";
import { moveSpace, stepSpace, type Groups } from "./customize-groups";

const groups: Groups = { main: ["a", "b", "c"], more: ["d"], hidden: ["e"] };

it("moves a space between groups, before another or last", () => {
  expect(moveSpace(groups, "d", "main", "b")).toEqual({
    main: ["a", "d", "b", "c"],
    more: [],
    hidden: ["e"],
  });
  expect(moveSpace(groups, "a", "hidden").hidden).toEqual(["e", "a"]);
  expect(moveSpace(groups, "e", "main", "gone").main).toEqual(["a", "b", "c", "e"]);
  expect(moveSpace(groups, "a", "main", "a")).toBe(groups);
  expect(moveSpace(groups, "nobody", "main")).toBe(groups);
});

it("moves one place and stops at the ends", () => {
  expect(stepSpace(groups, "b", -1).main).toEqual(["b", "a", "c"]);
  expect(stepSpace(groups, "b", 1).main).toEqual(["a", "c", "b"]);
  expect(stepSpace(groups, "a", -1)).toBe(groups);
  expect(stepSpace(groups, "c", 1)).toBe(groups);
  expect(stepSpace(groups, "d", 1)).toBe(groups);
});
