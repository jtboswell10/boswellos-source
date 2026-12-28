// BoswellOS connectors (AGPL-3.0). The approval card for propose_watch.
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AiAction } from "./ai-api";
import { confirmLabel, doneText } from "./ai-db-action";

const resolveAiAction = vi.fn();
vi.mock("./ai-api", async (orig) => ({
  ...((await orig()) as object),
  resolveAiAction: (...args: unknown[]) => resolveAiAction(...args),
}));

import { AiActionCard } from "./ai-action-card";

const text = 'Watch "Invoices"? When a row is added, Ammon will: Email me a summary';
const watch: AiAction = {
  id: "w1",
  type: "watch_page",
  status: "pending",
  pageId: "p1",
  pageTitle: "Invoices",
  summary: text,
  markdown: text,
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

describe("watch proposal card", () => {
  it("shows the whole sentence and sets nothing until Start watching is pressed", async () => {
    resolveAiAction.mockResolvedValue({
      ...watch,
      status: "done",
      result: { pageId: "p1", slugId: "slug1", title: "Invoices", spaceSlug: "general" },
    });
    const onChange = show(watch);
    expect(screen.getByText("Watch: Invoices")).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(resolveAiAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start watching" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(resolveAiAction).toHaveBeenCalledWith("m1", "w1", "confirm");
  });

  it("Dismiss sends dismiss", async () => {
    resolveAiAction.mockResolvedValue({ ...watch, status: "dismissed" });
    const onChange = show(watch);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(resolveAiAction).toHaveBeenCalledWith("m1", "w1", "dismiss");
  });

  it("when done it links the page", () => {
    show({ ...watch, status: "done", result: { pageId: "p1", slugId: "slug1", title: "Invoices", spaceSlug: "general" } });
    expect(screen.getByText(/Now watching/)).toBeTruthy();
    expect(screen.getByText("Invoices", { selector: "a" }).getAttribute("href")).toContain("/s/general/p/");
  });

  it("has its own button and result words", () => {
    expect(confirmLabel(watch)).toBe("Start watching");
    expect(doneText(watch)).toBe("Now watching ");
  });
});
