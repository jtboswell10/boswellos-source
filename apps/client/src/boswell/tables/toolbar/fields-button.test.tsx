// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { FieldsButton, orderedProperties } from "./fields-button";

beforeEach(() => installDomShims());
afterEach(cleanup);
const open = () => fireEvent.click(screen.getByRole("button", { name: /^Columns/ }));
const few = PROPS.slice(0, 4); // Name (primary), Amount, Done, Due

describe("orderedProperties", () => {
  it("puts the primary first, then the saved order, then anything new", () => {
    expect(orderedProperties(few, ["due00000", "name0000", "amount00", "ghost000"]).map((p) => p.id)).toEqual([
      "name0000",
      "due00000",
      "amount00",
      "done0000",
    ]);
  });
});

describe("FieldsButton", () => {
  it("hides a column with its switch", () => {
    const onChange = vi.fn();
    renderUi(<FieldsButton properties={few} hidden={[]} order={[]} onChange={onChange} />);
    open();
    fireEvent.click(screen.getByRole("switch", { name: "Show Amount" }));
    expect(onChange).toHaveBeenCalledWith({ hidden: ["amount00"], order: ["name0000", "amount00", "done0000", "due00000"] });
  });

  it("shows a hidden column again and reports the hidden count", () => {
    const onChange = vi.fn();
    renderUi(<FieldsButton properties={few} hidden={["amount00", "done0000"]} order={[]} onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Columns, 2 hidden" })).toBeTruthy();
    open();
    fireEvent.click(screen.getByRole("switch", { name: "Show Done" }));
    expect(onChange.mock.calls[0][0].hidden).toEqual(["amount00"]);
  });

  it("reorders with the up and down buttons and never moves above the primary column", () => {
    const onChange = vi.fn();
    renderUi(<FieldsButton properties={few} hidden={[]} order={[]} onChange={onChange} />);
    open();
    expect((screen.getByRole("button", { name: "Move Amount up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move Done up" }));
    expect(onChange).toHaveBeenLastCalledWith({ hidden: [], order: ["name0000", "done0000", "amount00", "due00000"] });
    fireEvent.click(screen.getByRole("button", { name: "Move Amount down" }));
    expect(onChange).toHaveBeenLastCalledWith({ hidden: [], order: ["name0000", "done0000", "amount00", "due00000"] });
    expect((screen.getByRole("button", { name: "Move Due down" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the primary column shown, first and without move buttons", () => {
    renderUi(<FieldsButton properties={few} hidden={["name0000"]} order={["due00000"]} onChange={() => {}} />);
    open();
    const sw = screen.getByRole("switch", { name: "Show Name" }) as HTMLInputElement;
    expect(sw.disabled).toBe(true);
    expect(sw.checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Move Name up" })).toBeNull();
    expect(screen.getAllByTestId("field-row")[0].textContent).toContain("Name");
    expect(screen.getByRole("button", { name: "Columns" })).toBeTruthy(); // hidden primary is not counted
  });
});
