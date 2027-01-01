// BoswellOS page templates (AGPL-3.0).
// "New from template" in the space tree: the server makes the page, and the tree
// gets a node with its title and icon, then opens it like any new page.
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

vi.mock("@/boswell/templates/templates-api", async (orig) => ({
  ...(await orig<typeof import("@/boswell/templates/templates-api")>()),
  templatesApi: { use: mocks.create },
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

const made = {
  id: "page-9",
  slugId: "tmplslug1",
  title: "Weekly plan",
  icon: "W",
  position: "a1",
  spaceId: "space-1",
  parentPageId: null,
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

describe("handleCreate from a template", () => {
  it("uses the template route and shows the new page in the tree with its title and icon", async () => {
    mocks.create.mockResolvedValue(made);
    const { result, store } = setup();
    let ok: unknown;
    await act(async () => {
      ok = await result.current.handleCreate(null, { templateId: "t1" });
    });
    expect(ok).toBe(true);
    expect(mocks.create).toHaveBeenCalledWith({ templateId: "t1", spaceId: "space-1", parentPageId: undefined });
    expect(mocks.createPage).not.toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledWith(made);
    expect(store.get(treeDataAtom)[0]).toMatchObject({ id: "page-9", name: "Weekly plan", icon: "W", hasChildren: false });
  });

  it("passes the parent page", async () => {
    mocks.create.mockResolvedValue({ ...made, parentPageId: "parent-1" });
    const { result } = setup();
    await act(async () => {
      await result.current.handleCreate("parent-1", { templateId: "t1" });
    });
    expect(mocks.create).toHaveBeenCalledWith({ templateId: "t1", spaceId: "space-1", parentPageId: "parent-1" });
  });

  it("says so, adds nothing and returns false when the server refuses", async () => {
    mocks.create.mockRejectedValue({ response: { data: { message: "Not found" } } });
    const { result, store } = setup();
    let ok: unknown;
    await act(async () => {
      ok = await result.current.handleCreate(null, { templateId: "t1" });
    });
    expect(ok).toBe(false);
    expect(mocks.show).toHaveBeenCalledWith({ message: "Not found", color: "red" });
    expect(store.get(treeDataAtom)).toEqual([]);
  });
});
