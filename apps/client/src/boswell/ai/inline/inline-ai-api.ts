// BoswellOS inline writing help (AGPL-3.0). The editor's "Ask AI" actions and
// the call to POST /api/boswell-ai/write/stream.
import { streamSse, type AiModelKey, type AiUsage } from "../ai-api";

export type WriteAction =
  | "improve"
  | "fix"
  | "shorter"
  | "longer"
  | "simplify"
  | "tone"
  | "translate"
  | "summarize"
  | "continue"
  | "custom";

export type WriteTone = "friendly" | "professional" | "warm";

export interface WriteRequest {
  action: WriteAction;
  text?: string;
  context?: string;
  instruction?: string;
  tone?: WriteTone;
  language?: string;
  pageId?: string;
  model: AiModelKey;
}

export type WriteEvent =
  | { event: "text"; data: { delta: string } }
  | { event: "done"; data: { costUsd: number; usage: AiUsage; truncated?: boolean } }
  | {
      event: "error";
      data: { code: string; message: string; scope?: "user" | "org"; resetsAt?: string };
    };

export function streamWrite(
  body: WriteRequest,
  onEvent: (e: WriteEvent) => void,
  signal?: AbortSignal,
) {
  return streamSse("/api/boswell-ai/write/stream", body, onEvent as any, signal);
}

export const SELECTION_ACTIONS: { action: WriteAction; label: string }[] = [
  { action: "improve", label: "Improve writing" },
  { action: "fix", label: "Fix spelling and grammar" },
  { action: "shorter", label: "Make shorter" },
  { action: "longer", label: "Make longer" },
  { action: "simplify", label: "Simplify" },
  { action: "summarize", label: "Summarize" },
];

export const WRITE_ACTIONS: { action: WriteAction; label: string }[] = [
  { action: "continue", label: "Continue writing" },
  { action: "summarize", label: "Summarize this page" },
];

export const TONES: { tone: WriteTone; label: string }[] = [
  { tone: "friendly", label: "Friendly" },
  { tone: "professional", label: "Professional" },
  { tone: "warm", label: "Warm" },
];

export const LANGUAGES = ["Spanish", "French", "German", "Portuguese", "Italian", "Chinese", "Japanese", "English"];

/** A short label for the request, shown on the preview card. */
export function describeRequest(r: Pick<WriteRequest, "action" | "tone" | "language" | "instruction">): string {
  const all = [...SELECTION_ACTIONS, ...WRITE_ACTIONS];
  if (r.action === "tone") return `Tone: ${r.tone ?? "friendly"}`;
  if (r.action === "translate") return `Translate to ${r.language}`;
  if (r.action === "custom") return r.instruction ?? "";
  return all.find((a) => a.action === r.action)?.label ?? r.action;
}
