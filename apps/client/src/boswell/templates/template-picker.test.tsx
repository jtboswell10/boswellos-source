// BoswellOS page templates (AGPL-3.0).
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import { TemplatePicker } from "./template-picker";
import type { TemplateSummary } from "./templates-api";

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
vi.mock("@/features/editor/readonly-page-editor", () => ({
  default: ({ title, content }: { title: string; content: unknown }) => (
    <div data-testid="preview-editor">
      {title} / {JSON.stringify(content)}
    </div>
  ),
}));

const meeting: TemplateSummary = {
  id: "starter:meeting-notes",
  title: "Meeting notes",
  description: "Agenda and actions",
  icon: null,
  spaceId: null,
  builtIn: true,
  canManage: false,
};
const retro: TemplateSummary = {
  id: "t2",
  title: "Retro",
  description: null,
  icon: "R",
  spaceId: "space-1",
  spaceName: "Team",
  builtIn: false,
  creatorName: "Ana",
  canManage: true,
};

function setup(narrow: boolean, onUse = vi.fn().mockResolvedValue(true)) {
  installDomStubs({ narrow });
  const onClose = vi.fn();
  renderWithApp(<TemplatePicker opened onClose={onClose} spaceId="space-1" onUse={onUse} />);
  return { onClose, onUse };
}

beforeAll(() => installDomStubs());
beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.list.mockResolvedValue([meeting, retro]);
  api.get.mockImplementation(async (id: string) => ({
    ...(id === retro.id ? retro : meeting),
    content: { type: "doc", id },
  }));
});
afterEach(() => {
  cleanup();
  notifications.clean();
});

describe("template picker on a wide screen", () => {
  it("lists templates with a preview of the first one", async () => {
    setup(false);
    expect(screen.getByRole("status").textContent).toContain("Loading templates");
    expect(await screen.findByRole("button", { name: /^Retro/ })).toBeTruthy();
    expect(api.list).toHaveBeenCalledWith("space-1");
    const preview = await screen.findByTestId("preview-editor");
    expect(preview.textContent).toContain("Meeting notes");
    expect(preview.textContent).toContain("starter:meeting-notes");
  });

  it("filters by search and says so when nothing matches", async () => {
    setup(false);
    await screen.findByRole("button", { name: /^Retro/ });
    const box = screen.getByLabelText("Search templates");
    fireEvent.change(box, { target: { value: "retro" } });
    expect(screen.queryByRole("button", { name: /^Meeting notes/ })).toBeNull();
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(screen.getByText("No template matches that search.")).toBeTruthy();
  });

  it("uses the chosen template and closes", async () => {
    const { onUse, onClose } = setup(false);
    fireEvent.click(await screen.findByRole("button", { name: /^Retro/ }));
    await waitFor(() => expect(screen.getByTestId("preview-editor").textContent).toContain("t2"));
    fireEvent.click(screen.getByRole("button", { name: "Use template Retro" }));
    await waitFor(() => expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: "t2" })));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("stays open when the use fails", async () => {
    const { onUse, onClose } = setup(false, vi.fn().mockResolvedValue(false));
    await screen.findByTestId("preview-editor");
    fireEvent.click(screen.getByRole("button", { name: /Use template/ }));
    await waitFor(() => expect(onUse).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows an empty state when there are no templates", async () => {
    api.list.mockResolvedValue([]);
    setup(false);
    expect(await screen.findByText("No templates yet")).toBeTruthy();
  });

  it("shows an error with a retry", async () => {
    api.list.mockRejectedValueOnce(new Error("down"));
    setup(false);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load templates");
    api.list.mockResolvedValue([retro]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /^Retro/ })).toBeTruthy();
  });

  it("shows an error when the preview fails", async () => {
    api.get.mockRejectedValue(new Error("gone"));
    setup(false);
    expect(await screen.findByText("Could not open this template")).toBeTruthy();
  });
});

describe("template picker at 390 px", () => {
  it("shows the list first, then the preview, then back", async () => {
    setup(true);
    fireEvent.click(await screen.findByRole("button", { name: /^Retro/ }));
    expect(await screen.findByTestId("preview-editor")).toBeTruthy();
    expect(screen.queryByLabelText("Search templates")).toBeNull();
    expect(screen.getByRole("button", { name: "Use template Retro" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to templates" }));
    expect(await screen.findByLabelText("Search templates")).toBeTruthy();
    expect(screen.queryByTestId("preview-editor")).toBeNull();
  });

  it("does not load a preview until one is chosen", async () => {
    setup(true);
    await screen.findByRole("button", { name: /^Retro/ });
    expect(api.get).not.toHaveBeenCalled();
  });
});
