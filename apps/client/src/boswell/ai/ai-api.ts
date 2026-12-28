// BoswellOS AI panel (AGPL-3.0). API calls for /api/boswell-ai.
import api from "@/lib/api-client";

export type AiModelKey = "haiku" | "sonnet";

export interface AiUsage {
  spentUsd: number;
  capUsd: number;
  resetsAt: string;
}

export interface AiConfig {
  configured: boolean;
  defaultModel: AiModelKey;
  models: { key: AiModelKey; id: string; label: string }[];
  usage: AiUsage;
}

export interface AiChat {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActionResult {
  pageId: string;
  slugId: string;
  title: string;
  spaceSlug: string;
  /** Database actions: how many rows were changed. */
  count?: number;
  rowIds?: string[];
}

/** One row on a database proposal card; every string is ready to show. */
export interface AiDbRow {
  rowId?: string;
  title: string;
  values?: { column: string; value: string }[];
  changes?: { column: string; before: string; after: string }[];
}

export type AiPageActionType = "create_page" | "append_to_page" | "draft_reply";
export type AiDbActionType = "add_rows" | "update_rows" | "delete_rows";
export type AiWatchActionType = "watch_page";

export interface AiAction {
  id: string;
  type: AiPageActionType | AiDbActionType | AiWatchActionType;
  status: "pending" | "done" | "dismissed" | "failed" | "undone";
  spaceId?: string;
  spaceName?: string;
  parentPageId?: string | null;
  pageId?: string;
  pageTitle?: string;
  title?: string;
  markdown?: string;
  result?: ActionResult;
  error?: string;
  // Database proposals
  databaseId?: string;
  databaseTitle?: string;
  databaseSlugId?: string;
  spaceSlug?: string;
  summary?: string;
  rows?: AiDbRow[];
  // Reply drafts (connectors): Ammon writes the draft; it waits for a yes in Grok.
  mailbox?: string;
  mailboxKind?: string;
  threadId?: string;
  subject?: string;
  guidance?: string;
  jobId?: string;
  jobStatus?: string;
}

export interface AiStoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  model: string | null;
  pageId: string | null;
  actions: AiAction[] | null;
  createdAt: string;
}

export async function getAiConfig(): Promise<AiConfig> {
  const res = await api.post("/boswell-ai/config");
  return res.data;
}

export async function listAiChats(): Promise<AiChat[]> {
  const res = await api.post("/boswell-ai/chats");
  return res.data;
}

export async function getAiMessages(
  chatId: string,
): Promise<{ chat: AiChat; messages: AiStoredMessage[] }> {
  const res = await api.post("/boswell-ai/chats/messages", { chatId });
  return res.data;
}

export async function deleteAiChat(chatId: string) {
  await api.post("/boswell-ai/chats/delete", { chatId });
}

export async function resolveAiAction(
  messageId: string,
  actionId: string,
  decision: "confirm" | "dismiss" | "undo",
): Promise<AiAction> {
  const res = await api.post("/boswell-ai/actions/resolve", {
    messageId,
    actionId,
    decision,
  });
  return res.data;
}

// ---- connectors (gated owner only) -----------------------------------------

export type ConnectorStatus =
  | { enabled: false }
  | { enabled: true; ok: boolean; line: string; mail?: number; calendar?: number; drive?: number };

export async function getConnectorStatus(): Promise<ConnectorStatus> {
  const res = await api.post("/boswell/connectors/status");
  return res.data;
}

export interface DraftStatus {
  enabled: boolean;
  found?: boolean;
  status?: string;
  note?: string;
  error?: string;
  drafts?: { id: string; to: string; from: string; subject: string; body: string }[];
}

export async function getDraftStatus(messageId: string, actionId: string): Promise<DraftStatus> {
  const res = await api.post("/boswell/connectors/draft-status", { messageId, actionId });
  return res.data;
}

// ---- admin ---------------------------------------------------------------

export interface AiPersonUsage {
  costUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  byModel: Record<string, { costUsd: number; calls: number }>;
}

export interface AiUsageReport {
  settings: { orgMonthlyCapUsd: number; defaultUserCapUsd: number };
  thisMonth: {
    label: string;
    start: string;
    resetsAt: string;
    totalUsd: number;
    modelMix: Record<string, { label: string; costUsd: number; calls: number }>;
  };
  lastMonth: {
    label: string;
    start: string;
    totalUsd: number;
    modelMix: Record<string, { label: string; costUsd: number; calls: number }>;
  };
  people: {
    userId: string;
    name: string;
    email: string;
    role: string;
    avatarUrl: string | null;
    capUsd: number;
    capIsCustom: boolean;
    thisMonth: AiPersonUsage;
    lastMonth: AiPersonUsage;
  }[];
}

export async function getAiUsageReport(): Promise<AiUsageReport> {
  const res = await api.post("/boswell-ai/admin/usage");
  return res.data;
}

export async function updateAiSettings(patch: {
  orgMonthlyCapUsd?: number;
  defaultUserCapUsd?: number;
}) {
  const res = await api.post("/boswell-ai/admin/settings", patch);
  return res.data;
}

export async function setAiUserCap(userId: string, monthlyCapUsd: number | null) {
  await api.post("/boswell-ai/admin/user-cap", { userId, monthlyCapUsd });
}

// ---- streaming -----------------------------------------------------------

export interface StreamRequest {
  chatId?: string;
  message: string;
  model: AiModelKey;
  pageId?: string;
  quickAction?: "summarize";
}

export type StreamEvent =
  | { event: "chat"; data: { chatId: string } }
  | { event: "title"; data: { chatId: string; title: string } }
  | { event: "text"; data: { delta: string } }
  | {
      event: "tool";
      data: {
        id: string;
        name: string;
        status: "running" | "done" | "error";
        summary?: string;
        /** The page or database the tool read; shown as a link. */
        link?: { title: string; url: string };
      };
    }
  | { event: "action"; data: AiAction }
  | {
      event: "done";
      data: { chatId: string; messageId: string | null; costUsd: number; usage: AiUsage };
    }
  | {
      event: "error";
      data: { code: string; message: string; scope?: "user" | "org"; resetsAt?: string };
    };

/** POSTs a turn and calls onEvent for each Server-Sent Event. */
export function streamAiTurn(
  body: StreamRequest,
  onEvent: (e: StreamEvent) => void,
  signal?: AbortSignal,
) {
  return streamSse("/api/boswell-ai/chat/stream", body, onEvent as any, signal);
}

/** POSTs JSON and calls onEvent for each Server-Sent Event in the reply. */
export async function streamSse(
  url: string,
  body: unknown,
  onEvent: (e: { event: string; data: any }) => void,
  signal?: AbortSignal,
) {
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let message = "Could not reach the AI service.";
    try {
      const j = await res.json();
      if (j?.message) message = Array.isArray(j.message) ? j.message.join(", ") : j.message;
    } catch {
      // not json
    }
    onEvent({ event: "error", data: { code: `http_${res.status}`, message } });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      try {
        onEvent({ event, data: JSON.parse(data.join("\n")) });
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
