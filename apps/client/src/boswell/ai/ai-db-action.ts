// BoswellOS AI panel (AGPL-3.0). Plain-words text for database proposal cards.
import type { AiAction } from "./ai-api";

export const isDraftAction = (a: AiAction) => a.type === "draft_reply";

export const isDbAction = (a: AiAction) =>
  a.type === "add_rows" || a.type === "update_rows" || a.type === "delete_rows";

const rowWord = (n: number) => `${n} row${n === 1 ? "" : "s"}`;

/** The label of the green button. */
export function confirmLabel(a: AiAction): string {
  if (a.type === "watch_page") return "Start watching";
  switch (a.type) {
    case "create_page":
      return "Confirm and create";
    case "append_to_page":
      return "Confirm and add";
    case "draft_reply":
      return "Have Ammon draft it";
    case "add_rows":
      return `Add ${rowWord(a.rows?.length ?? 0)}`;
    case "update_rows":
      return `Change ${rowWord(a.rows?.length ?? 0)}`;
    default:
      return `Move ${rowWord(a.rows?.length ?? 0)} to trash`;
  }
}

/** What happened, once the proposal was confirmed. */
export function doneText(a: AiAction): string {
  if (a.type === "watch_page") return "Now watching ";
  const n = a.result?.count ?? a.rows?.length ?? 0;
  switch (a.type) {
    case "create_page":
      return "Created ";
    case "append_to_page":
      return "Added to ";
    case "draft_reply":
      return "Asked Ammon to draft a reply. ";
    case "add_rows":
      return `Added ${rowWord(n)} to `;
    case "update_rows":
      return `Changed ${rowWord(n)} in `;
    default:
      return `Moved ${rowWord(n)} to the trash in `;
  }
}

/** A short note under a finished delete, so people know it can be reversed. */
export function undoHint(a: AiAction): string | null {
  if (a.type === "delete_rows") return "They are in the trash and can be restored.";
  return null;
}

export const canUndo = (a: AiAction) =>
  a.status === "done" && (a.type === "add_rows" || a.type === "delete_rows") && !!a.result?.rowIds?.length;

/** Plain words for where Ammon's draft job stands. */
export function draftStatusText(status?: string): string {
  switch (status) {
    case "done":
      return "The draft is ready.";
    case "failed":
      return "Ammon could not make the draft. Nothing was saved.";
    case "needs_approval":
      return "Waiting for your yes. Say yes or no in Grok.";
    default:
      return "Ammon is working on the draft.";
  }
}
