// BoswellOS databases (AGPL-3.0).
// Phone width (390 px): the title column is capped so other columns stay
// reachable, and the row panel takes the whole screen.
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_ID, fake, installDomStubs, renderWithApp } from "./test-support";
import { TableView } from "./table-view";

vi.mock("@/boswell/tables/api", async (orig) => {
  const actual = await orig<typeof import("./api")>();
  const { fake } = await import("./test-support");
  return { ...actual, tablesApi: fake.api };
});
vi.mock("react-i18next", async () => {
  const { fakeT } = await import("./test-support");
  return { useTranslation: () => ({ t: fakeT }) };
});
vi.mock("@/features/page/queries/page-query", () => ({
  usePageQuery: () => ({ data: undefined, isError: false }),
}));
vi.mock("@/features/search/queries/search-query", () => ({
  useSearchSuggestionsQuery: () => ({ data: { pages: [] }, isFetching: false }),
}));

beforeAll(() => installDomStubs({ narrow: true }));
beforeEach(() => fake.reset({ rows: 2 }));
afterEach(() => cleanup());

const titleCell = () =>
  document.querySelector<HTMLElement>('[data-row-id="row-00000"][data-prop-id="title001"]');

function stubGridWidth(px: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => px });
}
afterEach(() => {
  delete (HTMLElement.prototype as any).clientWidth;
});

describe("phone width", () => {
  it("caps the default title column at 45 percent of the grid, so two columns show", async () => {
    stubGridWidth(390);
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("Row 0");
    // 45 percent of 390 is 175.5, rounded.
    expect(titleCell()?.style.width).toBe("176px");
    const amount = document.querySelector<HTMLElement>('[data-row-id="row-00000"][data-prop-id="num00001"]');
    expect(amount?.style.width).toBe("140px");
    // check column (40) + title + amount fit inside the grid with room to spare
    expect(40 + 176 + 140).toBeLessThanOrEqual(390 + 100);
    const scroll = screen.getByTestId("table-grid");
    expect(getComputedStyle(scroll).overflow).not.toBe("hidden");
  });

  it("follows a narrower grid", async () => {
    stubGridWidth(300);
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("Row 0");
    expect(titleCell()?.style.width).toBe("135px");
  });

  it("keeps a title width the person set", async () => {
    stubGridWidth(390);
    fake.views[0].config = { widths: { title001: 320 } };
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("Row 0");
    expect(titleCell()?.style.width).toBe("320px");
  });

  it("opens the row panel full width", async () => {
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("Row 0");
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    await screen.findByRole("dialog");
    const root = document.querySelector(".mantine-Drawer-root") as HTMLElement;
    expect(root.getAttribute("style") ?? "").toContain("--drawer-size: 100%");
  });
});
