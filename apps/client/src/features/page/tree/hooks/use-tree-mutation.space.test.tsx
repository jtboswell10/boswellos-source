// BoswellOS layout (AGPL-3.0).
// The menu shows several spaces, so a page can be made or deleted in a space
// other than the one in the address. Both must land in the page's own space.
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom";
import type { SpaceTreeNode } from "@/features/page/tree/types";
import { useTreeMutation } from "./use-tree-mutation";

const mocks = vi.hoisted(() => ({ createPage: vi.fn(), removePage: vi.fn() }));

vi.mock("@/features/page/services/page-service.ts", () => ({ getPageById: vi.fn() }));
vi.mock("@/features/page/queries/page-query.ts", () => ({
  useCreatePageMutation: () => ({ mutateAsync: mocks.createPage }),
  useUpdatePageMutation: () => ({}),
  useRemovePageMutation: () => ({ mutateAsync: mocks.removePage }),
  useMovePageMutation: () => ({}),
  updateCacheOnMovePage: vi.fn(),
  invalidateOnCreatePage: vi.fn(),
}));
vi.mock("@/features/websocket/use-query-emit.ts", () => ({ useQueryEmit: () => vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k }) }));
vi.mock("@/features/space/queries/space-query.ts", () => ({
  useGetSpacesQuery: () => ({
    data: { items: [{ id: "space-1", slug: "general" }, { id: "space-2", slug: "family" }] },
  }),
}));

afterEach(() => vi.clearAllMocks());

const node = (id: string, parentPageId: string | null, children: SpaceTreeNode[] = []) =>
  ({
    id, slugId: `${id}slug`, name: id, position: "a", spaceId: "space-2",
    parentPageId, hasChildren: children.length > 0, children,
  }) as SpaceTreeNode;

function setup(tree: SpaceTreeNode[], path: string) {
  const store = createStore();
  store.set(treeDataAtom, tree);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/s/:spaceSlug/p/:pageSlug" element={children} />
          <Route path="*" element={children} />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  return renderHook(
    () => ({ ...useTreeMutation("space-2"), path: useLocation().pathname }),
    { wrapper },
  );
}

it("opens a new page in the space it was made in", async () => {
  mocks.createPage.mockResolvedValue({ ...node("new", null), title: "" });
  const { result } = setup([], "/s/general/p/home-abc");
  await act(async () => {
    await result.current.handleCreate(null);
  });
  expect(mocks.createPage).toHaveBeenCalledWith({ spaceId: "space-2" });
  expect(result.current.path).toMatch(/^\/s\/family\/p\/.*newslug$/);
});

it("goes to the parent, or the space, of the page that was deleted", async () => {
  mocks.removePage.mockResolvedValue({});
  const child = setup([node("top", null, [node("kid", "top")])], "/s/general/p/kid-kidslug");
  await act(async () => {
    await child.result.current.handleDelete("kid");
  });
  expect(child.result.current.path).toBe("/s/family/p/top-topslug");

  const top = setup([node("top", null)], "/s/general/p/top-topslug");
  await act(async () => {
    await top.result.current.handleDelete("top");
  });
  expect(top.result.current.path).toMatch(/^\/s\/family\/?$/);
});
