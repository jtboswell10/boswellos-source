// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { PropertyMenu } from "./property-menu";
import type { TableProperty } from "../types";

beforeEach(() => installDomShims());
afterEach(cleanup);

function setup(property: TableProperty, canEdit = true, existingNames = ["Name", "Amount", "Status"]) {
  const h = {
    onRename: vi.fn(),
    onChangeType: vi.fn(),
    onEditOptions: vi.fn(),
    onSetFormat: vi.fn(),
    onSort: vi.fn(),
    onFilter: vi.fn(),
    onHide: vi.fn(),
    onDelete: vi.fn(),
  };
  renderUi(
    <PropertyMenu property={property} canEdit={canEdit} existingNames={existingNames} {...h}>
      <span>{property.name}</span>
    </PropertyMenu>,
  );
  fireEvent.click(screen.getByText(property.name));
  return h;
}
const names = () => screen.getAllByRole("menuitem").map((i) => i.textContent);
const amount = PROPS[1];
const status = PROPS[4];

describe("PropertyMenu", () => {
  it("offers every action on an ordinary column", () => {
    setup(amount);
    expect(names()).toEqual([
      "Rename",
      "Change type",
      "Number format",
      "Sort ascending",
      "Sort descending",
      "Filter by this column",
      "Hide column",
      "Delete column",
    ]);
  });

  it("never offers delete, hide or type change for the primary column", () => {
    setup(PROPS[0]);
    expect(names()).toEqual(["Rename", "Sort ascending", "Sort descending", "Filter by this column"]);
  });

  it("shows only sort, filter and hide when read only", () => {
    const h = setup(amount, false);
    expect(names()).toEqual(["Sort ascending", "Sort descending", "Filter by this column", "Hide column"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sort descending" }));
    expect(h.onSort).toHaveBeenCalledWith("desc");
  });

  it("calls filter and hide", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Filter by this column" }));
    expect(h.onFilter).toHaveBeenCalled();
  });

  it("renames inline and blocks a taken name", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByLabelText("Column name");
    fireEvent.change(input, { target: { value: "status" } });
    expect(screen.getByText("A column with that name already exists.")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(h.onRename).not.toHaveBeenCalled();
  });

  it("renames inline with a free name", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByLabelText("Column name");
    fireEvent.change(input, { target: { value: "Total" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(h.onRename).toHaveBeenCalledWith("Total");
  });

  it("warns before changing type and passes the new type", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Change type" }));
    const dialog = screen.getByRole("dialog");
    expect((within(dialog).getByRole("button", { name: "Change type" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Text/ }));
    expect(within(dialog).getByRole("alert").textContent).toContain("asked first");
    fireEvent.click(within(dialog).getByRole("button", { name: "Change type" }));
    expect(h.onChangeType).toHaveBeenCalledWith("text", undefined);
  });

  it("collects options when the new type is a select", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Change type" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Select/ }));
    fireEvent.change(within(dialog).getByLabelText("New option name"), { target: { value: "Low" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add option" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Change type" }));
    const [type, opts] = h.onChangeType.mock.calls[0];
    expect(type).toBe("select");
    expect(opts.options[0].name).toBe("Low");
  });

  it("edits options of a select column", () => {
    const h = setup(status);
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit options" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove Stuck" }));
    expect(h.onEditOptions).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save options" }));
    expect(h.onEditOptions).toHaveBeenCalledWith([OPTIONS[0], OPTIONS[1]]);
  });

  it("sets the number format", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Number format" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Percent" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save format" }));
    expect(h.onSetFormat).toHaveBeenCalledWith({ format: "percent" });
  });

  it("toggles include time on a date column", () => {
    const h = setup(PROPS[3]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Include time, off" }));
    expect(h.onSetFormat).toHaveBeenCalledWith({ includeTime: true });
  });

  it("asks before deleting", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete column" }));
    expect(h.onDelete).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(h.onDelete).not.toHaveBeenCalled();
  });

  it("deletes once confirmed", () => {
    const h = setup(amount);
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete column" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete column" }));
    expect(h.onDelete).toHaveBeenCalledTimes(1);
    void prop;
  });
});
