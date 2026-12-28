// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { useState } from "react";
import { FilterButton } from "./filter-button";
import type { FilterGroup } from "../types";

beforeEach(() => installDomShims());
afterEach(cleanup);

function Harness({ initial = null, spy }: { initial?: FilterGroup | null; spy: (v: FilterGroup | null) => void }) {
  const [v, setV] = useState<FilterGroup | null>(initial);
  return (
    <FilterButton
      properties={PROPS}
      value={v}
      onChange={(n) => {
        spy(n);
        setV(n);
      }}
    />
  );
}

const open = () => fireEvent.click(screen.getByRole("button", { name: /^Filter/ }));
const rows = () => screen.getAllByTestId("filter-row");
const pick = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe("FilterButton", () => {
  it("shows the number of active conditions", () => {
    const f: FilterGroup = {
      op: "and",
      conditions: [
        { propertyId: "name0000", operator: "contains", value: "a" },
        { propertyId: "done0000", operator: "isChecked" },
      ],
    };
    renderUi(<FilterButton properties={PROPS} value={f} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeTruthy();
  });

  it("ignores conditions whose column was deleted", () => {
    const f: FilterGroup = { op: "and", conditions: [{ propertyId: "gone0000", operator: "isEmpty" }] };
    renderUi(<FilterButton properties={PROPS} value={f} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Filter" })).toBeTruthy();
  });

  it("builds a three condition filter and emits a clean object", () => {
    const spy = vi.fn();
    renderUi(<Harness spy={spy} />);
    open();

    // 1: Name contains "tax"
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    expect(spy).not.toHaveBeenCalled(); // incomplete row is not emitted
    fireEvent.change(screen.getByLabelText("Value, condition 1"), { target: { value: "tax" } });
    pick(screen.getByLabelText("Operator, condition 1"), "contains");
    expect(spy).toHaveBeenLastCalledWith({ op: "and", conditions: [{ propertyId: "name0000", operator: "contains", value: "tax" }] });

    // 2: Amount greater than 100
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    pick(screen.getByLabelText("Column, condition 2"), "amount00");
    pick(screen.getByLabelText("Operator, condition 2"), "gt");
    fireEvent.change(screen.getByLabelText("Value, condition 2"), { target: { value: "100" } });

    // 3: Status is Open
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    pick(screen.getByLabelText("Column, condition 3"), "status00");
    pick(screen.getByLabelText("Value, condition 3"), "aaaaaaa1");

    // group: or
    fireEvent.click(screen.getByRole("radio", { name: "Or" }));

    expect(spy).toHaveBeenLastCalledWith({
      op: "or",
      conditions: [
        { propertyId: "name0000", operator: "contains", value: "tax" },
        { propertyId: "amount00", operator: "gt", value: 100 },
        { propertyId: "status00", operator: "is", value: "aaaaaaa1" },
      ],
    });
    expect(screen.getByRole("button", { name: "Filter, 3 active" })).toBeTruthy();
  });

  it("keeps incomplete rows in the draft but leaves them out of the emitted filter", () => {
    const spy = vi.fn();
    renderUi(<Harness spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    fireEvent.change(screen.getByLabelText("Value, condition 1"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    expect(rows()).toHaveLength(2);
    expect(spy).toHaveBeenLastCalledWith({ op: "and", conditions: [{ propertyId: "name0000", operator: "is", value: "x" }] });
  });

  it("offers only the operators of the column type and no value input for isEmpty or checkbox operators", () => {
    renderUi(<Harness spy={vi.fn()} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    pick(screen.getByLabelText("Column, condition 1"), "done0000");
    const ops = within(screen.getByLabelText("Operator, condition 1")).getAllByRole("option").map((o) => o.textContent);
    expect(ops).toEqual(["is checked", "is not checked"]);
    expect(screen.queryByLabelText("Value, condition 1")).toBeNull();
    pick(screen.getByLabelText("Column, condition 1"), "amount00");
    pick(screen.getByLabelText("Operator, condition 1"), "isEmpty");
    expect(screen.queryByLabelText("Value, condition 1")).toBeNull();
  });

  it("emits a multi option filter and a nested group", () => {
    const spy = vi.fn();
    renderUi(<Harness spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    pick(screen.getByLabelText("Column, condition 1"), "status00");
    pick(screen.getByLabelText("Operator, condition 1"), "anyOf");
    const group = screen.getByRole("group", { name: "Options, condition 1" });
    fireEvent.click(within(group).getByLabelText("Open"));
    fireEvent.click(within(group).getByLabelText("Stuck"));
    expect(spy).toHaveBeenLastCalledWith({
      op: "and",
      conditions: [{ propertyId: "status00", operator: "anyOf", value: ["aaaaaaa1", "aaaaaaa3"] }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Add group" }));
    pick(screen.getByLabelText("Column, group condition 1"), "done0000");
    expect(spy).toHaveBeenLastCalledWith({
      op: "and",
      conditions: [
        { propertyId: "status00", operator: "anyOf", value: ["aaaaaaa1", "aaaaaaa3"] },
        { op: "or", conditions: [{ propertyId: "done0000", operator: "isChecked" }] },
      ],
    });
    expect(screen.queryByRole("button", { name: "Add group" })).toBeTruthy(); // disabled once a group exists
    expect((screen.getByRole("button", { name: "Add group" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("removes a condition and clears everything with null", () => {
    const spy = vi.fn();
    const f: FilterGroup = {
      op: "and",
      conditions: [
        { propertyId: "name0000", operator: "contains", value: "a" },
        { propertyId: "done0000", operator: "isChecked" },
      ],
    };
    renderUi(<Harness initial={f} spy={spy} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Remove condition, condition 1" }));
    expect(spy).toHaveBeenLastCalledWith({ op: "and", conditions: [{ propertyId: "done0000", operator: "isChecked" }] });
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(spy).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("button", { name: "Filter" })).toBeTruthy();
  });

  it("resets the operator and value when the column changes", () => {
    const spy = vi.fn();
    const f: FilterGroup = { op: "and", conditions: [{ propertyId: "amount00", operator: "gt", value: 5 }] };
    renderUi(<Harness initial={f} spy={spy} />);
    open();
    pick(screen.getByLabelText("Column, condition 1"), "name0000");
    expect(spy).toHaveBeenLastCalledWith(null); // row is now incomplete, so nothing valid is left
    expect((screen.getByLabelText("Operator, condition 1") as HTMLSelectElement).value).toBe("is");
  });
});
