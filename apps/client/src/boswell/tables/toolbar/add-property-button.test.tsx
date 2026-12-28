// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { AddPropertyButton } from "./add-property-button";

beforeEach(() => installDomShims());
afterEach(cleanup);

const open = () => fireEvent.click(screen.getByRole("button", { name: "Add column" }));
const submit = () => screen.getAllByRole("button", { name: "Add column" }).find((b) => (b as HTMLButtonElement).type === "submit") as HTMLButtonElement;

describe("AddPropertyButton", () => {
  it("adds a text column by default", () => {
    const onAdd = vi.fn();
    renderUi(<AddPropertyButton existingNames={["Name"]} onAdd={onAdd} />);
    open();
    expect(submit().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: " Notes " } });
    fireEvent.click(submit());
    expect(onAdd).toHaveBeenCalledWith({ name: "Notes", type: "text" });
  });

  it("refuses a name that is taken, ignoring case and spaces", () => {
    const onAdd = vi.fn();
    renderUi(<AddPropertyButton existingNames={["Due Date", "Name"]} onAdd={onAdd} />);
    open();
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "  due   DATE " } });
    expect(screen.getByText("A column with that name already exists.")).toBeTruthy();
    expect(submit().disabled).toBe(true);
    fireEvent.submit(submit().closest("form")!);
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "Due day" } });
    expect(submit().disabled).toBe(false);
  });

  it("shows an icon and one line description for every type", () => {
    renderUi(<AddPropertyButton existingNames={[]} onAdd={() => {}} />);
    open();
    expect(screen.getAllByRole("radio")).toHaveLength(10);
    expect(screen.getByText("Pick one option from a list.")).toBeTruthy();
    expect(screen.getByText("A day, with an optional time or end date.")).toBeTruthy();
  });

  it("collects options for a select type", () => {
    const onAdd = vi.fn();
    renderUi(<AddPropertyButton existingNames={[]} onAdd={onAdd} />);
    open();
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "Stage" } });
    fireEvent.click(screen.getByRole("radio", { name: /^Select/ }));
    fireEvent.change(screen.getByLabelText("New option name"), { target: { value: "Lead" } });
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.change(screen.getByLabelText("New option name"), { target: { value: "Won" } });
    fireEvent.keyDown(screen.getByLabelText("New option name"), { key: "Enter" });
    fireEvent.click(submit());
    const arg = onAdd.mock.calls[0][0];
    expect(arg.name).toBe("Stage");
    expect(arg.type).toBe("select");
    expect(arg.typeOptions.options.map((o: { name: string }) => o.name)).toEqual(["Lead", "Won"]);
    expect(arg.typeOptions.options[0].id).toMatch(/^[a-z0-9]{8}$/);
  });

  it("does not offer options for other types", () => {
    renderUi(<AddPropertyButton existingNames={[]} onAdd={() => {}} />);
    open();
    expect(screen.queryByLabelText("New option name")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /^Number/ }));
    expect(screen.queryByLabelText("New option name")).toBeNull();
  });
});
