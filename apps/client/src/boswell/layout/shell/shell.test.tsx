// BoswellOS layout (AGPL-3.0). The shell: bottom bar, menu panel, settings and "New".
import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { Link, MemoryRouter } from "react-router-dom";
import { MantineProvider, Menu } from "@mantine/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeT, installDomStubs } from "@/boswell/tables/test-support";

const h = vi.hoisted(() => ({
  handleCreate: vi.fn(),
  mutationSpace: vi.fn(),
  openSearch: vi.fn(),
  spaces: [] as any[],
  privateSpace: null as any,
  pickerSpace: undefined as string | undefined,
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: fakeT }) }));
vi.mock("@/ee/page-verification/hooks/use-page-edit-mode", () => ({
  usePageEditMode: () => ({ editMode: "edit", changeEditMode: vi.fn() }),
}));
vi.mock("@/ee/hooks/use-trial-end-action.tsx", () => ({ useTrialEndAction: () => {} }));
vi.mock("@/ee/announcement/components/announcement-banners.tsx", () => ({ default: () => null }));
vi.mock("@/ee/licence/components/license-bar.tsx", () => ({ LicenseBar: () => null }));
vi.mock("@/ee/licence/hooks/use-license-reminder.ts", () => ({ useLicenseReminder: () => null }));
vi.mock("@/components/layouts/global/app-header.tsx", () => ({
  AppHeader: () => <div>app header</div>,
}));
vi.mock("@/components/layouts/global/aside.tsx", () => ({ default: () => <div>side panel</div> }));
vi.mock("@/components/settings/settings-sidebar.tsx", () => ({
  default: () => <div>settings list</div>,
}));
vi.mock("@/boswell/ai/ai-panel.tsx", () => ({ AiPanel: () => null }));
vi.mock("@/boswell/layout/sidebar/customize-modal.tsx", () => ({ CustomizeModal: () => null }));
vi.mock("@/boswell/layout/sidebar/layout-sidebar.tsx", () => ({
  LayoutSidebar: ({ variant }: { variant: string }) => (
    <div>
      menu {variant}
      <Link to="/s/ops">Ops</Link>
    </div>
  ),
}));
vi.mock("@/features/search/constants.ts", () => ({ searchSpotlight: { open: h.openSearch } }));
vi.mock("@/features/page/tree/hooks/use-tree-mutation.ts", () => ({
  useTreeMutation: (id: string) => {
    h.mutationSpace(id);
    return { handleCreate: h.handleCreate };
  },
}));
vi.mock("@/boswell/private-space/use-private-space", () => ({
  usePrivateSpace: () => h.privateSpace,
}));
vi.mock("@/boswell/templates/template-picker", () => ({
  TemplatePicker: ({ opened, spaceId, onUse }: any) => {
    h.pickerSpace = spaceId;
    return opened ? <button onClick={() => onUse({ id: "tpl" })}>use template</button> : null;
  },
}));
vi.mock("../use-layout", () => ({
  useIsPhone: () => window.matchMedia("(max-width: 47.99em)").matches,
  useMenuSpaces: () => ({ all: h.spaces, isLoading: false, isError: false }),
}));

import GlobalAppShell from "@/components/layouts/global/global-app-shell.tsx";
import {
  asideStateAtom,
  mobileSidebarAtom,
  sidebarWidthAtom,
} from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import { newPanelAtom } from "../layout-atoms";
import { PhoneMenuItems } from "../page/phone-menu-items";

const space = (id: string, role: string) => ({
  id,
  slug: id,
  name: id.toUpperCase(),
  membership: { role },
});

function show(
  path: string,
  { narrow = true, pending = false, extra = null as ReactNode } = {},
) {
  installDomStubs({ narrow });
  const store = createStore();
  const view = render(
    <Provider store={store}>
      <MantineProvider>
        <MemoryRouter initialEntries={[path]}>
          <GlobalAppShell sessionPending={pending}>
            <p>content</p>
            <input aria-label="typing" />
            {extra}
          </GlobalAppShell>
        </MemoryRouter>
      </MantineProvider>
    </Provider>,
  );
  return { store, ...view };
}

const bar = () => screen.queryByRole("navigation", { name: "Quick menu" });
const spacesTab = () => screen.getByRole("button", { name: "Spaces" });
const root = document.documentElement;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.handleCreate.mockResolvedValue(true);
  h.privateSpace = { id: "mine", name: "MINE", slug: "mine" };
  h.spaces = [space("ops", "writer"), space("read", "reader"), space("mine", "admin")];
});

describe("phone", () => {
  it("shows four tabs and marks where you are", () => {
    show("/home");
    expect(bar()).toBeTruthy();
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
    for (const name of ["Search", "New", "Spaces"]) screen.getByRole("button", { name });
    expect(root.hasAttribute("data-bottom-bar")).toBe(true);
  });

  it("opens the menu from Spaces, closes it on a second tap, on Escape and on going somewhere", async () => {
    const { store } = show("/home");
    expect(screen.queryByText("menu phone")).toBeNull();
    fireEvent.click(spacesTab());
    screen.getByText("menu phone");
    expect(spacesTab().getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(spacesTab());
    expect(screen.queryByText("menu phone")).toBeNull();

    fireEvent.click(spacesTab());
    fireEvent.keyDown(screen.getByText("menu phone"), { key: "Escape" });
    expect(store.get(mobileSidebarAtom)).toBe(false);
    expect(document.activeElement).toBe(spacesTab());

    fireEvent.click(spacesTab());
    fireEvent.click(screen.getByRole("link", { name: "Ops" }));
    await waitFor(() => expect(screen.queryByText("menu phone")).toBeNull());
  });

  it("keeps only one of the menu and the side panel open", () => {
    const { store } = show("/s/ops/p/page-1");
    act(() => store.set(asideStateAtom, { tab: "comments", isAsideOpen: true }));
    fireEvent.click(spacesTab());
    expect(store.get(asideStateAtom).isAsideOpen).toBe(false);
    act(() => store.set(asideStateAtom, { tab: "comments", isAsideOpen: true }));
    expect(store.get(mobileSidebarAtom)).toBe(false);
  });

  it.each([
    ["Comments", "comments"],
    ["Table of contents", "toc"],
  ])("opens %s from the page's own menu", async (name, tab) => {
    const { store } = show("/s/ops/p/page-1", {
      extra: (
        <Menu>
          <Menu.Target>
            <button>Page menu</button>
          </Menu.Target>
          <Menu.Dropdown>
            <PhoneMenuItems pageId="1" />
          </Menu.Dropdown>
        </Menu>
      ),
    });
    fireEvent.click(spacesTab());
    fireEvent.click(screen.getByText("Page menu"));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
    expect(store.get(asideStateAtom)).toEqual({ tab, isAsideOpen: true });
    expect(store.get(mobileSidebarAtom)).toBe(false);
    screen.getByRole("complementary", { name });
  });

  it("leaves the top to the page's own bar on pages only", () => {
    const page = show("/s/ops/p/page-1");
    expect(screen.queryByText("app header")).toBeNull();
    page.unmount();
    show("/s/ops");
    screen.getByText("app header");
  });

  it("hides the bar while the keyboard is up", () => {
    show("/home");
    const full = window.innerHeight;
    screen.getByLabelText("typing").focus();
    expect(bar()).toBeTruthy();
    act(() => {
      (window as any).innerHeight = full - 300;
      window.dispatchEvent(new Event("resize"));
    });
    expect(bar()).toBeNull();
    expect(root.hasAttribute("data-bottom-bar")).toBe(false);
    act(() => {
      (window as any).innerHeight = full;
      window.dispatchEvent(new Event("resize"));
    });
    expect(bar()).toBeTruthy();
  });

  it("opens search", () => {
    show("/home");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(h.openSearch).toHaveBeenCalledOnce();
  });
});

describe("computer", () => {
  it.each(["/home", "/s/ops", "/s/ops/p/page-1", "/settings/members"])(
    "has the same menu on %s, and no bottom bar",
    (path) => {
      show(path, { narrow: false });
      screen.getByText("menu desktop");
      screen.getByText("app header");
      expect(bar()).toBeNull();
      expect(root.hasAttribute("data-bottom-bar")).toBe(false);
      expect(!!screen.queryByText("settings list")).toBe(path.startsWith("/settings"));
    },
  );

  it("resizes with the arrow keys and stays in bounds", () => {
    const { store } = show("/home", { narrow: false });
    const handle = screen.getByRole("separator", { name: "Menu width" });
    const before = store.get(sidebarWidthAtom);
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(store.get(sidebarWidthAtom)).toBe(before + 20);
    fireEvent.keyDown(handle, { key: "Home" });
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(store.get(sidebarWidthAtom)).toBe(220);
  });
});

it("renders the frame before the person is known", () => {
  show("/settings/members", { pending: true });
  screen.getByText("content");
  expect(bar()).toBeTruthy();
  expect(screen.queryByText("settings list")).toBeNull();
});

describe("New", () => {
  const open = async (path: string, spaceId?: string, narrow = false) => {
    const view = show(path, { narrow });
    act(() => view.store.set(newPanelAtom, { opened: true, spaceId }));
    const select = (await screen.findByLabelText("In")) as HTMLSelectElement;
    return { ...view, select };
  };

  it("offers only spaces the person may write in", async () => {
    const { select } = await open("/home");
    expect([...select.options].map((o) => o.text)).toEqual(["OPS", "MINE"]);
  });

  it("starts in the asked-for space, else the current one, else the private one", async () => {
    let v = await open("/s/ops/p/x", "mine");
    expect(v.select.value).toBe("mine");
    v.unmount();
    v = await open("/s/ops/p/x");
    expect(v.select.value).toBe("ops");
    v.unmount();
    v = await open("/s/read/p/x");
    expect(v.select.value).toBe("mine");
  });

  it("makes a database in the chosen space and closes", async () => {
    const { select, store } = await open("/home");
    fireEvent.change(select, { target: { value: "ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Database" }));
    await waitFor(() => expect(store.get(newPanelAtom).opened).toBe(false));
    expect(h.mutationSpace).toHaveBeenLastCalledWith("ops");
    expect(h.handleCreate).toHaveBeenCalledWith(null, { database: true, spaceSlug: "ops" });
  });

  it("stays open when making the page fails", async () => {
    h.handleCreate.mockRejectedValue(new Error("no"));
    const { store } = await open("/home");
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Page" }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(h.handleCreate).toHaveBeenCalledOnce();
    expect(store.get(newPanelAtom).opened).toBe(true);
  });

  it("carries an asked-for space into the template picker", async () => {
    await open("/home", "ops", true);
    fireEvent.click(screen.getByRole("button", { name: "From a template" }));
    fireEvent.click(await screen.findByText("use template"));
    expect(h.pickerSpace).toBe("ops");
    await waitFor(() => expect(screen.queryByText("use template")).toBeNull());
    expect(h.handleCreate).toHaveBeenCalledWith(null, { templateId: "tpl", spaceSlug: "ops" });
  });

  it("says so when there is nowhere to add", async () => {
    h.spaces = [space("read", "reader")];
    const { store } = show("/home", { narrow: false });
    act(() => store.set(newPanelAtom, { opened: true }));
    await screen.findByText("There is no space you can add to yet.");
    expect((screen.getByRole("button", { name: "Page" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
