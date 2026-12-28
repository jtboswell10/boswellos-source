// BoswellOS databases (AGPL-3.0).
import { OPTION_COLORS, type OptionColor } from "../types";

/** The ten contract colors mapped to Mantine theme colors. */
export const MANTINE_COLOR: Record<OptionColor, string> = {
  gray: "gray",
  red: "red",
  orange: "orange",
  yellow: "yellow",
  green: "green",
  teal: "teal",
  blue: "blue",
  indigo: "indigo",
  purple: "violet",
  pink: "pink",
};

export const COLOR_LABELS: Record<OptionColor, string> = {
  gray: "Gray",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  indigo: "Indigo",
  purple: "Purple",
  pink: "Pink",
};

export { OPTION_COLORS };

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** An id that matches ^[a-z0-9]{8}$. */
export function newOptionId(): string {
  const bytes = new Uint8Array(8);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let id = "";
  for (let i = 0; i < 8; i++) id += ALPHABET[bytes[i] % ALPHABET.length];
  return id;
}
