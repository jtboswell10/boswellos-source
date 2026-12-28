// BoswellOS AI panel (AGPL-3.0).
import { describe, expect, it } from "vitest";
import { isAppPath, renderAiMarkdown } from "./ai-markdown";

describe("renderAiMarkdown", () => {
  it("renders Markdown", () => {
    const html = renderAiMarkdown("**bold**\n\n- one\n- two");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<li>one</li>");
  });

  it("strips scripts and event handlers from model output", () => {
    const html = renderAiMarkdown('<img src=x onerror="alert(1)"><script>alert(2)</script>hi');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
    expect(html).toContain("hi");
  });

  it("drops javascript: links", () => {
    const html = renderAiMarkdown("[click](javascript:alert(1))");
    expect(html).not.toContain("javascript:");
  });

  it("keeps a link to a database as a link", () => {
    const html = renderAiMarkdown("See [Invoices](/s/general/p/abc123).");
    expect(html).toContain('<a href="/s/general/p/abc123">Invoices</a>');
  });

  it("opens only paths inside the app without a reload", () => {
    expect(isAppPath("/s/general/p/abc123")).toBe(true);
    expect(isAppPath("//evil.example/x")).toBe(false);
    expect(isAppPath("https://example.com")).toBe(false);
  });
});
