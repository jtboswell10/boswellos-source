// BoswellOS layout (AGPL-3.0). Two spaces' trees on screen at once.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { Provider } from "jotai";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import SpaceTree from "./space-tree";

const { getBreadcrumbs } = vi.hoisted(() => ({
  getBreadcrumbs: vi.fn(async () => []),
}));

vi.mock("@/main.tsx", () => ({
  queryClient: { fetchQuery: () => getBreadcrumbs() },
}));
vi.mock("@/features/page/services/page-service.ts", async (original) => ({
  ...(await original<object>()),
  getPageBreadcrumbs: getBreadcrumbs,
}));
vi.mock("@/features/page/queries/page-query", () => {
  // Same object on every render, as the real query gives; new ones loop forever.
  const roots = Object.fromEntries(
    ["team", "family"].map((spaceId) => [
      spaceId,
      {
        pages: [
          {
            items: [
              {
                id: `${spaceId}-root`,
                slugId: `${spaceId}1`,
                title: `${spaceId} page`,
                position: "a",
                spaceId,
              },
            ],
          },
        ],
      },
    ]),
  );
  return {
    useGetRootSidebarPagesQuery: ({ spaceId }: { spaceId: string }) => ({
      data: roots[spaceId],
    }),
    // The page on screen is a deep one in "team" that no tree has loaded yet.
    usePageQuery: () => ({
      data: { id: "deep", slugId: "deep1", title: "Deep", spaceId: "team" },
    }),
    useUpdatePageMutation: () => ({}),
    fetchAllAncestorChildren: async () => [],
  };
});
vi.mock("../hooks/use-tree-mutation", () => ({ useTreeMutation: () => ({}) }));
vi.mock("@/boswell/layout/page/use-space-slug", () => ({
  useSpaceSlug: (_id: string, known?: string) => known,
}));
vi.mock("./space-tree-node-menu", () => ({ NodeMenu: () => null }));
vi.mock("@/components/ui/emoji-picker", () => ({ default: () => null }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        start: index * 32,
        size: 32,
      })),
    getTotalSize: () => count * 32,
    scrollToIndex: () => {},
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getBreadcrumbs.mockClear();
});

function show(...spaces: string[]) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  render(
    <MantineProvider env="test">
      <Provider>
        <MemoryRouter initialEntries={["/s/team/p/deep-deep1"]}>
          <Routes>
            <Route
              path="/s/:spaceSlug/p/:pageSlug"
              element={spaces.map((id) => (
                <SpaceTree
                  key={id}
                  spaceId={id}
                  spaceSlug={id}
                  readOnly={false}
                />
              ))}
            />
          </Routes>
        </MemoryRouter>
      </Provider>
    </MantineProvider>,
  );
}

it("links each page to its own space, whatever space is on screen", async () => {
  show("team", "family");
  const link = (await screen.findByText("family page")).closest("a")!;
  expect(link.getAttribute("href")).toMatch(/^\/s\/family\/p\//);
  expect(
    (await screen.findByText("team page")).closest("a")!.getAttribute("href"),
  ).toMatch(/^\/s\/team\/p\//);
});

it("looks for the open page's parents only in the page's own space", async () => {
  show("family");
  await screen.findByText("family page");
  expect(getBreadcrumbs).not.toHaveBeenCalled();
  cleanup();
  show("team");
  await waitFor(() => expect(getBreadcrumbs).toHaveBeenCalled());
});
