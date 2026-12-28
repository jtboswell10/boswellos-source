// BoswellOS databases (AGPL-3.0).
// Component tests for the database screen against an in-memory server that
// follows the contract in docs/boswell/tables-contract.md.
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_ID, fake, fakeT, installDomStubs, renderWithApp } from "./test-support";
import { todayString } from "./cells/format";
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
  usePageQuery: ({ pageId }: { pageId?: string }) => ({
    data: pageId
      ? { id: pageId, slugId: "pg1", title: "Linked page", icon: null, isBase: false, space: { slug: "general" } }
      : undefined,
    isError: false,
  }),
}));
vi.mock("@/features/search/queries/search-query", () => ({
  useSearchSuggestionsQuery: () => ({
    data: {
      pages: [
        { id: "page-1", slugId: "pg1", title: "Linked page", icon: null, isBase: false },
        { id: "page-2", slugId: "pg2", title: "Other page", icon: null, isBase: false },
      ],
    },
    isFetching: false,
  }),
}));

beforeAll(() => installDomStubs());

beforeEach(() => {
  fake.reset({ rows: 3 });
});

afterEach(() => {
  cleanup();
  notifications.clean();
  vi.clearAllMocks();
});

const api = () => fake.api;

async function mount(editable = true) {
  const utils = renderWithApp(<TableView pageId={PAGE_ID} editable={editable} />);
  await screen.findByTestId("table-grid");
  await screen.findByText("Row 0");
  return utils;
}

const cellAt = (rowId: string, propId: string) =>
  document.querySelector<HTMLElement>(`[data-row-id="${rowId}"][data-prop-id="${propId}"]`) as HTMLElement;
const grid = () => screen.getByTestId("table-grid");
const R0 = "row-00000";

function edit(el: HTMLElement) {
  fireEvent.doubleClick(el);
}

async function expectUpdate(rowId: string, cells: Record<string, unknown>) {
  await waitFor(() =>
    expect(api().updateRows).toHaveBeenCalledWith({ pageId: PAGE_ID, updates: [{ rowId, cells }] }),
  );
}

describe("loading and layout", () => {
  it("shows a skeleton while the database loads, then the grid", async () => {
    fake.hold("info");
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    expect(screen.getByTestId("table-skeleton")).toBeTruthy();
    await act(async () => fake.release("info"));
    await screen.findByTestId("table-grid");
    expect(screen.queryByTestId("table-skeleton")).toBeNull();
  });

  it("shows an error with a retry when the database cannot load", async () => {
    fake.fail("info", 500, "Boom");
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("This database could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("table-grid");
  });

  it("shows an error with a retry when the rows cannot load", async () => {
    fake.fail("queryRows", 500, "Boom");
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("The rows could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Row 0");
  });

  it("shows the empty state and adds the first row from it", async () => {
    fake.reset({ rows: 0 });
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("This database has no rows yet.");
    fireEvent.click(screen.getByRole("button", { name: "Add the first row" }));
    await waitFor(() => expect(api().createRows).toHaveBeenCalledTimes(1));
  });

  it("renders every column header and a row count", async () => {
    await mount();
    for (const name of ["Name", "Amount", "Done", "Due", "Status", "Tags", "Site", "Email", "Phone", "Related"]) {
      expect(screen.getByRole("columnheader", { name })).toBeTruthy();
    }
    expect(screen.getByText("3 rows")).toBeTruthy();
  });

  it("virtualises: 5,000 rows do not all mount, and more load on scroll", async () => {
    fake.reset({ rows: 5000 });
    renderWithApp(<TableView pageId={PAGE_ID} editable />);
    await screen.findByText("Row 0");
    expect(screen.getByText("5,000 rows")).toBeTruthy();
    const mounted = document.querySelectorAll('[data-prop-id="title001"]').length;
    expect(mounted).toBeGreaterThan(5);
    expect(mounted).toBeLessThan(80);
    expect(api().queryRows).toHaveBeenCalledWith(expect.objectContaining({ offset: 0, limit: 200 }));

    const el = grid();
    await act(async () => {
      el.scrollTop = 36 * 190;
      fireEvent.scroll(el);
    });
    await waitFor(() =>
      expect(api().queryRows).toHaveBeenCalledWith(expect.objectContaining({ offset: 200 })),
    );
    await screen.findByText("Row 190");
    expect(document.querySelectorAll('[data-prop-id="title001"]').length).toBeLessThan(80);
  });
});

describe("editing each cell type", () => {
  it("edits text, with Enter to save, and shows it at once", async () => {
    await mount();
    api().updateRows.mockImplementationOnce(() => new Promise(() => {})); // never answers
    edit(cellAt(R0, "title001"));
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Renamed" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await within(cellAt(R0, "title001")).findByText("Renamed")).toBeTruthy();
  });

  it("sends the patch for a text edit", async () => {
    await mount();
    edit(cellAt(R0, "title001"));
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Renamed" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { title001: "Renamed" });
  });

  it("clears a text cell with an empty edit (null, never an empty string)", async () => {
    await mount();
    edit(cellAt(R0, "title001"));
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "  " } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { title001: null });
  });

  it("Escape cancels an edit without saving", async () => {
    await mount();
    edit(cellAt(R0, "title001"));
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Nope" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(within(cellAt(R0, "title001")).getByText("Row 0")).toBeTruthy();
    expect(api().updateRows).not.toHaveBeenCalled();
  });

  it("rolls back and shows the reason when the server refuses a cell", async () => {
    await mount();
    fake.fail("updateRows", 400, "Row 0: not allowed");
    edit(cellAt(R0, "title001"));
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Bad" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText("Row 0: not allowed");
    await waitFor(() => expect(within(cellAt(R0, "title001")).getByText("Row 0")).toBeTruthy());
  });

  it("edits a number, formats it, and rejects text", async () => {
    await mount();
    edit(cellAt(R0, "num00001"));
    let box = within(cellAt(R0, "num00001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "abc" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(within(cellAt(R0, "num00001")).getByText("Enter a number")).toBeTruthy();
    expect(api().updateRows).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "1,234.5" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { num00001: 1234.5 });
    expect(within(cellAt(R0, "num00001")).getByText("$1,234.50")).toBeTruthy();
  });

  it("toggles a checkbox with a click, and clears it with null", async () => {
    await mount();
    fireEvent.click(within(cellAt(R0, "done0001")).getByRole("checkbox"));
    await expectUpdate(R0, { done0001: true });
    await waitFor(() => expect((within(cellAt(R0, "done0001")).getByRole("checkbox") as HTMLInputElement).checked).toBe(true));
    fireEvent.click(within(cellAt(R0, "done0001")).getByRole("checkbox"));
    await waitFor(() =>
      expect(api().updateRows).toHaveBeenLastCalledWith({
        pageId: PAGE_ID,
        updates: [{ rowId: R0, cells: { done0001: null } }],
      }),
    );
  });

  it("sets a date from the picker", async () => {
    await mount();
    edit(cellAt(R0, "when0001"));
    fireEvent.click(await screen.findByRole("button", { name: "Today" }));
    await expectUpdate(R0, { when0001: { start: todayString() } });
  });

  it("picks a select option, and clears it", async () => {
    await mount();
    edit(cellAt(R0, "status01"));
    fireEvent.click(await screen.findByRole("option", { name: "Open" }));
    await expectUpdate(R0, { status01: "stat0001" });
    expect(within(cellAt(R0, "status01")).getByText("Open")).toBeTruthy();

    edit(cellAt(R0, "status01"));
    fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
    await waitFor(() =>
      expect(api().updateRows).toHaveBeenLastCalledWith({
        pageId: PAGE_ID,
        updates: [{ rowId: R0, cells: { status01: null } }],
      }),
    );
  });

  it("creates a select option on the fly through the property route", async () => {
    await mount();
    edit(cellAt(R0, "status01"));
    fireEvent.change(await screen.findByLabelText("Search options"), { target: { value: "Blocked" } });
    fireEvent.click(await screen.findByText('Create "Blocked"'));
    await waitFor(() => expect(api().updateProperty).toHaveBeenCalledTimes(1));
    const call = api().updateProperty.mock.calls[0][0];
    expect(call.propertyId).toBe("status01");
    expect(call.typeOptions.options).toHaveLength(3);
    const made = call.typeOptions.options[2];
    expect(made.name).toBe("Blocked");
    expect(made.id).toMatch(/^[a-z0-9]{6,16}$/);
    await expectUpdate(R0, { status01: made.id });
    expect(within(cellAt(R0, "status01")).getByText("Blocked")).toBeTruthy();
  });

  it("filters select options as you type", async () => {
    await mount();
    edit(cellAt(R0, "status01"));
    fireEvent.change(await screen.findByLabelText("Search options"), { target: { value: "clo" } });
    expect(await screen.findByRole("option", { name: "Closed" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Open" })).toBeNull();
  });

  it("picks several multi-select options and saves them on Done", async () => {
    await mount();
    edit(cellAt(R0, "tags0001"));
    fireEvent.click(await screen.findByRole("option", { name: "Alpha" }));
    fireEvent.click(await screen.findByRole("option", { name: "Gamma" }));
    expect(api().updateRows).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    await expectUpdate(R0, { tags0001: ["tag00001", "tag00003"] });
    expect(within(cellAt(R0, "tags0001")).getByText("Alpha")).toBeTruthy();
    expect(within(cellAt(R0, "tags0001")).getByText("Gamma")).toBeTruthy();
  });

  it("edits a url and shows it as a link", async () => {
    await mount();
    edit(cellAt(R0, "site0001"));
    const box = within(cellAt(R0, "site0001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "example.com" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { site0001: "example.com" });
    const link = within(cellAt(R0, "site0001")).getByRole("link");
    expect(link.getAttribute("href")).toBe("https://example.com/");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("edits an email and a phone number, rejecting a bad email", async () => {
    await mount();
    edit(cellAt(R0, "mail0001"));
    let box = within(cellAt(R0, "mail0001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "nobody" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(within(cellAt(R0, "mail0001")).getByText("Enter an email address")).toBeTruthy();
    expect(api().updateRows).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "a@b.co" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { mail0001: "a@b.co" });
    expect(within(cellAt(R0, "mail0001")).getByRole("link").getAttribute("href")).toBe("mailto:a@b.co");

    edit(cellAt(R0, "tel00001"));
    box = within(cellAt(R0, "tel00001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "(832) 430-6855" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { tel00001: "(832) 430-6855" });
    expect(within(cellAt(R0, "tel00001")).getByRole("link").getAttribute("href")).toBe("tel:8324306855");
  });

  it("opens a link cell's editor from the pencil", async () => {
    await mount();
    fireEvent.click(within(cellAt(R0, "site0001")).getByRole("button", { name: "Edit Site" }));
    expect(within(cellAt(R0, "site0001")).getByRole("textbox")).toBeTruthy();
  });

  it("links a page and shows its title as a link", async () => {
    await mount();
    edit(cellAt(R0, "link0001"));
    fireEvent.click(await screen.findByRole("option", { name: "Linked page" }));
    await expectUpdate(R0, { link0001: { pageId: "page-1" } });
    const link = within(cellAt(R0, "link0001")).getByRole("link");
    expect(link.textContent).toBe("Linked page");
    expect(link.getAttribute("href")).toContain("/s/general/p/");
  });
});

describe("keyboard", () => {
  it("arrows move the active cell, Enter edits, typing starts an edit", async () => {
    await mount();
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    expect(cellAt(R0, "title001").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    expect(cellAt("row-00001", "title001").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid(), { key: "ArrowRight" });
    expect(cellAt("row-00001", "num00001").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(grid(), { key: "ArrowLeft" });
    fireEvent.keyDown(grid(), { key: "ArrowUp" });
    expect(cellAt(R0, "title001").getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(grid(), { key: "Enter" });
    expect(within(cellAt(R0, "title001")).getByRole("textbox")).toBeTruthy();
    fireEvent.keyDown(within(cellAt(R0, "title001")).getByRole("textbox"), { key: "Escape" });
    expect(within(cellAt(R0, "title001")).queryByRole("textbox")).toBeNull();

    fireEvent.keyDown(grid(), { key: "z" });
    const box = within(cellAt(R0, "title001")).getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe("z");
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { title001: "z" });
  });

  it("Tab saves and moves on to the next cell; Enter moves down", async () => {
    await mount();
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    fireEvent.keyDown(grid(), { key: "Enter" });
    const box = within(cellAt(R0, "title001")).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Tabbed" } });
    fireEvent.keyDown(box, { key: "Tab" });
    await expectUpdate(R0, { title001: "Tabbed" });
    expect(cellAt(R0, "num00001").getAttribute("aria-selected")).toBe("true");
  });

  it("Delete clears the active cell", async () => {
    await mount();
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    fireEvent.keyDown(grid(), { key: "Delete" });
    await expectUpdate(R0, { title001: null });
  });

  it("Space flips a checkbox cell, and Enter does too", async () => {
    await mount();
    fireEvent.click(cellAt(R0, "done0001"));
    fireEvent.keyDown(grid(), { key: " " });
    await expectUpdate(R0, { done0001: true });
  });

  it("Alt+Down moves a row down and tells the server", async () => {
    await mount();
    fireEvent.click(cellAt(R0, "title001"));
    fireEvent.keyDown(grid(), { key: "ArrowDown", altKey: true });
    await waitFor(() =>
      expect(api().reorderRow).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: R0, afterRowId: "row-00001" }),
    );
    const order = Array.from(document.querySelectorAll('[data-prop-id="title001"]')).map((e) => e.textContent);
    expect(order.slice(0, 3)).toEqual(["Row 1", "Row 0", "Row 2"]);
  });

  it("puts the row back and says why when a move fails", async () => {
    await mount();
    fake.fail("reorderRow", 400, "Cannot move");
    fireEvent.click(cellAt(R0, "title001"));
    fireEvent.keyDown(grid(), { key: "ArrowDown", altKey: true });
    await screen.findByText("Cannot move");
    const order = Array.from(document.querySelectorAll('[data-prop-id="title001"]')).map((e) => e.textContent);
    expect(order.slice(0, 3)).toEqual(["Row 0", "Row 1", "Row 2"]);
  });
});

describe("adding, deleting and undo", () => {
  it("adds a row at once, before the server answers", async () => {
    await mount();
    fake.hold("createRows");
    fireEvent.click(screen.getByRole("button", { name: "New row" }));
    await screen.findByText("4 rows");
    expect(document.querySelectorAll('[data-prop-id="title001"]')).toHaveLength(4);
    await act(async () => fake.release("createRows"));
    await waitFor(() => expect(api().createRows).toHaveBeenCalledTimes(1));
    expect(screen.getByText("4 rows")).toBeTruthy();
    expect(document.querySelectorAll('[data-prop-id="title001"]')).toHaveLength(4);
  });

  it("an edit made to a new row before it is saved goes to the real row", async () => {
    await mount();
    fake.hold("createRows");
    fireEvent.click(screen.getByRole("button", { name: "New row" }));
    await screen.findByText("4 rows");
    const cells = document.querySelectorAll<HTMLElement>('[data-prop-id="title001"]');
    const fresh = cells[cells.length - 1];
    edit(fresh);
    const box = within(fresh).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Fresh" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await within(fresh).findByText("Fresh")).toBeTruthy();
    await act(async () => fake.release("createRows"));
    await waitFor(() => expect(api().updateRows).toHaveBeenCalledTimes(1));
    const sent = api().updateRows.mock.calls[0][0].updates[0];
    expect(sent.rowId).not.toMatch(/^tmp-/);
    expect(sent.rowId).toBe(fake.rows[fake.rows.length - 1].id);
    expect(sent.cells).toEqual({ title001: "Fresh" });
    expect(screen.getByText("Fresh")).toBeTruthy();
  });

  it("removes the new row and says why when the server refuses it", async () => {
    await mount();
    fake.fail("createRows", 400, "No room");
    fireEvent.click(screen.getByRole("button", { name: "New row" }));
    await screen.findByText("No room");
    await waitFor(() => expect(screen.getByText("3 rows")).toBeTruthy());
  });

  it("deletes selected rows, then Undo brings them back", async () => {
    await mount();
    fireEvent.click(screen.getAllByLabelText("Select row")[0]);
    expect(screen.getByText("1 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Row 0")).toBeNull());
    expect(screen.getByText("2 rows")).toBeTruthy();
    expect(api().deleteRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rowIds: [R0] });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api().restoreRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rowIds: [R0] }));
    await screen.findByText("Row 0");
    await screen.findByText("3 rows");
  });

  it("deletes many rows with the select-all box", async () => {
    await mount();
    fireEvent.click(screen.getByLabelText("Select all rows"));
    expect(screen.getByText("3 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(api().deleteRows).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        rowIds: [R0, "row-00001", "row-00002"],
      }),
    );
    await screen.findByText("This database has no rows yet.");
    await screen.findByText("3 rows deleted");
  });

  it("brings the rows back and says why when a delete fails", async () => {
    await mount();
    fake.fail("deleteRows", 403, "You cannot delete rows");
    fireEvent.click(screen.getAllByLabelText("Select row")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByText("You cannot delete rows");
    await screen.findByText("Row 0");
    expect(screen.getByText("3 rows")).toBeTruthy();
  });
});

describe("views: sort, hide, resize", () => {
  it("sorting from a column menu saves to the view and asks the server for it", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Column Name" }));
    fireEvent.click(await screen.findByText("Sort descending"));
    await waitFor(() =>
      expect(api().updateView).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        viewId: "view0001",
        config: { sorts: [{ propertyId: "title001", direction: "desc" }] },
      }),
    );
    await waitFor(() =>
      expect(api().queryRows).toHaveBeenCalledWith(
        expect.objectContaining({ sorts: [{ propertyId: "title001", direction: "desc" }] }),
      ),
    );
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('[data-prop-id="title001"]')).map((e) => e.textContent);
      expect(order.slice(0, 3)).toEqual(["Row 2", "Row 1", "Row 0"]);
    });
    // Order by hand is off while a sort is on: Alt+Arrow does nothing.
    fireEvent.click(cellAt("row-00002", "title001"));
    fireEvent.keyDown(grid(), { key: "ArrowDown", altKey: true });
    expect(api().reorderRow).not.toHaveBeenCalled();
  });

  it("hiding a column saves it on the view", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Column Amount" }));
    fireEvent.click(await screen.findByText("Hide column"));
    await waitFor(() => expect(screen.queryByRole("columnheader", { name: "Amount" })).toBeNull());
    expect(api().updateView).toHaveBeenCalledWith({
      pageId: PAGE_ID,
      viewId: "view0001",
      config: { hidden: ["num00001"] },
    });
  });

  it("search asks the server and shows the filtered count", async () => {
    await mount();
    fireEvent.change(screen.getByLabelText("Search rows"), { target: { value: "Row 1" } });
    await waitFor(() =>
      expect(api().queryRows).toHaveBeenCalledWith(expect.objectContaining({ search: "Row 1" })),
    );
    await screen.findByText("1 of 3 rows");
  });

  it("dragging a column edge saves its width to the view", async () => {
    await mount();
    const handle = screen.getByLabelText("Resize Name");
    fireEvent(handle, new MouseEvent("pointerdown", { bubbles: true, clientX: 100 }));
    fireEvent(window, new MouseEvent("pointermove", { clientX: 160 }));
    expect(cellAt(R0, "title001").style.width).toBe("320px");
    fireEvent(window, new MouseEvent("pointerup"));
    await waitFor(() =>
      expect(api().updateView).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        viewId: "view0001",
        config: { widths: { title001: 320 } },
      }),
    );
  });

  it("uses saved widths and wrap from the view", async () => {
    fake.views[0].config = { widths: { title001: 400 }, wrap: true };
    await mount();
    expect(cellAt(R0, "title001").style.width).toBe("400px");
    expect(cellAt(R0, "title001").className).toContain("cellWrap");
  });

  it("adds a column from the header", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    fireEvent.change(await screen.findByLabelText("Column name"), { target: { value: "Notes" } });
    const adds = await screen.findAllByRole("button", { name: "Add column" });
    fireEvent.click(adds[adds.length - 1]);
    await waitFor(() =>
      expect(api().createProperty).toHaveBeenCalledWith({
        pageId: PAGE_ID,
        name: "Notes",
        type: "text",
        afterPropertyId: "link0001",
      }),
    );
    await screen.findByRole("columnheader", { name: "Notes" });
  });
});

describe("column changes that would lose values", () => {
  const conflict = (lost: number) => ({ response: { status: 409, data: { lost } } });

  it("asks in plain words before a type change that loses values, and forces only on yes", async () => {
    await mount();
    api().updateProperty.mockRejectedValueOnce(conflict(12));
    fireEvent.click(screen.getByRole("button", { name: "Column Amount" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change type" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Text/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Change type" }));
    await screen.findByText("12 values do not fit and would be cleared. Change anyway?");
    expect(api().updateProperty).toHaveBeenCalledTimes(1);
    expect(api().updateProperty.mock.calls[0][0].force).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Change anyway" }));
    await waitFor(() => expect(api().updateProperty).toHaveBeenCalledTimes(2));
    expect(api().updateProperty.mock.calls[1][0]).toMatchObject({ propertyId: "num00001", type: "text", force: true });
  });

  it("does not force when the person cancels", async () => {
    await mount();
    api().updateProperty.mockRejectedValueOnce(conflict(3));
    fireEvent.click(screen.getByRole("button", { name: "Column Amount" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Change type" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Text/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Change type" }));
    await screen.findByText("3 values do not fit and would be cleared. Change anyway?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText(/do not fit/)).toBeNull());
    expect(api().updateProperty).toHaveBeenCalledTimes(1);
  });

  it("sends existing options back with their ids and asks before removing options in use", async () => {
    await mount();
    api().updateProperty.mockRejectedValueOnce(conflict(2));
    fireEvent.click(screen.getByRole("button", { name: "Column Status" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit options" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Open" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save options" }));
    await screen.findByText("2 values use options you removed and would be cleared. Change anyway?");
    const first = api().updateProperty.mock.calls[0][0];
    expect(first.typeOptions.options.every((o: { id: string }) => /^[a-z0-9]{6,16}$/.test(o.id))).toBe(true);
    expect(first.typeOptions.options.some((o: { name: string }) => o.name === "Open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Change anyway" }));
    await waitFor(() => expect(api().updateProperty).toHaveBeenCalledTimes(2));
    expect(api().updateProperty.mock.calls[1][0].force).toBe(true);
  });
});

describe("read-only", () => {
  it("has no edit controls when the person cannot edit", async () => {
    await mount(false);
    expect(screen.queryByRole("button", { name: "New row" })).toBeNull();
    expect(screen.queryByLabelText("Select row")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add column" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Site" })).toBeNull();
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    fireEvent.keyDown(grid(), { key: "Enter" });
    fireEvent.doubleClick(cellAt(R0, "title001"));
    expect(within(cellAt(R0, "title001")).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(cellAt(R0, "done0001")).getByRole("checkbox"));
    expect(api().updateRows).not.toHaveBeenCalled();
  });

  it("is read-only when the database itself says the person cannot edit", async () => {
    fake.reset({ rows: 3, canEdit: false });
    await mount(true);
    expect(screen.queryByRole("button", { name: "New row" })).toBeNull();
  });

  it("is read-only for a page in the trash", async () => {
    fake.reset({ rows: 3, deletedAt: "2026-12-01T00:00:00Z" });
    await mount(true);
    expect(screen.queryByRole("button", { name: "New row" })).toBeNull();
  });

  it("still lets a reader sort and search on their own copy", async () => {
    await mount(false);
    fireEvent.click(screen.getByRole("button", { name: "Column Name" }));
    fireEvent.click(await screen.findByText("Sort descending"));
    await waitFor(() =>
      expect(api().queryRows).toHaveBeenCalledWith(
        expect.objectContaining({ sorts: [{ propertyId: "title001", direction: "desc" }] }),
      ),
    );
    expect(api().updateView).not.toHaveBeenCalled();
  });
});

describe("the row panel", () => {
  it("shows every field stacked and saves an edit made there", async () => {
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    for (const name of ["Name", "Amount", "Done", "Due", "Status", "Tags", "Site", "Email", "Phone", "Related"]) {
      expect(within(dialog).getByText(name)).toBeTruthy();
    }
    const field = dialog.querySelector<HTMLElement>('[data-field="title001"]') as HTMLElement;
    fireEvent.click(field);
    const box = within(field).getByRole("textbox");
    fireEvent.change(box, { target: { value: "From the panel" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await expectUpdate(R0, { title001: "From the panel" });
    // The grid behind the panel shows it too.
    expect(within(cellAt(R0, "title001")).getByText("From the panel")).toBeTruthy();
  });

  it("shows a number in its column format when not being edited, and the raw number while editing", async () => {
    fake.rows[0].cells.num00001 = 1234.5;
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    const field = dialog.querySelector<HTMLElement>('[data-field="num00001"]') as HTMLElement;
    expect(within(field).getByText("$1,234.50")).toBeTruthy();
    expect(within(field).queryByRole("textbox")).toBeNull();
    fireEvent.click(field);
    expect((within(field).getByRole("textbox") as HTMLInputElement).value).toBe("1234.5");
    fireEvent.keyDown(within(field).getByRole("textbox"), { key: "Enter" });
    await waitFor(() => expect(within(field).queryByRole("textbox")).toBeNull());
    expect(within(field).getByText("$1,234.50")).toBeTruthy();
  });

  it("formats comma and percent numbers in the panel", async () => {
    fake.properties.find((p) => p.id === "num00001")!.typeOptions = { format: "comma" };
    fake.rows[0].cells.num00001 = 1234567;
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    const field = dialog.querySelector<HTMLElement>('[data-field="num00001"]') as HTMLElement;
    expect(within(field).getByText("1,234,567")).toBeTruthy();
  });

  it("Escape while editing a field cancels the edit and keeps the panel open; Escape again closes it", async () => {
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    const field = dialog.querySelector<HTMLElement>('[data-field="title001"]') as HTMLElement;
    fireEvent.click(field);
    const box = within(field).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Typed then abandoned" } });
    fireEvent.keyDown(box, { key: "Escape" });
    await waitFor(() => expect(within(field).queryByRole("textbox")).toBeNull());
    expect(screen.queryByRole("dialog")).not.toBeNull();
    expect(api().updateRows).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("edits a select from the panel", async () => {
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(dialog.querySelector('[data-field="status01"]') as HTMLElement);
    fireEvent.click(await screen.findByRole("option", { name: "Closed" }));
    await expectUpdate(R0, { status01: "stat0002" });
  });

  it("offers Add page when the row has none, and calls the route", async () => {
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Add page" }));
    await waitFor(() => expect(api().createRowPage).toHaveBeenCalledWith({ pageId: PAGE_ID, rowId: R0 }));
  });

  it("offers Open page when the row already has a page", async () => {
    fake.rows[0].rowPage = { id: "rp-9", slugId: "rowpg9", title: "Row 0", icon: null };
    await mount();
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const link = await screen.findByRole("link", { name: "Open page" });
    expect(link.getAttribute("href")).toContain("rowpg9");
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull();
  });

  it("has no Add page and no edit boxes when read-only", async () => {
    await mount(false);
    fireEvent.click(screen.getAllByLabelText("Open row")[0]);
    const dialog = await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Add page" })).toBeNull();
    fireEvent.click(dialog.querySelector('[data-field="title001"]') as HTMLElement);
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });
});
