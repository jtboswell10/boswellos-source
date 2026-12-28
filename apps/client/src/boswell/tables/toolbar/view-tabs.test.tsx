// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { ViewTabs } from "./view-tabs";
import type { TableView } from "../types";

beforeEach(() => installDomShims());
afterEach(cleanup);

const view = (id: string, name: string): TableView => ({ id, pageId: "p", name, type: "table", position: id, config: {} });
const two = [view("v1", "Table"), view("v2", "Overdue")];

function setup(views: TableView[], active = "v1", canEdit = true) {
  const h = { onSelect: vi.fn(), onCreate: vi.fn(), onRename: vi.fn(), onDelete: vi.fn() };
  renderUi(<ViewTabs views={views} activeViewId={active} canEdit={canEdit} {...h} />);
  return h;
}

describe("ViewTabs", () => {
  it("renders a tab per view and marks the active one", () => {
    setup(two);
    expect(screen.getByRole("tab", { name: "Table" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Overdue" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("tablist").className).toContain("tabScroller");
  });

  it("selects a view on click and with arrow keys", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("tab", { name: "Overdue" }));
    expect(h.onSelect).toHaveBeenCalledWith("v2");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Table" }), { key: "ArrowRight" });
    expect(h.onSelect).toHaveBeenLastCalledWith("v2");
  });

  it("asks for a name before adding a view", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("button", { name: "Add view" }));
    const input = screen.getByLabelText("View name");
    const add = screen.getAllByRole("button", { name: "Add view" }).find((b) => (b as HTMLButtonElement).type === "submit") as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "  Done  " } });
    fireEvent.click(add);
    expect(h.onCreate).toHaveBeenCalledWith("Done", "table");
  });

  it("offers Table first and Board, and creates a board view", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("button", { name: "Add view" }));
    const choice = screen.getByRole("radiogroup", { name: "View type" });
    expect(within(choice).getAllByRole("radio").map((r) => (r as HTMLInputElement).value)).toEqual(["table", "board"]);
    expect((within(choice).getByLabelText("Table") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(choice).getByLabelText("Board"));
    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "Pipeline" } });
    const add = screen.getAllByRole("button", { name: "Add view" }).find((b) => (b as HTMLButtonElement).type === "submit") as HTMLButtonElement;
    fireEvent.click(add);
    expect(h.onCreate).toHaveBeenCalledWith("Pipeline", "board");
  });

  it("shows a small icon for each kind of view, hidden from screen readers", () => {
    setup([view("v1", "Table"), { ...view("v2", "Pipeline"), type: "board" }]);
    const icons = (name: string) => screen.getByRole("tab", { name }).querySelector("svg");
    expect(icons("Table")?.getAttribute("aria-hidden")).toBe("true");
    expect(icons("Pipeline")?.getAttribute("aria-hidden")).toBe("true");
    expect(icons("Table")?.getAttribute("class")).toContain("tabler-icon-table");
    expect(icons("Pipeline")?.getAttribute("class")).toContain("tabler-icon-layout-kanban");
  });

  it("renames from the menu on the active tab", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("button", { name: "View options for Table" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename view" }));
    const input = screen.getByLabelText("View name");
    fireEvent.change(input, { target: { value: "All rows" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(h.onRename).toHaveBeenCalledWith("v1", "All rows");
  });

  it("does not rename on Escape or an empty name", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("button", { name: "View options for Table" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename view" }));
    const input = screen.getByLabelText("View name");
    fireEvent.change(input, { target: { value: "x" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(h.onRename).not.toHaveBeenCalled();
  });

  it("deletes after confirming", () => {
    const h = setup(two);
    fireEvent.click(screen.getByRole("button", { name: "View options for Table" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete view" }));
    expect(h.onDelete).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete view" }));
    expect(h.onDelete).toHaveBeenCalledWith("v1");
  });

  it("hides delete when only one view is left", () => {
    setup([view("v1", "Table")]);
    fireEvent.click(screen.getByRole("button", { name: "View options for Table" }));
    expect(screen.getByRole("menuitem", { name: "Rename view" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Delete view" })).toBeNull();
  });

  it("is read only without edit rights", () => {
    setup(two, "v1", false);
    expect(screen.queryByRole("button", { name: "Add view" })).toBeNull();
    expect(screen.queryByRole("button", { name: /View options/ })).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });
});
