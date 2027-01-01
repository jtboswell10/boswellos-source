// BoswellOS databases (AGPL-3.0).
// "New database" in the space tree: the server makes the page, and the tree
// gets a database node that opens straight away.
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom";
import { useTreeMutation } from "./use-tree-mutation";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getPageById: vi.fn(),
  invalidate: vi.fn(),
  show: vi.fn(),
  createPage: vi.fn(),
}));

vi.mock("@/boswell/tables/api", async (orig) => ({
  ...(await orig<typeof import("@/boswell/tables/api")>()),
  tablesApi: { create: mocks.create },
}));
vi.mock("@/features/page/services/page-service.ts", () => ({ getPageById: mocks.getPageById }));
vi.mock("@/features/page/queries/page-query.ts", () => ({
  useCreatePageMutation: () => ({ mutateAsync: mocks.createPage }),
  useUpdatePageMutation: () => ({}),
  useRemovePageMutation: () => ({}),
  useMovePageMutation: () => ({}),
  updateCacheOnMovePage: vi.fn(),
  invalidateOnCreatePage: mocks.invalidate,
}));
vi.mock("@/features/websocket/use-query-emit.ts", () => ({ useQueryEmit: () => vi.fn() }));
vi.mock("@mantine/notifications", () => ({ notifications: { show: mocks.show } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/lib/config.ts", () => ({ getSpaceUrl: () => "/s/general" }));
vi.mock("@/boswell/layout/page/use-space-slug", () => ({ useSpaceSlug: () => "general" }));

const created = {
  id: "db-1",
  slugId: "dbslug01",
  title: "Plans",
  position: "a0",
  spaceId: "space-1",
  parentPageId: null,
  isBase: true,
};

function setup() {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <MemoryRouter initialEntries={["/s/general/p/home-abc"]}>{children}</MemoryRouter>
    </Provider>
  );
  return { store, ...renderHook(() => useTreeMutation("space-1"), { wrapper }) };
}

afterEach(() => vi.clearAllMocks());

describe("handleCreate for a database", () => {
  it("creates it through the databases route and puts a database node in the tree", async () => {
    mocks.create.mockResolvedValue({ page: { id: "db-1" } });
    mocks.getPageById.mockResolvedValue(created);
    const { result, store } = setup();
    await act(async () => {
      await result.current.handleCreate(null, { database: true });
    });
    expect(mocks.create).toHaveBeenCalledWith({ spaceId: "space-1" });
    expect(mocks.createPage).not.toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledWith(created);
    const tree = store.get(treeDataAtom);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ id: "db-1", isBase: true, name: "Plans", spaceId: "space-1" });
  });

  it("passes the parent when made under a page", async () => {
    mocks.create.mockResolvedValue({ page: { id: "db-1" } });
    mocks.getPageById.mockResolvedValue({ ...created, parentPageId: "parent-1" });
    const { result } = setup();
    await act(async () => {
      await result.current.handleCreate("parent-1", { database: true });
    });
    expect(mocks.create).toHaveBeenCalledWith({ spaceId: "space-1", parentPageId: "parent-1" });
  });

  it("shows a message and adds nothing when the server refuses", async () => {
    mocks.create.mockRejectedValue({ response: { data: { message: "Not allowed here" } } });
    const { result, store } = setup();
    await act(async () => {
      await result.current.handleCreate(null, { database: true });
    });
    expect(mocks.show).toHaveBeenCalledWith({ message: "Not allowed here", color: "red" });
    expect(store.get(treeDataAtom)).toEqual([]);
  });

  it("an ordinary page still goes through the page route", async () => {
    mocks.createPage.mockResolvedValue({ ...created, isBase: false, title: "" });
    const { result, store } = setup();
    await act(async () => {
      await result.current.handleCreate(null);
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(store.get(treeDataAtom)[0].isBase).toBeUndefined();
  });
});
