// BoswellOS connectors (AGPL-3.0). The approval card for "have Ammon draft a reply".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AiAction } from "./ai-api";
import { confirmLabel, draftStatusText } from "./ai-db-action";

const resolveAiAction = vi.fn();
const getDraftStatus = vi.fn();
vi.mock("./ai-api", async (orig) => ({
  ...((await orig()) as object),
  resolveAiAction: (...args: unknown[]) => resolveAiAction(...args),
  getDraftStatus: (...args: unknown[]) => getDraftStatus(...args),
}));

import { AiActionCard } from "./ai-action-card";

const draft: AiAction = {
  id: "d1",
  type: "draft_reply",
  status: "pending",
  mailbox: "person@example.test",
  mailboxKind: "church",
  threadId: "thread123",
  subject: "Ward picnic",
  guidance: "Say yes, we bring rolls.",
  summary: 'Have Ammon draft a reply to "Ward picnic" in person@example.test? The draft comes back here for you to read. Nothing is sent until you say yes in Grok.',
};

function show(action: AiAction, onChange = vi.fn()) {
  render(
    <MantineProvider>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AiActionCard action={action} messageId="m1" onChange={onChange} />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
  return onChange;
}

beforeEach(() => {
  resolveAiAction.mockReset();
  getDraftStatus.mockReset();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("reply draft card", () => {
  it("asks the question in the agreed words and shows the mailbox and the person's notes", () => {
    show(draft);
    expect(screen.getByText(draft.summary!)).toBeTruthy();
    expect(screen.getByText("Mailbox: person@example.test (church)")).toBeTruthy();
    expect(screen.getByText("Your notes for Ammon: Say yes, we bring rolls.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Have Ammon draft it" })).toBeTruthy();
  });

  it("does nothing until the button is pressed, then confirms", async () => {
    resolveAiAction.mockResolvedValue({ ...draft, status: "done", jobId: "job-1", jobStatus: "working" });
    const onChange = show(draft);
    expect(resolveAiAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Have Ammon draft it" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(resolveAiAction).toHaveBeenCalledWith("m1", "d1", "confirm");
  });

  it("after approval shows the status and checks it on request", async () => {
    getDraftStatus.mockResolvedValue({ enabled: true, found: true, status: "done" });
    const onChange = show({ ...draft, status: "done", jobId: "job-1", jobStatus: "working" });
    expect(screen.getByText("Ammon is working on the draft.")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ai-draft-check"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(getDraftStatus).toHaveBeenCalledWith("m1", "d1");
    expect(onChange.mock.calls[0][0].jobStatus).toBe("done");
  });

  it("shows a waiting draft as plain read-only text with the Grok line, and no more checking", async () => {
    getDraftStatus.mockResolvedValue({
      enabled: true,
      found: true,
      status: "needs_approval",
      drafts: [{ id: "i1", to: "pat@example.test", from: "me@example.test", subject: "Re: Ward picnic", body: "Hello <b>there</b>\nSecond line" }],
    });
    show({ ...draft, status: "done", jobId: "job-1", jobStatus: "needs_approval" });
    await waitFor(() => expect(screen.getByTestId("ai-draft-readonly")).toBeTruthy());
    expect(getDraftStatus).toHaveBeenCalledWith("m1", "d1");
    expect(screen.getByText("To: pat@example.test")).toBeTruthy();
    expect(screen.getByText("From: me@example.test")).toBeTruthy();
    expect(screen.getByText("Subject: Re: Ward picnic")).toBeTruthy();
    // tags stay text, never markup
    expect(screen.getByTestId("ai-draft-readonly").textContent).toContain("Hello <b>there</b>");
    expect(screen.getByTestId("ai-draft-readonly").querySelector("b")).toBeNull();
    expect(screen.getByText("Waiting for your yes. Say yes or no in Grok.")).toBeTruthy();
    expect(screen.queryByTestId("ai-draft-check")).toBeNull();
    expect(screen.queryByRole("button", { name: /send|approve|yes/i })).toBeNull();
  });

  it("a finished draft says where it is and offers no more checking", () => {
    show({ ...draft, status: "done", jobId: "job-1", jobStatus: "done" });
    expect(screen.getByText(draftStatusText("done"))).toBeTruthy();
    expect(screen.queryByTestId("ai-draft-check")).toBeNull();
  });

  it("has plain labels", () => {
    expect(confirmLabel(draft)).toBe("Have Ammon draft it");
    expect(draftStatusText("failed")).toContain("Nothing was saved");
  });
});
