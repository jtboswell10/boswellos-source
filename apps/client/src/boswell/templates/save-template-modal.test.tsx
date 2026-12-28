// BoswellOS page templates (AGPL-3.0).
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs, renderWithApp } from "@/boswell/tables/test-support";
import { SaveTemplateModal } from "./save-template-modal";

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
const role = vi.hoisted(() => ({ isAdmin: false }));

vi.mock("./templates-api", async (orig) => {
  const actual = await orig<typeof import("./templates-api")>();
  return { ...actual, templatesApi: api };
});
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/hooks/use-user-role", () => ({
  default: () => ({ isAdmin: role.isAdmin, isOwner: role.isAdmin, isMember: !role.isAdmin }),
}));

function open() {
  const onClose = vi.fn();
  renderWithApp(
    <SaveTemplateModal
      opened
      onClose={onClose}
      pageId="page-1"
      spaceId="space-1"
      spaceName="Team"
      defaultTitle="Weekly review"
    />,
  );
  return onClose;
}

beforeAll(() => installDomStubs({ narrow: true }));
beforeEach(() => {
  role.isAdmin = false;
  Object.values(api).forEach((f) => f.mockReset());
  api.list.mockResolvedValue([]);
  api.savePage.mockResolvedValue({ id: "t1" });
});
afterEach(() => {
  cleanup();
  notifications.clean();
});

describe("save as template", () => {
  it("starts with the page title and saves into the space", async () => {
    const onClose = open();
    const title = screen.getByLabelText(/Title/) as HTMLInputElement;
    expect(title.value).toBe("Weekly review");
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "  Every Friday " } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(api.savePage).toHaveBeenCalledWith({
        pageId: "page-1",
        title: "Weekly review",
        description: "Every Friday",
        spaceId: "space-1",
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("offers the whole workspace only to admins", async () => {
    open();
    expect(screen.getByLabelText("People in Team")).toBeTruthy();
    expect(screen.queryByLabelText("Everyone in the workspace")).toBeNull();
    cleanup();
    role.isAdmin = true;
    open();
    fireEvent.click(screen.getByLabelText("Everyone in the workspace"));
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() => expect(api.savePage).toHaveBeenCalledWith(expect.objectContaining({ spaceId: null })));
  });

  it("blocks an empty title", () => {
    open();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "   " } });
    const save = screen.getByRole("button", { name: "Save template" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it("shows the server's words when it refuses", async () => {
    api.savePage.mockRejectedValue({
      response: { data: { message: "Databases can't be saved as templates yet." } },
    });
    const onClose = open();
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Databases can't be saved as templates yet.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("can replace a template the person manages", async () => {
    api.list.mockResolvedValue([
      { id: "t9", title: "Old plan", description: null, icon: null, spaceId: "space-1", builtIn: false, canManage: true },
      { id: "starter:decision", title: "Decision", description: null, icon: null, spaceId: null, builtIn: true, canManage: false },
    ]);
    api.replace.mockResolvedValue({ id: "t9" });
    const onClose = open();
    fireEvent.click(await screen.findByLabelText("Replace a template I manage"));
    fireEvent.click(screen.getAllByLabelText("Template to replace")[0]);
    fireEvent.click(await screen.findByText("Old plan"));
    fireEvent.click(screen.getByRole("button", { name: "Replace template" }));
    await waitFor(() => expect(api.replace).toHaveBeenCalledWith("t9", "page-1"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
