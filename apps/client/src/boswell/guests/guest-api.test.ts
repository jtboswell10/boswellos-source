// BoswellOS page sharing (AGPL-3.0).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  codeErrorKind,
  commentToText,
  GuestApiError,
  guestApi,
  guestFetch,
  setGuestFetch,
} from "./guest-api";

function reply(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  setGuestFetch(undefined);
  vi.restoreAllMocks();
});

describe("guest fetch wrapper", () => {
  it("posts JSON to the grant's route with the cookie and unwraps the envelope", async () => {
    const fn = vi.fn().mockResolvedValue(
      reply(200, { data: { maskedEmail: "a***@x.com", invitedBy: "Alex", signedIn: false }, success: true, status: 200 }),
    );
    setGuestFetch(fn);
    const start = await guestApi.start("grant-1", "k/ey");
    expect(start.maskedEmail).toBe("a***@x.com");
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe("/api/guest/grant-1/start");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ key: "k/ey" });
  });

  it("accepts a plain body too", async () => {
    setGuestFetch(vi.fn().mockResolvedValue(reply(200, { ok: true })));
    expect(await guestApi.verify("g", "k", "123456")).toEqual({ ok: true });
  });

  it("never redirects: a 401 is an error for the caller, and the page stays put", async () => {
    const before = window.location.href;
    setGuestFetch(vi.fn().mockResolvedValue(reply(401, { message: "Unauthorized" })));
    await expect(guestApi.page("g")).rejects.toMatchObject({ status: 401, isGone: true });
    expect(window.location.href).toBe(before);
  });

  it("does not touch the shared axios client", async () => {
    const mod = await import("@/lib/api-client");
    const spy = vi.spyOn(mod.default, "post");
    setGuestFetch(vi.fn().mockResolvedValue(reply(200, { ok: true })));
    await guestApi.sendCode("g", "k");
    expect(spy).not.toHaveBeenCalled();
  });

  it("keeps the server's message and code on errors", async () => {
    setGuestFetch(
      vi.fn().mockResolvedValue(reply(400, { message: "That code has expired", code: "CODE_EXPIRED" })),
    );
    const err = await guestApi.verify("g", "k", "000000").catch((e) => e);
    expect(err).toBeInstanceOf(GuestApiError);
    expect(err.message).toBe("That code has expired");
    expect(err.code).toBe("CODE_EXPIRED");
    expect(codeErrorKind(err)).toBe("expired");
  });

  it("copes with an empty or non-JSON error body", async () => {
    setGuestFetch(vi.fn().mockResolvedValue(new Response("nope", { status: 404 })));
    const err: any = await guestFetch("g", "page").catch((e) => e);
    expect(err.status).toBe(404);
    expect(err.isGone).toBe(true);
  });

  it("turns a dropped connection into status 0, and passes aborts through", async () => {
    setGuestFetch(vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(guestFetch("g", "page")).rejects.toMatchObject({ status: 0, isGone: false });
    const abort = Object.assign(new Error("x"), { name: "AbortError" });
    setGuestFetch(vi.fn().mockRejectedValue(abort));
    await expect(guestFetch("g", "page")).rejects.toBe(abort);
  });

  it("sends comments as a JSON string and reads authors as names only", async () => {
    const fn = vi.fn().mockResolvedValue(
      reply(200, { comment: { id: "c1", content: "{}", createdAt: "2026-12-22T00:00:00Z", author: { name: "Ana" } } }),
    );
    setGuestFetch(fn);
    const doc = { type: "doc", content: [] };
    const created = await guestApi.createComment("g", doc, "parent-1");
    expect(JSON.parse(fn.mock.calls[0][1].body)).toEqual({
      content: JSON.stringify(doc),
      parentCommentId: "parent-1",
    });
    expect(created.authorName).toBe("Ana");
  });

  it("lists comments from either list shape", async () => {
    setGuestFetch(
      vi.fn().mockResolvedValue(
        reply(200, { success: true, data: { items: [{ id: "c1", content: "x", creator: { name: "Alex" }, createdAt: "t" }] } }),
      ),
    );
    const list = await guestApi.comments("g");
    expect(list[0].authorName).toBe("Alex");
  });
});

describe("code errors in plain terms", () => {
  const e = (status: number, message = "") => new GuestApiError(status, message);
  it("sorts them", () => {
    expect(codeErrorKind(e(400, "Invalid code"))).toBe("wrong");
    expect(codeErrorKind(e(400, "Code expired"))).toBe("expired");
    expect(codeErrorKind(e(400, "Too many attempts"))).toBe("tooMany");
    expect(codeErrorKind(e(429))).toBe("tooMany");
    expect(codeErrorKind(e(404))).toBe("gone");
    expect(codeErrorKind(e(0))).toBe("network");
    expect(codeErrorKind(new Error("x"))).toBe("network");
  });
});

describe("commentToText", () => {
  it("reads a JSON string or a document", () => {
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }] };
    expect(commentToText(JSON.stringify(doc))).toBe("Hi");
    expect(commentToText(doc)).toBe("Hi");
  });
});
