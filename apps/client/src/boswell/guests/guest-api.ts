// BoswellOS page sharing (AGPL-3.0).
// A small fetch wrapper for /api/guest/*. It is deliberately not the shared
// axios client: that one sends a 401 to the login screen, and a guest has no
// login. Nothing here touches member state.

export type GuestRole = "view" | "comment" | "edit";

export class GuestApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "GuestApiError";
    this.status = status;
    this.code = code;
  }
  /** The link, cookie or access is gone. Everything else may be worth a retry. */
  get isGone() {
    return this.status === 401 || this.status === 403 || this.status === 404;
  }
}

export interface GuestStart {
  maskedEmail: string;
  invitedBy: string;
  signedIn: boolean;
}

export interface GuestPage {
  page: {
    id: string;
    title: string | null;
    icon: string | null;
    coverPhoto: string | null;
    content: any;
    updatedAt: string;
  };
  role: GuestRole;
  guest: { name: string | null; email: string };
}

export interface GuestComment {
  id: string;
  content: any;
  parentCommentId: string | null;
  createdAt: string;
  /** Guests and staff alike come back as a name only, never an email or id. */
  authorName: string;
}

function normalizeComment(raw: any): GuestComment {
  return {
    id: raw.id,
    content: raw.content,
    parentCommentId: raw.parentCommentId ?? null,
    createdAt: raw.createdAt,
    authorName:
      raw.author?.name ?? raw.creator?.name ?? raw.guestName ?? "",
  };
}

export type FetchLike = typeof fetch;

/** Tests replace this; the app never does. */
let fetchImpl: FetchLike | undefined;
export function setGuestFetch(impl: FetchLike | undefined) {
  fetchImpl = impl;
}

function unwrap(body: any): any {
  // the server wraps every JSON answer as { data, success, status }
  if (body && typeof body === "object" && "success" in body && "data" in body) {
    return body.data;
  }
  return body;
}

export async function guestFetch<T>(
  grantId: string,
  path: string,
  body: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  const doFetch = fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`/api/guest/${encodeURIComponent(grantId)}/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    throw new GuestApiError(0, "network");
  }

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // an empty or non-JSON body is fine for sign-out and for errors
  }

  if (!res.ok) {
    const message = Array.isArray(json?.message)
      ? json.message.join(" ")
      : (json?.message ?? "");
    throw new GuestApiError(res.status, message, json?.code ?? json?.error);
  }
  return unwrap(json) as T;
}

export const guestApi = {
  start: (grantId: string, key: string) =>
    guestFetch<GuestStart>(grantId, "start", { key }),
  sendCode: (grantId: string, key: string) =>
    guestFetch<{ sent: boolean }>(grantId, "code", { key }),
  verify: (grantId: string, key: string, code: string) =>
    guestFetch<{ ok: boolean }>(grantId, "verify", { key, code }),
  page: (grantId: string, signal?: AbortSignal) =>
    guestFetch<GuestPage>(grantId, "page", {}, signal),
  comments: (grantId: string, signal?: AbortSignal) =>
    guestFetch<{ items?: any[]; comments?: any[] } | any[]>(
      grantId,
      "comments",
      {},
      signal,
    ).then((r) =>
      (Array.isArray(r) ? r : (r.items ?? r.comments ?? [])).map(normalizeComment),
    ),
  createComment: (
    grantId: string,
    content: unknown,
    parentCommentId?: string,
  ) =>
    // sent as a JSON string, the same way staff comments are
    guestFetch<any>(grantId, "comments/create", {
      content: JSON.stringify(content),
      ...(parentCommentId ? { parentCommentId } : {}),
    }).then((r) => normalizeComment(r?.comment ?? r)),
  collabToken: (grantId: string) =>
    guestFetch<{ token: string }>(grantId, "collab-token"),
  signOut: (grantId: string) => guestFetch<unknown>(grantId, "sign-out"),
};

/** What went wrong with a code, in words a guest can use. */
export function codeErrorKind(
  err: unknown,
): "wrong" | "expired" | "tooMany" | "gone" | "network" {
  if (!(err instanceof GuestApiError)) return "network";
  if (err.status === 0) return "network";
  if (err.status === 404) return "gone";
  if (err.status === 429) return "tooMany";
  const text = `${err.code ?? ""} ${err.message}`.toLowerCase();
  if (/too many|attempt|limit|locked/.test(text)) return "tooMany";
  if (/expire|no code|new code/.test(text)) return "expired";
  if (err.status === 400 || err.status === 401 || err.status === 403) {
    return "wrong";
  }
  return "network";
}

/** Plain text of a guest comment's content (a JSON string or a ProseMirror doc). */
export function commentToText(content: any): string {
  let doc = content;
  if (typeof doc === "string") {
    try {
      doc = JSON.parse(doc);
    } catch {
      return doc;
    }
  }
  const out: string[] = [];
  const walk = (node: any) => {
    if (!node) return;
    if (node.type === "text" && typeof node.text === "string") out.push(node.text);
    (node.content ?? []).forEach(walk);
    if (node.type === "paragraph") out.push("\n");
  };
  walk(doc);
  return out.join("").trim();
}
