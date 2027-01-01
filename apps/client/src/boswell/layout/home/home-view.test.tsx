// BoswellOS layout (AGPL-3.0).
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { HomeView } from "./home-view";

const state = vi.hoisted(() => ({
  prefs: {} as any,
  pages: {} as any,
  spaces: {} as any,
  mutate: vi.fn(),
}));

const family = { id: "s1", name: "Family", slug: "family" };
const mine = { id: "s2", name: "My space", slug: "mine", isPersonal: true };
const list = (items: unknown[], more = {}) => ({
  data: { pages: [{ items }] },
  isLoading: false,
  isError: false,
  hasNextPage: false,
  ...more,
});
const favorites = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `f${i}`,
    // No space on it, so the name has to come from the person's spaces.
    page: { id: `p${i}`, slugId: `slug${i}`, title: `Page ${i}`, spaceId: "s1" },
  }));

vi.mock("@/boswell/layout/use-layout", () => ({
  useLayoutPrefs: () => state.prefs,
  useUpdateLayout: () => ({ mutate: state.mutate }),
  useMenuSpaces: () => ({ main: [family, mine], all: [family, mine] }),
}));
vi.mock("@/features/favorite/queries/favorite-query", () => ({
  useFavoritesQuery: (type: string) => (type === "page" ? state.pages : state.spaces),
}));
vi.mock("@/features/user/atoms/current-user-atom", async () => {
  const { atom } = await import("jotai");
  return {
    userAtom: atom({ id: "u", name: "Mary Ann Smith" }),
    workspaceAtom: atom({ name: "Smith Family" }),
  };
});
vi.mock("@/features/page/hooks/use-page-prefetch", () => ({
  usePagePrefetch: () => ({ prefetch: vi.fn(), cancel: vi.fn() }),
}));
vi.mock("@/features/home/components/home-ai-prompt", () => ({ default: () => <div>Ask box</div> }));
vi.mock("@/components/common/recent-changes", () => ({ default: () => <div>Recent list</div> }));
vi.mock("@/features/home/components/created-by-me", () => ({ default: () => <div>Created list</div> }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      key.replace(/{{(\w+)}}/g, (_, name) => values?.[name] ?? ""),
  }),
}));

beforeAll(() => {
  window.matchMedia ??= ((media: string) => ({
    media,
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  })) as any;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as any;
});

beforeEach(() => {
  localStorage.clear();
  state.mutate.mockClear();
  state.prefs = { data: { welcomeDismissed: false, startPage: null }, isLoading: false };
  state.pages = list([]);
  state.spaces = list([]);
});
afterEach(cleanup);

const show = () =>
  render(
    <MantineProvider env="test">
      <MemoryRouter>
        <HomeView />
      </MemoryRouter>
    </MantineProvider>,
  );
const welcome = () => screen.queryByRole("heading", { name: "Welcome to Smith Family" });

it("welcomes a new person with the start page and their spaces", () => {
  state.prefs.data.startPage = {
    id: "sp", slugId: "startslug", title: "Start here", icon: null, spaceSlug: "family", spaceName: "Family",
  };
  show();
  expect(welcome()).toBeTruthy();
  expect(screen.getByRole("link", { name: "Start here" }).getAttribute("href")).toContain("/s/family/p/");
  const spaces = within(screen.getByRole("navigation", { name: "Your spaces" }));
  expect(spaces.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/s/family", "/s/mine"]);
  expect(screen.getAllByText("Family")).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Got it" }));
  expect(state.mutate).toHaveBeenCalledWith({ welcomeDismissed: true });
});

it("shows spaces but no welcome once it was dismissed", () => {
  state.prefs.data.welcomeDismissed = true;
  show();
  expect(welcome()).toBeNull();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^Good \w+, Mary$/);
  expect(screen.getByRole("heading", { name: "Your spaces" })).toBeTruthy();
  expect(screen.getByText("Tap the star on any page to keep it here.")).toBeTruthy();
});

it.each([
  ["prefs are loading", () => (state.prefs = { isLoading: true })],
  ["prefs failed", () => (state.prefs = { isLoading: false, isError: true })],
  ["favorites are loading", () => (state.pages = { isLoading: true })],
  ["favorites failed", () => (state.pages = { isLoading: false, isError: true })],
  ["there is a favorite space", () => (state.spaces = list([{ id: "f", space: family }]))],
])("keeps the welcome away while %s", (_, arrange) => {
  arrange();
  show();
  expect(welcome()).toBeNull();
});

it("shows eight favorites, with space names, above the AI box", () => {
  state.pages = list(favorites(9));
  show();
  const section = screen.getByRole("region", { name: "Favorites" });
  const rows = within(section).getAllByRole("listitem");
  expect(rows).toHaveLength(8);
  expect(rows[0].textContent).toBe("Page 0Family");
  expect(within(section).getByRole("link", { name: "Show all favorites" }).getAttribute("href")).toBe("/favorites");
  expect(
    section.compareDocumentPosition(screen.getByText("Ask box")) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Your spaces" })).toBeNull();
  expect(screen.getByRole("link", { name: "All spaces" }).getAttribute("href")).toBe("/spaces");
});

it("leaves out Show all when everything fits", () => {
  state.pages = list(favorites(8));
  show();
  expect(screen.queryByRole("link", { name: "Show all favorites" })).toBeNull();
});

it("switches between recent pages and pages the person made", () => {
  show();
  expect(screen.getByText("Recent list")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Created by me" }));
  expect(screen.getByText("Created list")).toBeTruthy();
});
