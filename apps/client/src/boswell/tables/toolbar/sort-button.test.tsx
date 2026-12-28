// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { SortButton } from "./sort-button";
import type { SortRule } from "../types";

beforeEach(() => installDomShims());
afterEach(cleanup);

const open = () => fireEvent.click(screen.getByRole("button", { name: /^Sort/ }));

describe("SortButton", () => {
  it("shows the number of rules", () => {
    renderUi(<SortButton properties={PROPS} value={[{ propertyId: "amount00", direction: "desc" }]} onChange={() => {}} />);
    expect(screen.getByRole("button", { name: "Sort, 1 active" })).toBeTruthy();
  });

  it("adds a rule using the first unused column", () => {
    const onChange = vi.fn();
    renderUi(<SortButton properties={PROPS} value={[{ propertyId: "name0000", direction: "asc" }]} onChange={onChange} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Add sort" }));
    expect(onChange).toHaveBeenCalledWith([
      { propertyId: "name0000", direction: "asc" },
      { propertyId: "amount00", direction: "asc" },
    ]);
  });

  it("changes direction and column", () => {
    const onChange = vi.fn();
    renderUi(<SortButton properties={PROPS} value={[{ propertyId: "name0000", direction: "asc" }]} onChange={onChange} />);
    open();
    fireEvent.change(screen.getByLabelText("Direction for Name"), { target: { value: "desc" } });
    expect(onChange).toHaveBeenLastCalledWith([{ propertyId: "name0000", direction: "desc" }]);
    fireEvent.change(screen.getByLabelText("Sort by, rule 1"), { target: { value: "createdAt" } });
    expect(onChange).toHaveBeenLastCalledWith([{ propertyId: "createdAt", direction: "asc" }]);
  });

  it("reorders and removes", () => {
    const onChange = vi.fn();
    const value: SortRule[] = [
      { propertyId: "name0000", direction: "asc" },
      { propertyId: "amount00", direction: "desc" },
    ];
    renderUi(<SortButton properties={PROPS} value={value} onChange={onChange} />);
    open();
    expect((screen.getByRole("button", { name: "Move sort Name up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move sort Amount up" }));
    expect(onChange).toHaveBeenLastCalledWith([value[1], value[0]]);
    fireEvent.click(screen.getByRole("button", { name: "Move sort Name down" }));
    expect(onChange).toHaveBeenLastCalledWith([value[1], value[0]]);
    fireEvent.click(screen.getByRole("button", { name: "Remove sort Name" }));
    expect(onChange).toHaveBeenLastCalledWith([value[1]]);
  });

  it("stops at three rules", () => {
    const value: SortRule[] = [
      { propertyId: "name0000", direction: "asc" },
      { propertyId: "amount00", direction: "asc" },
      { propertyId: "createdAt", direction: "desc" },
    ];
    renderUi(<SortButton properties={PROPS} value={value} onChange={() => {}} />);
    open();
    expect((screen.getByRole("button", { name: "Add sort" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("You can sort by up to three columns.")).toBeTruthy();
  });

  it("clears all", () => {
    const onChange = vi.fn();
    renderUi(<SortButton properties={PROPS} value={[{ propertyId: "name0000", direction: "asc" }]} onChange={onChange} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
