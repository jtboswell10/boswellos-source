// BoswellOS page templates (AGPL-3.0).
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import TemplatesPage from "./templates-page";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  savePage: vi.fn(),
  update: vi.fn(),
  replace: vi.fn(),
  remove: vi.fn(),
  use: vi.fn(),
  apply: vi.fn(),
}));

vi.mock("./templates-api", async (orig) => {
  const actual = await orig<typeof import("./templates-api")>();
  return { ...actual, templatesApi: api };
});
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/components/ui/document-title", () => ({ DocumentTitle: () => null }));
vi.mock("@/features/search/queries/search-query", () => ({
  usePageSearchQuery: () => ({ data: [], isFetching: false, isError: false }),
}));

const mine = {
  id: "t1",
  title: "Weekly plan",
  description: "Mondays",
  icon: null,
  spaceId: null,
  builtIn: false,
  canManage: true,
};
const starter = { ...mine, id: "starter:decision", title: "Decision", builtIn: true, canManage: false };

beforeAll(() => installDomStubs({ narrow: true }));
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.list.mockResolvedValue([starter, mine]);
  api.remove.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  notifications.clean();
});

describe("templates page", () => {
  it("lists templates and offers actions only where allowed", async () => {
    renderWithApp(<TemplatesPage />);
    expect(screen.getByRole("status").textContent).toContain("Loading templates");
    expect(await screen.findByText("Weekly plan")).toBeTruthy();
    expect(screen.getByText("Decision")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Actions for/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Actions for Weekly plan" })).toBeTruthy();
  });

  it("asks before deleting, and does nothing on cancel", async () => {
    renderWithApp(<TemplatesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Weekly plan" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Pages already made from it stay as they are.");
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("deletes after confirming and drops it from the list", async () => {
    renderWithApp(<TemplatesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Weekly plan" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    api.list.mockResolvedValue([starter]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete template" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("t1"));
    await waitFor(() => expect(screen.queryByText("Weekly plan")).toBeNull());
  });

  it("keeps the template and says why when delete fails", async () => {
    api.remove.mockRejectedValue({ response: { data: { message: "Not found" } } });
    renderWithApp(<TemplatesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Weekly plan" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete template" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Not found");
    expect(screen.getAllByText("Weekly plan").length).toBeGreaterThan(0);
  });

  it("shows an empty state and an error state", async () => {
    api.list.mockResolvedValueOnce([]);
    renderWithApp(<TemplatesPage />);
    expect(await screen.findByText("No templates yet")).toBeTruthy();
    cleanup();
    api.list.mockRejectedValueOnce(new Error("down"));
    renderWithApp(<TemplatesPage />);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load templates");
  });
});
