// BoswellOS layout (AGPL-3.0).
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "@/main.tsx";
import api from "@/lib/api-client";
import { currentUserAtom } from "@/features/user/atoms/current-user-atom.ts";
import Breadcrumb from "@/features/page/components/breadcrumbs/breadcrumb";
import PageHeaderMenu from "@/features/page/components/header/page-header-menu";
import StarButton from "@/features/favorite/components/star-button";
import { SpaceTreeRow } from "@/features/page/tree/components/space-tree-row";
import { PhonePageBar } from "./phone-page-bar";

vi.mock("@/main.tsx", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  return {
    queryClient: new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    }),
  };
});
vi.mock("@/lib/api-client", () => ({ default: { post: vi.fn(), get: vi.fn() } }));

const post = vi.mocked(api.post);
let phone = false;

beforeAll(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  phone = false;
  post.mockReset();
  post.mockImplementation(() => new Promise(() => {}));
  window.history.replaceState({ idx: 0 }, "");
  queryClient.setQueryData(["pages", "soup"], {
    id: "soup-id",
    slugId: "soup",
    title: "Soup",
    parentPageId: "food-id",
    spaceId: "family-id",
    space: { id: "family-id", name: "Family", slug: "family" },
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  queryClient.setQueryData(["breadcrumbs", "soup-id"], [
    { id: "food-id", slugId: "food", title: "Food" },
    { id: "soup-id", slugId: "soup", title: "Soup" },
  ]);
  queryClient.setQueryData(["favorite-ids", "page", undefined], {
    items: [],
    meta: {},
  });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}
const where = () => screen.getByTestId("where").textContent;

function show(ui: ReactNode, { entries = ["/s/family/p/soup"], role = "member" } = {}) {
  const store = createStore();
  store.set(currentUserAtom, { user: { id: "me", role } } as any);
  return render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <MantineProvider env="test">
          <MemoryRouter initialEntries={entries}>
            <Where />
            <Routes>
              <Route path="/s/:spaceSlug/p/:pageSlug" element={ui} />
              <Route path="*" element={null} />
            </Routes>
          </MemoryRouter>
        </MantineProvider>
      </Provider>
    </QueryClientProvider>,
  );
}

it("shows the space, then the pages above, without the menu's tree", () => {
  show(<Breadcrumb />);
  expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Family",
    "Food",
    "Soup",
  ]);
  expect(screen.getByText("Family").getAttribute("href")).toBe("/s/family");
});

it("goes back to the last screen in the app", () => {
  window.history.replaceState({ idx: 1 }, "");
  show(<PhonePageBar />, { entries: ["/home", "/s/family/p/soup"] });
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(where()).toBe("/home");
});

it("goes up to the parent page when opened from an outside link", () => {
  show(<PhonePageBar />);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(where()).toBe("/s/family/p/food-food");
});

it("goes up to the space from a top page opened from outside", () => {
  queryClient.setQueryData(["pages", "soup"], (old: any) => ({
    ...old,
    parentPageId: null,
  }));
  show(<PhonePageBar />);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(where()).toBe("/s/family");
});

it("fills the star at once and empties it when saving fails", async () => {
  let fail: (error: Error) => void;
  post.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
  show(<StarButton type="page" pageId="soup-id" name="Soup" />);
  fireEvent.click(screen.getByRole("button", { name: "Add Soup to favorites" }));
  await screen.findByRole("button", { name: "Remove Soup from favorites" });
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  await act(async () => fail(new Error("offline")));
  await screen.findByRole("button", { name: "Add Soup to favorites" });
});

it("offers the Start here page to admins only, by its current state", async () => {
  const prefs = { pinned: [], hidden: [], suggested: [], startPage: { id: "soup-id" } };
  queryClient.setQueryData(["layout-prefs"], prefs);
  show(<PageHeaderMenu readOnly />, { role: "admin" });
  fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
  fireEvent.click(await screen.findByText("Stop using as Start here page"));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith("/layout/start-page", { pageId: null }),
  );
  cleanup();

  show(<PageHeaderMenu readOnly />);
  fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
  await screen.findByText("Copy link");
  expect(screen.queryByText(/Start here page/)).toBeNull();
});

it("keeps comments within reach on the phone", async () => {
  phone = true;
  show(<PageHeaderMenu readOnly />);
  expect(screen.queryByRole("button", { name: "Comments" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
  await screen.findByText("Comments");
  expect(screen.getByRole("button", { name: "Add Soup to favorites" })).toBeTruthy();
});

const rowProps = {
  node: {
    id: "trip-id",
    slugId: "trip",
    name: "Trip",
    spaceId: "travel-id",
    hasChildren: false,
    children: [],
    canEdit: true,
  },
  level: 0,
  isOpen: false,
  hasChildren: false,
  isSelected: false,
  isDragging: false,
  isReceivingDrop: null,
  rowRef: () => {},
  tabIndex: 0,
  treeItemProps: {
    role: "treeitem",
    "aria-level": 1,
    "aria-label": "Trip",
    "data-row-id": "trip-id",
  },
  toggleOpen: () => {},
  readOnly: false,
  onPagePress: () => {},
  onPageClick: () => {},
} as any;

it("links a menu row to its own space, not the one on screen", () => {
  queryClient.setQueryData(["spaces", { limit: 100 }], {
    items: [{ id: "travel-id", slug: "travel", name: "Travel" }],
  });
  show(<SpaceTreeRow {...rowProps} />);
  expect(screen.getByRole("treeitem").getAttribute("href")).toBe(
    "/s/travel/p/trip-trip",
  );
});

it("lets the keyboard use a menu row's buttons", async () => {
  const onTreeKey = vi.fn();
  show(
    <div onKeyDown={onTreeKey}>
      <SpaceTreeRow {...rowProps} spaceSlug="travel" />
    </div>,
  );
  const menu = screen.getByRole("button", { name: "Page menu for Trip" });
  const add = screen.getByRole("button", { name: "Create subpage of Trip" });
  expect([menu.tabIndex, add.tabIndex]).toEqual([0, 0]);
  fireEvent.keyDown(menu, { key: " " });
  expect(onTreeKey).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("treeitem"), { key: "F10", shiftKey: true });
  await screen.findByText("Copy link");
});
