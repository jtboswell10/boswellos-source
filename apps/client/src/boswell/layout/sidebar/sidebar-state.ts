// BoswellOS layout (AGPL-3.0). What is open in the menu, remembered in this browser.
import { atom } from "jotai";

export const OPEN_SPACES_KEY = "boswell-menu-open-spaces";
export const MORE_OPEN_KEY = "boswell-menu-more-open";
const MAX_REMEMBERED = 50;

export function readStored<T>(key: string, isValid: (v: unknown) => v is T, fallback: T): T {
  // Storage can be blocked or hold something else; the menu must still work.
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function storedAtom<T>(key: string, isValid: (v: unknown) => v is T, fallback: T) {
  const base = atom(readStored(key, isValid, fallback));
  return atom(
    (get) => get(base),
    (_get, set, value: T) => {
      set(base, value);
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // kept for this visit only
      }
    },
  );
}

export const isIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((id) => typeof id === "string");
const isBoolean = (v: unknown): v is boolean => typeof v === "boolean";

export const openSpacesAtom = storedAtom<string[]>(OPEN_SPACES_KEY, isIdList, []);
export const moreOpenAtom = storedAtom<boolean>(MORE_OPEN_KEY, isBoolean, false);

export function withSpaceOpen(ids: string[], id: string, open: boolean) {
  const rest = ids.filter((other) => other !== id);
  return open ? [...rest, id].slice(-MAX_REMEMBERED) : rest;
}
