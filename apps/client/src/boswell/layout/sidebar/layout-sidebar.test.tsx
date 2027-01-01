// BoswellOS layout (AGPL-3.0).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createStore, Provider } from "jotai";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { customizeOpenAtom, newPanelAtom } from "@/boswell/layout/layout-atoms";
import { CustomizeModal } from "./customize-modal";
import { LayoutSidebar, type LayoutSidebarProps } from "./layout-sidebar";
import { openSpacesAtom } from "./sidebar-state";

const mocks = vi.hoisted(() => ({
  isAdmin: false,
  handleCreate: vi.fn(async () => {}),
  update: vi.fn(),
  favorites: [] as unknown[],
}));

const space = (name: string, role = "writer") => ({
  id: name.toLowerCase(),
  slug: name.toLowerCase(),
  name,
  membership: { userId: "me", role },
});
const team = space("Team");
const family = space("Family", "reader");
const old = space("Old");
const all = [team, family, old];

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values: Record<string, unknown> = {}) =>
      key.replace(/{{(\w+)}}/g, (_, name) => String(values[name])),
  }),
}));
vi.mock("@/boswell/layout/use-layout", () => ({
  useIsPhone: () => false,
  useMenuSpaces: () => ({
    main: [team, family],
    more: [old],
    hidden: [],
    all,
    isLoading: false,
    isError: false,
  }),
  useUpdateLayout: () => ({ mutate: mocks.update, isPending: false }),
}));
vi.mock("@/features/space/queries/space-query.ts", () => ({
  prefetchSpace: () => {},
  useGetSpaceBySlugQuery: (slug?: string) => {
    if (slug === "attic") return { data: space("Attic") };
    const found = all.find((s) => s.slug === slug);
    if (!found) return {};
    const permissions = [
      { action: found.membership.role === "reader" ? "read" : "manage", subject: "page" },
    ];
    return { data: { ...found, membership: { ...found.membership, permissions } } };
  },
}));
vi.mock("@/features/page/tree/components/space-tree.tsx", () => ({
  default: (props: { spaceId: string; spaceSlug: string; readOnly: boolean }) => (
    <div data-testid={`tree-${props.spaceId}`} data-readonly={props.readOnly}>
      <a href={`/s/${props.spaceSlug}/p/x-1`} onClick={(e) => e.preventDefault()}>
        Page of {props.spaceId}
      </a>
      <button type="button">Row menu of {props.spaceId}</button>
    </div>
  ),
}));
vi.mock("@/features/page/tree/hooks/use-tree-mutation.ts", () => ({
  useTreeMutation: () => ({ handleCreate: mocks.handleCreate }),
}));
vi.mock("./space-menu", () => ({ SpaceMenu: () => null }));
vi.mock("@/boswell/layout/invite/invite-people-modal", () => ({ InvitePeopleModal: () => null }));
vi.mock("@/hooks/use-user-role.tsx", () => ({ default: () => ({ isAdmin: mocks.isAdmin }) }));
vi.mock("@/features/search/constants", () => ({ searchSpotlight: { open: () => {} } }));
vi.mock("@/features/favorite/queries/favorite-query", () => ({
  useFavoritesQuery: (type: string) => ({
    data: { pages: [{ items: type === "page" ? mocks.favorites : [] }] },
  }),
}));
vi.mock("@/features/space/components/space-avatar", () => ({ SpaceAvatar: () => null }));

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  mocks.isAdmin = false;
  mocks.favorites = [];
});

function show(path = "/home", props: LayoutSidebarProps = {}) {
  const store = createStore();
  store.set(openSpacesAtom, []);
  const element = <LayoutSidebar {...props} />;
  const router = createMemoryRouter(
    [
      { path: "/s/:spaceSlug", element },
      { path: "/s/:spaceSlug/p/:pageSlug", element },
      { path: "*", element },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider env="test">
        <Provider store={store}>
          <RouterProvider router={router} />
          <CustomizeModal />
        </Provider>
      </MantineProvider>
    </QueryClientProvider>,
  );
  return { store, router };
}

const before = (a: HTMLElement, b: HTMLElement) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

it("opens several spaces at once and remembers them", () => {
  show();
  expect(screen.queryByTestId("tree-team")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show pages in Team" }));
  fireEvent.click(screen.getByRole("button", { name: "Show pages in Family" }));
  expect(screen.getByTestId("tree-team").dataset.readonly).toBe("false");
  expect(screen.getByTestId("tree-family").dataset.readonly).toBe("true");
  expect(JSON.parse(localStorage.getItem("boswell-menu-open-spaces")!)).toEqual(["team", "family"]);
  fireEvent.click(screen.getByRole("button", { name: "Hide pages in Team" }));
  expect(screen.queryByTestId("tree-team")).toBeNull();
  expect(screen.getByTestId("tree-family")).toBeTruthy();
});

it("opens the current page's space by itself, even under More, and lets it be closed", () => {
  show("/s/old/p/letter-1");
  expect(screen.getByTestId("tree-old")).toBeTruthy();
  expect(localStorage.getItem("boswell-menu-open-spaces")).toBe("[]");
  fireEvent.click(screen.getByRole("button", { name: "Hide pages in Old" }));
  expect(screen.queryByTestId("tree-old")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More spaces (1)" }));
  expect(screen.queryByRole("link", { name: "Old" })).toBeNull();
});

it("shows a current space that isn't in the list", () => {
  show("/s/attic/p/box-1");
  expect(screen.getByTestId("tree-attic")).toBeTruthy();
});

it("keeps More closed until asked, then remembers", () => {
  show();
  expect(screen.queryByRole("link", { name: "Old" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More spaces (1)" }));
  expect(screen.getByRole("link", { name: "Old" })).toBeTruthy();
  expect(localStorage.getItem("boswell-menu-more-open")).toBe("true");
});

it("adds a page to the space whose plus was pressed, not the one on screen", async () => {
  show("/s/old");
  expect(screen.queryByRole("button", { name: "Add a page in Family" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add a page in Team" }));
  await waitFor(() =>
    expect(mocks.handleCreate).toHaveBeenCalledWith(null, { spaceSlug: "team" }),
  );
});

it("opens New for the current space", () => {
  const { store } = show("/s/team");
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  expect(store.get(newPanelAtom)).toEqual({ opened: true, spaceId: "team" });
});

it("offers Invite people only to those who may", () => {
  show();
  expect(screen.queryByText("Invite people")).toBeNull();
  cleanup();
  mocks.isAdmin = true;
  show();
  expect(screen.getByRole("button", { name: "Invite people" })).toBeTruthy();
});

it("on a phone starts with Spaces and tells the panel when a choice is made", () => {
  const onNavigate = vi.fn();
  show("/home", { variant: "phone", onNavigate });
  expect(screen.queryByText("Search")).toBeNull();
  expect(screen.queryByText("Home")).toBeNull();
  expect(screen.queryByRole("button", { name: "New" })).toBeNull();
  expect(
    before(screen.getByRole("heading", { name: "Spaces" }), screen.getByRole("heading", { name: "Favorites" })),
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Show pages in Team" }));
  fireEvent.click(screen.getByRole("button", { name: "Row menu of team" }));
  expect(onNavigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Page of team"));
  expect(onNavigate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("link", { name: "Family" }));
  expect(onNavigate).toHaveBeenCalledTimes(2);
});

it("shows a few favorites with a way to the rest", () => {
  show();
  expect(screen.getByText("Star a page to keep it here")).toBeTruthy();
  cleanup();
  mocks.favorites = Array.from({ length: 6 }, (_, i) => ({
    id: `f${i}`,
    page: { id: `p${i}`, slugId: `s${i}`, title: `Note ${i}`, spaceId: "team" },
  }));
  show();
  expect(screen.getByRole("link", { name: "Note 4" }).getAttribute("href")).toContain("/s/team/p/");
  expect(screen.queryByRole("link", { name: "Note 5" })).toBeNull();
  expect(screen.getByRole("link", { name: "Show all" }).getAttribute("href")).toBe("/favorites");
});

it("saves the order and groups chosen in Customize, starting from the menu as it is", async () => {
  const { store } = show();
  fireEvent.click(screen.getByRole("button", { name: "Customize your spaces" }));
  const dialog = within(await screen.findByRole("dialog"));
  const up = dialog.getByRole("button", { name: "Move Family up" });
  fireEvent.click(up);
  expect(up.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(up);
  fireEvent.change(dialog.getByLabelText("Where to show Old"), { target: { value: "main" } });
  fireEvent.change(dialog.getByLabelText("Where to show Team"), { target: { value: "hidden" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));

  const [input, { onSuccess }] = mocks.update.mock.calls[0];
  expect(input).toEqual({ pinned: ["family", "old"], hidden: ["team"] });
  expect(store.get(customizeOpenAtom)).toBe(true);
  onSuccess();
  expect(store.get(customizeOpenAtom)).toBe(false);
});
