// BoswellOS page sharing (AGPL-3.0).
import { execCommandCopy } from "@docmost/editor-ext";

/** Puts text on the clipboard. False when the browser refuses (for example after a slow request on Safari). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the older way
  }
  try {
    execCommandCopy(text);
    return true;
  } catch {
    return false;
  }
}

/** How long ago, for "last opened". Falls back to the date for old values. */
export function roleLabelKey(role: "view" | "comment" | "edit") {
  return role === "edit"
    ? "Can edit"
    : role === "comment"
      ? "Can comment"
      : "Can view";
}
