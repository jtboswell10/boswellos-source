// BoswellOS layout (AGPL-3.0).
import { createStore } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { isIdList, OPEN_SPACES_KEY, openSpacesAtom, readStored, withSpaceOpen } from "./sidebar-state";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("remembers open spaces and ignores anything else in storage", () => {
  createStore().set(openSpacesAtom, ["a"]);
  expect(readStored(OPEN_SPACES_KEY, isIdList, [])).toEqual(["a"]);
  for (const bad of ["{broken", '{"a":1}', "[1]"]) {
    localStorage.setItem(OPEN_SPACES_KEY, bad);
    expect(readStored(OPEN_SPACES_KEY, isIdList, [])).toEqual([]);
  }
});

it("still works when storage is blocked", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, clear() {} });
  expect(readStored(OPEN_SPACES_KEY, isIdList, [])).toEqual([]);
  const store = createStore();
  store.set(openSpacesAtom, ["a"]);
  expect(store.get(openSpacesAtom)).toEqual(["a"]);
});

it("opens, closes and forgets the oldest past fifty", () => {
  expect(withSpaceOpen(["a", "b"], "a", true)).toEqual(["b", "a"]);
  expect(withSpaceOpen(["a", "b"], "a", false)).toEqual(["b"]);
  const many = withSpaceOpen(Array.from({ length: 50 }, (_, i) => String(i)), "new", true);
  expect([many.length, many[0], many[49]]).toEqual([50, "1", "new"]);
});
