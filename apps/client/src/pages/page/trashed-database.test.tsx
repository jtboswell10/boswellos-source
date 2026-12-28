import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "@/main";
import { tablesApi } from "@/boswell/tables/api";
import Page from "./page";

vi.mock("@/main", async () => ({
  queryClient: new (await import("@tanstack/react-query")).QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  }),
}));
vi.mock("@/boswell/tables/api", async (orig) => ({
  ...(await orig<typeof import("@/boswell/tables/api")>()),
  tablesApi: { info: vi.fn(), queryRows: vi.fn() },
}));
vi.mock("@/features/editor/full-editor", () => ({ FullEditor: () => null }));
vi.mock("@/features/editor/title-editor", () => ({ TitleEditor: () => null }));
vi.mock("@/features/page/components/header/page-header", () => ({
  default: () => null,
}));
vi.mock("@/features/page-history/components/history-modal", () => ({
  default: () => null,
}));
vi.mock("@/features/comment/hooks/use-comment-deep-link", () => ({
  useCommentDeepLink: () => {},
}));

const space = {
  id: "space-1",
  slug: "general",
  membership: { permissions: [{ action: "edit", subject: "page" }] },
};
const page = {
  id: "00000000-0000-4000-8000-000000000001",
  slugId: "testBase",
  title: "Triage",
  isBase: true,
  deletedAt: new Date(),
  space,
};

describe("opening a trashed database", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    queryClient.setQueryData(["pages", page.slugId], page);
    queryClient.setQueryData(["pages", page.id], page);
    queryClient.setQueryData(["space", space.slug], space);
    queryClient.setQueryData(["entitlements"], {
      cloud: false,
      tier: "enterprise",
      features: ["bases"],
    });
    vi.mocked(tablesApi.info).mockResolvedValue({
      page: {
        id: page.id,
        slugId: page.slugId,
        title: "Triage",
        icon: null,
        spaceId: "space-1",
        parentPageId: null,
        deletedAt: new Date().toISOString(),
      },
      properties: [
        { id: "title001", pageId: page.id, name: "Name", type: "text", position: "a0", isPrimary: true, typeOptions: null },
      ],
      views: [{ id: "view0001", pageId: page.id, name: "Table", type: "table", position: "a0", config: {} }],
      rowCount: 0,
      canEdit: true,
    });
    vi.mocked(tablesApi.queryRows).mockResolvedValue({ items: [], total: 0, offset: 0, limit: 200 });
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the page trash banner and a read-only grid", async () => {
    render(
      <MantineProvider>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/s/general/p/triage-${page.slugId}`]}>
            <Routes>
              <Route path="/s/:spaceSlug/p/:pageSlug" element={<Page />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </MantineProvider>,
    );

    expect(screen.getByText(/moved this page to Trash/)).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Restore page" }).length,
    ).toBeGreaterThan(0);
    await screen.findByTestId("table-grid");
    // The database says canEdit, but a page in the trash is never editable.
    expect(screen.queryByText("New row")).toBeNull();
    expect(screen.queryByLabelText("Add a column")).toBeNull();
  });
});
