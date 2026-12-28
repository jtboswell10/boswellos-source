// BoswellOS databases (AGPL-3.0).
// The board on the database screen, against the in-memory server. Dragging is
// simulated by calling the drop handler the board gives to pragmatic-drag-and-drop.
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_ID, fake, fakeT, installDomStubs, renderWithApp } from "../test-support";
import { TableView } from "../table-view";
import type { TableProperty, TableRow, ViewConfig } from "../types";

const dnd = vi.hoisted(() => ({
  monitor: null as null | { onDrop: (args: unknown) => void },
  draggables: 0,
}));

vi.mock("@atlaskit/pragmatic-drag-and-drop/element/adapter", () => ({
  draggable: () => {
    dnd.draggables += 1;
    return () => {};
  },
  dropTargetForElements: () => () => {},
  monitorForElements: (config: { onDrop: (args: unknown) => void }) => {
    dnd.monitor = config;
    return () => {
      dnd.monitor = null;
    };
  },
}));
vi.mock("@atlaskit/pragmatic-drag-and-drop-auto-scroll/element", () => ({
  autoScrollForElements: () => () => {},
}));
vi.mock("@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge", () => ({
  attachClosestEdge: (data: object) => data,
  extractClosestEdge: (data: { edge?: string }) => data.edge ?? null,
}));
vi.mock("@atlaskit/pragmatic-drag-and-drop-live-region", () => ({ announce: vi.fn() }));
vi.mock("@/boswell/tables/api", async (orig) => {
  const actual = await orig<typeof import("./../api")>();
  const { fake } = await import("../test-support");
  return { ...actual, tablesApi: fake.api };
});
vi.mock("react-i18next", async () => {
  const { fakeT } = await import("../test-support");
  return { useTranslation: () => ({ t: fakeT }) };
});
vi.mock("@/features/page/queries/page-query", () => ({
  usePageQuery: () => ({ data: undefined, isError: false }),
}));
vi.mock("@/features/search/queries/search-query", () => ({
  useSearchSuggestionsQuery: () => ({ data: { pages: [] }, isFetching: false }),
}));

beforeAll(() => installDomStubs());
afterEach(() => {
  cleanup();
  notifications.clean();
  vi.clearAllMocks();
  dnd.draggables = 0;
});

const OPEN = "stat0001";
const CLOSED = "stat0002";
const G = "status01";

/** A board view over the fake database. `statuses[i]` is the status of row i. */
function setupBoard(
  statuses: (string | undefined)[],
  opts: { canEdit?: boolean; config?: ViewConfig } = {},
) {
  fake.reset({ rows: statuses.length, canEdit: opts.canEdit ?? true });
  fake.rows.forEach((r, i) => {
    const s = statuses[i];
    if (s) r.cells[G] = s;
  });
  fake.views = [
    {
      id: "board001",
      pageId: PAGE_ID,
      name: "Board",
      type: "board",
      position: "a0",
      config: opts.config ?? { groupBy: G },
    },
  ];
}

async function mount(editable = true) {
  const utils = renderWithApp(<TableView pageId={PAGE_ID} editable={editable} />);
  await screen.findByTestId("board");
  return utils;
}

const column = (name: string) => screen.getByRole("list", { name });
const cardsIn = (name: string) => within(column(name)).queryAllByRole("button", { name: /^Row \d+/ });
const titlesIn = (name: string) =>
  within(column(name))
    .queryAllByRole("listitem")
    .map((li) => li.querySelector('[role="button"]')?.textContent ?? "");

const cardEl = (rowId: string) =>
  document.querySelector<HTMLElement>(`[data-card-id="${rowId}"]`) as HTMLElement;

/** Drop a card the way the drag library reports it. */
function drop(rowId: string, over: { columnKey: string; rowId?: string; edge?: "top" | "bottom" }) {
  act(() => {
    dnd.monitor?.onDrop({
      source: { data: { type: "board-card", rowId } },
      location: {
        current: {
          dropTargets: [
            over.rowId
              ? { data: { type: "board-card", rowId: over.rowId, columnKey: over.columnKey, edge: over.edge } }
              : { data: { type: "board-column", columnKey: over.columnKey } },
          ],
        },
      },
    });
  });
}

describe("board columns and cards", () => {
  it("shows No value first, then the options in order, with counts and empty columns", async () => {
    setupBoard([OPEN, undefined, OPEN]);
    await mount();
    const lists = screen.getAllByRole("list").map((l) => l.getAttribute("aria-label"));
    expect(lists).toEqual(["No value", "Open", "Closed"]);
    expect(titlesIn("Open")).toEqual(["Row 0", "Row 2"]);
    expect(titlesIn("Closed")).toEqual([]);
    const counts = Array.from(document.querySelectorAll('[data-column-key] > div > span:last-child')).map((e) => e.textContent);
    expect(counts).toEqual(["1", "2", "0"]);
  });

  it("counts a cell whose option no longer exists as No value", async () => {
    setupBoard(["gone0000", OPEN]);
    await mount();
    expect(titlesIn("No value")).toEqual(["Row 0"]);
  });

  it("hides an empty No value column when the person cannot edit", async () => {
    setupBoard([OPEN, CLOSED], { canEdit: false });
    await mount(true);
    expect(screen.queryByRole("list", { name: "No value" })).toBeNull();
    expect(screen.getAllByRole("list")).toHaveLength(2);
  });

  it("shows fields that have a value, checkboxes with their name, and Untitled", async () => {
    setupBoard([OPEN, OPEN]);
    fake.rows[0].cells.amount = undefined as never;
    fake.rows[0].cells.num00001 = 12;
    fake.rows[0].cells.done0001 = true;
    fake.rows[1].cells.title001 = "";
    await mount();
    const first = cardEl("row-00000");
    expect(within(first).getByText("Row 0")).toBeTruthy();
    expect(within(first).getByText("$12.00")).toBeTruthy();
    expect(within(first).getByText("Done")).toBeTruthy();
    expect(within(cardEl("row-00001")).getByText("Untitled")).toBeTruthy();
    // The grouped column is not repeated on the card.
    expect(within(first).queryByText("Open")).toBeNull();
  });

  it("opens the row panel on click, Enter and Space, but not from a link", async () => {
    setupBoard([OPEN]);
    fake.rows[0].cells.site0001 = "example.com";
    await mount();
    const body = within(cardEl("row-00000")).getByRole("button", { name: /^Row 0/ });
    fireEvent.click(within(cardEl("row-00000")).getByRole("link", { name: "example.com" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(body);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    cleanup();
    for (const key of ["Enter", " "]) {
      setupBoard([OPEN]);
      await mount();
      fireEvent.keyDown(within(cardEl("row-00000")).getByRole("button", { name: /^Row 0/ }), { key });
      expect(await screen.findByRole("dialog")).toBeTruthy();
      cleanup();
    }
  });

  it("draws 50 cards per column and adds 50 with Show more", async () => {
    setupBoard(Array.from({ length: 120 }, () => OPEN));
    await mount();
    await waitFor(() => expect(within(column("Open")).getAllByRole("listitem")).toHaveLength(50));
    fireEvent.click(screen.getByRole("button", { name: "Show more cards in Open" }));
    expect(within(column("Open")).getAllByRole("listitem")).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: "Show more cards in Open" }));
    expect(within(column("Open")).getAllByRole("listitem")).toHaveLength(120);
    expect(screen.queryByRole("button", { name: "Show more cards in Open" })).toBeNull();
  });
});

describe("Move to, add card, delete", () => {
  it("moves a card from its menu: every column, current one checked", async () => {
    setupBoard([OPEN]);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Options for Row 0" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.slice(0, 3).map((i) => i.textContent)).toEqual(["No value", "Open", "Closed"]);
    expect(items.slice(0, 3).map((i) => i.getAttribute("aria-current"))).toEqual([null, "true", null]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Closed" }));
    await waitFor(() =>
      expect(fake.api.updateRows).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        updates: [{ rowId: "row-00000", cells: { [G]: CLOSED } }],
      }),
    );
    expect(titlesIn("Closed")).toEqual(["Row 0"]);
    expect(fake.api.reorderRow).not.toHaveBeenCalled();
  });

  it("moves a card to No value with null", async () => {
    setupBoard([OPEN]);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Options for Row 0" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "No value" }));
    await waitFor(() =>
      expect(fake.api.updateRows).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        updates: [{ rowId: "row-00000", cells: { [G]: null } }],
      }),
    );
  });

  it("deletes a row from the menu, with undo", async () => {
    setupBoard([OPEN]);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Options for Row 0" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete row" }));
    await waitFor(() => expect(fake.api.deleteRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rowIds: ["row-00000"] }));
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("adds a card with the grouped cell set and opens the panel once it is saved", async () => {
    setupBoard([OPEN]);
    await mount();
    fake.hold("createRows");
    fireEvent.click(screen.getByRole("button", { name: "New card in Closed" }));
    await waitFor(() => expect(titlesIn("Closed")).toHaveLength(1));
    // Still the temporary row: no panel yet.
    expect(screen.queryByRole("dialog")).toBeNull();
    fake.release("createRows");
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(fake.api.createRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rows: [{ cells: { [G]: CLOSED } }] });
    expect(fake.api.updateRows).not.toHaveBeenCalled();
  });

  it("adds a card in No value without a cell", async () => {
    setupBoard([OPEN]);
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "New card in No value" }));
    await waitFor(() => expect(fake.api.createRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rows: [{}] }));
  });
});

describe("dragging", () => {
  it("sets the cell, then puts the card directly after the last card of the column", async () => {
    // rows: 0 Open, 1 Closed, 2 Open, 3 none
    setupBoard([OPEN, CLOSED, OPEN, undefined]);
    await mount();
    drop("row-00003", { columnKey: OPEN });
    await waitFor(() => expect(fake.api.reorderRow).toHaveBeenCalled());
    expect(fake.api.updateRows).toHaveBeenCalledWith({
      pageId: PAGE_ID,
      updates: [{ rowId: "row-00003", cells: { [G]: OPEN } }],
    });
    expect(fake.api.reorderRow).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: "row-00003", afterRowId: "row-00002" });
    expect(fake.api.updateRows.mock.invocationCallOrder[0]).toBeLessThan(
      fake.api.reorderRow.mock.invocationCallOrder[0],
    );
    expect(titlesIn("Open")).toEqual(["Row 0", "Row 2", "Row 3"]);
  });

  it("drops at the top of a column directly before its first card in the overall order", async () => {
    setupBoard([OPEN, CLOSED, OPEN, undefined]);
    await mount();
    drop("row-00003", { columnKey: CLOSED, rowId: "row-00001", edge: "top" });
    await waitFor(() => expect(fake.api.reorderRow).toHaveBeenCalled());
    expect(fake.api.reorderRow).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: "row-00003", afterRowId: "row-00000" });
  });

  it("drops in the middle directly after the card above", async () => {
    setupBoard([OPEN, OPEN, OPEN, undefined]);
    await mount();
    drop("row-00003", { columnKey: OPEN, rowId: "row-00001", edge: "bottom" });
    await waitFor(() => expect(fake.api.reorderRow).toHaveBeenCalled());
    expect(fake.api.reorderRow).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: "row-00003", afterRowId: "row-00001" });
  });

  it("reorders inside the same column without touching the cell", async () => {
    setupBoard([OPEN, OPEN, OPEN]);
    await mount();
    drop("row-00000", { columnKey: OPEN });
    await waitFor(() => expect(fake.api.reorderRow).toHaveBeenCalled());
    expect(fake.api.reorderRow).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: "row-00000", afterRowId: "row-00002" });
    expect(fake.api.updateRows).not.toHaveBeenCalled();
  });

  it("sends only the cell into an empty column", async () => {
    setupBoard([OPEN]);
    await mount();
    drop("row-00000", { columnKey: CLOSED });
    await waitFor(() => expect(fake.api.updateRows).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.api.reorderRow).not.toHaveBeenCalled();
  });

  it("does not send a reorder when the cell change fails, and the card goes back", async () => {
    setupBoard([OPEN, CLOSED, OPEN, undefined]);
    await mount();
    fake.fail("updateRows");
    drop("row-00003", { columnKey: OPEN });
    await waitFor(() => expect(fake.api.updateRows).toHaveBeenCalled());
    await waitFor(() => expect(titlesIn("No value")).toEqual(["Row 3"]));
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.api.reorderRow).not.toHaveBeenCalled();
  });

  it("only changes the column when order cannot change (sorted), and ignores same-column drops", async () => {
    setupBoard([OPEN, CLOSED, OPEN, undefined], {
      config: { groupBy: G, sorts: [{ propertyId: "title001", direction: "asc" }] },
    });
    await mount();
    drop("row-00000", { columnKey: OPEN });
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.api.updateRows).not.toHaveBeenCalled();
    drop("row-00003", { columnKey: CLOSED, rowId: "row-00001", edge: "top" });
    await waitFor(() => expect(fake.api.updateRows).toHaveBeenCalledWith({
      pageId: PAGE_ID,
      updates: [{ rowId: "row-00003", cells: { [G]: CLOSED } }],
    }));
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.api.reorderRow).not.toHaveBeenCalled();
  });

  it("is read-only for people who cannot edit: no dragging, no New, no Move to, no delete", async () => {
    setupBoard([OPEN], { canEdit: false });
    await mount(true);
    expect(dnd.draggables).toBe(0);
    expect(screen.queryByRole("button", { name: /^New card/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Options for Row 0" }));
    expect(await screen.findByRole("menuitem", { name: "Open" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Closed" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Delete row" })).toBeNull();
  });
});

describe("loading every row", () => {
  it("keeps fetching until all rows are here", async () => {
    setupBoard(Array.from({ length: 450 }, (_, i) => (i % 2 ? OPEN : CLOSED)));
    await mount();
    await waitFor(() => expect(fake.api.queryRows).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByText("450 rows")).toBeTruthy());
    expect(fake.api.queryRows.mock.calls.map((c) => c[0].offset)).toEqual([0, 200, 400]);
  });

  it("stops on an error, says so, shows plus signs, and goes on after Try again", async () => {
    setupBoard(Array.from({ length: 450 }, () => OPEN));
    const real = fake.api.queryRows.getMockImplementation() as (i: unknown) => Promise<unknown>;
    let broken = true;
    fake.api.queryRows.mockImplementation(async (input: { offset?: number }) => {
      if (broken && (input.offset ?? 0) > 0) throw { response: { status: 500, data: { message: "Boom" } } };
      return real(input);
    });
    await mount();
    expect(await screen.findByText("Some rows could not be loaded.")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 60));
    expect(fake.api.queryRows).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-column-key="stat0001"] span:last-child')?.textContent).toBe("200+");
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Some rows could not be loaded.")).toBeNull());
    await waitFor(() =>
      expect(document.querySelector('[data-column-key="stat0001"] span:last-child')?.textContent).toBe("450"),
    );
  });
});

describe("grouping state", () => {
  it("asks which select column to group by when groupBy is missing, and saves the choice", async () => {
    setupBoard([OPEN], { config: {} });
    await mount();
    expect(screen.getByText("Choose a column to group by")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    await waitFor(() =>
      expect(fake.api.updateView).toHaveBeenCalledWith(
        expect.objectContaining({ viewId: "board001", config: { groupBy: G } }),
      ),
    );
    expect(await screen.findByRole("list", { name: "Open" })).toBeTruthy();
  });

  it("treats a groupBy that is no longer a select column as missing", async () => {
    setupBoard([OPEN], { config: { groupBy: "title001" } });
    await mount();
    expect(screen.getByText("Choose a column to group by")).toBeTruthy();
  });

  it("lets a read-only person choose for themselves without saving", async () => {
    setupBoard([OPEN], { config: {}, canEdit: false });
    await mount(true);
    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    expect(await screen.findByRole("list", { name: "Open" })).toBeTruthy();
    expect(fake.api.updateView).not.toHaveBeenCalled();
  });

  it("explains a database with no select column and makes Status 2 when Status is taken", async () => {
    setupBoard([undefined]);
    fake.properties = fake.properties
      .filter((p: TableProperty) => p.type !== "select")
      .map((p: TableProperty) => (p.id === "tags0001" ? { ...p, type: "text" as const, typeOptions: null } : p));
    fake.properties.push({ ...fake.properties[0], id: "name0002", name: "Status", isPrimary: false });
    fake.views[0].config = {};
    await mount();
    expect(screen.getByText("A board needs a select column")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create a Status column" }));
    await waitFor(() =>
      expect(fake.api.createProperty).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Status 2",
          type: "select",
          typeOptions: {
            options: [
              expect.objectContaining({ name: "To do", color: "gray" }),
              expect.objectContaining({ name: "In progress", color: "blue" }),
              expect.objectContaining({ name: "Done", color: "green" }),
            ],
          },
        }),
      ),
    );
    expect(await screen.findByRole("list", { name: "In progress" })).toBeTruthy();
    expect(fake.api.updateView).toHaveBeenCalled();
  });

  it("offers no Status button to people who cannot edit", async () => {
    setupBoard([undefined], { canEdit: false });
    fake.properties = fake.properties.filter((p: TableProperty) => p.type !== "select");
    fake.views[0].config = {};
    await mount(true);
    expect(screen.getByText("A board needs a select column")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create a Status column" })).toBeNull();
  });

  it("changes the grouped column from the Group by menu, current one checked", async () => {
    setupBoard([OPEN]);
    await mount();
    expect(screen.queryByRole("button", { name: "Wrap cells" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Group by" }));
    const item = await screen.findByRole("menuitem", { name: "Status" });
    expect(item.getAttribute("aria-current")).toBe("true");
  });
});

describe("making a board view", () => {
  const rowsOf = (list: TableRow[]) => list;
  it("creates a board grouped by the first select column", async () => {
    fake.reset({ rows: 2 });
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByTestId("table-grid");
    fireEvent.click(screen.getByRole("button", { name: "Add view" }));
    const type = screen.getByRole("radiogroup", { name: "View type" });
    const labels = within(type).getAllByRole("radio").map((r) => (r as HTMLInputElement).value);
    expect(labels).toEqual(["table", "board"]);
    fireEvent.click(within(type).getByLabelText("Board"));
    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "Pipeline" } });
    const submit = screen.getAllByRole("button", { name: "Add view" }).find((b) => (b as HTMLButtonElement).type === "submit");
    fireEvent.click(submit as HTMLElement);
    await waitFor(() =>
      expect(fake.api.createView).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        name: "Pipeline",
        type: "board",
        config: { groupBy: G },
      }),
    );
    expect(await screen.findByTestId("board")).toBeTruthy();
    expect(rowsOf(fake.rows)).toHaveLength(2);
  });
});
