// BoswellOS AI panel (AGPL-3.0). The proposal card for database changes.
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AiAction } from "./ai-api";
import { canUndo, confirmLabel, doneText, undoHint } from "./ai-db-action";

const resolveAiAction = vi.fn();
vi.mock("./ai-api", async (orig) => ({
  ...((await orig()) as object),
  resolveAiAction: (...args: unknown[]) => resolveAiAction(...args),
}));

import { AiActionCard } from "./ai-action-card";

const update: AiAction = {
  id: "a1",
  type: "update_rows",
  status: "pending",
  databaseId: "db1",
  databaseTitle: "Invoices",
  databaseSlugId: "slug000001",
  spaceSlug: "general",
  summary: "Change 1 row in Invoices",
  rows: [
    {
      rowId: "r1",
      title: "Smith",
      changes: [{ column: "Status", before: "Follow-up", after: "Done" }],
    },
  ],
};

const add: AiAction = {
  id: "a2",
  type: "add_rows",
  status: "pending",
  databaseId: "db1",
  databaseTitle: "Invoices",
  databaseSlugId: "slug000001",
  spaceSlug: "general",
  summary: "Add 2 rows to Invoices",
  rows: [
    { title: "Acme", values: [{ column: "Status", value: "New" }] },
    { title: "Beta", values: [] },
  ],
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
  // jsdom has no matchMedia, which Mantine's provider asks for.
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

describe("database proposal card", () => {
  it("says in plain words what will change, with before and after for each row", () => {
    show(update);
    expect(screen.getByText("Change 1 row in Invoices")).toBeTruthy();
    expect(screen.getByText("Smith")).toBeTruthy();
    expect(screen.getByText("Status: Follow-up")).toBeTruthy();
    expect(screen.getByText("Done")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change 1 row" })).toBeTruthy();
  });

  it("lists the new rows and their values", () => {
    show(add);
    expect(screen.getByText("Add 2 rows to Invoices")).toBeTruthy();
    expect(screen.getByText("Acme")).toBeTruthy();
    expect(screen.getByText("Status: New")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add 2 rows" })).toBeTruthy();
  });

  it("writes nothing until Confirm, then asks the server to confirm", async () => {
    resolveAiAction.mockResolvedValue({
      ...add,
      status: "done",
      result: { pageId: "db1", slugId: "slug000001", title: "Invoices", spaceSlug: "general", count: 2, rowIds: ["x", "y"] },
    });
    const onChange = show(add);
    expect(resolveAiAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 rows" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(resolveAiAction).toHaveBeenCalledWith("m1", "a2", "confirm");
  });

  it("Dismiss sends dismiss", async () => {
    resolveAiAction.mockResolvedValue({ ...add, status: "dismissed" });
    const onChange = show(add);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(resolveAiAction).toHaveBeenCalledWith("m1", "a2", "dismiss");
  });

  it("after a delete went through it links the database and offers Undo", () => {
    show({
      id: "a3",
      type: "delete_rows",
      status: "done",
      summary: "Move 2 rows in Invoices to the trash",
      rows: [{ title: "Acme" }, { title: "Beta" }],
      result: { pageId: "db1", slugId: "slug000001", title: "Invoices", spaceSlug: "general", count: 2, rowIds: ["x", "y"] },
    });
    expect(screen.getByText(/Moved 2 rows to the trash in/)).toBeTruthy();
    expect(screen.getByText("Invoices").getAttribute("href")).toContain("/s/general/p/");
    expect(screen.getByTestId("ai-undo")).toBeTruthy();
    expect(screen.getByText("They are in the trash and can be restored.")).toBeTruthy();
  });

  it("shows the reason when it fails", () => {
    show({ ...update, status: "failed", error: "You do not have permission to do that." });
    expect(screen.getByText("You do not have permission to do that.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Change/ })).toBeNull();
  });
});

describe("card wording helpers", () => {
  it("labels buttons and results with the right counts", () => {
    expect(confirmLabel({ ...add, rows: [{ title: "a" }] })).toBe("Add 1 row");
    expect(confirmLabel({ ...update, type: "delete_rows" })).toBe("Move 1 row to trash");
    expect(doneText({ ...update, result: { pageId: "", slugId: "", title: "", spaceSlug: "", count: 3 } })).toBe("Changed 3 rows in ");
    expect(undoHint(update)).toBeNull();
  });

  it("only a finished add or delete can be undone", () => {
    const result = { pageId: "", slugId: "", title: "", spaceSlug: "", rowIds: ["x"] };
    expect(canUndo({ ...add, status: "done", result })).toBe(true);
    expect(canUndo({ ...update, status: "done", result })).toBe(false);
    expect(canUndo({ ...add, status: "pending", result })).toBe(false);
  });
});
