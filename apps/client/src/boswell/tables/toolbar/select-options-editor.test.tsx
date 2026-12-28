// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { SelectOptionsEditor } from "./select-options-editor";
import { OPTION_COLORS } from "../types";
import { MANTINE_COLOR } from "./option-colors";

beforeEach(() => installDomShims());
afterEach(cleanup);

describe("SelectOptionsEditor", () => {
  it("adds an option with a valid id and the next color", () => {
    const onChange = vi.fn();
    renderUi(<SelectOptionsEditor options={OPTIONS} onChange={onChange} />);
    const add = screen.getByRole("button", { name: "Add option" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("New option name"), { target: { value: " Waiting " } });
    fireEvent.click(add);
    const next = onChange.mock.calls[0][0];
    expect(next).toHaveLength(4);
    expect(next[3].name).toBe("Waiting");
    expect(next[3].id).toMatch(/^[a-z0-9]{8}$/);
    expect(OPTION_COLORS).toContain(next[3].color);
    expect(next.slice(0, 3)).toEqual(OPTIONS);
  });

  it("renames on blur and ignores an empty name", () => {
    const onChange = vi.fn();
    renderUi(<SelectOptionsEditor options={OPTIONS} onChange={onChange} />);
    const input = screen.getAllByLabelText("Option name")[0];
    fireEvent.change(input, { target: { value: "Reopened" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith([{ ...OPTIONS[0], name: "Reopened" }, OPTIONS[1], OPTIONS[2]]);
    onChange.mockClear();
    const second = screen.getAllByLabelText("Option name")[1];
    fireEvent.change(second, { target: { value: "   " } });
    fireEvent.blur(second);
    expect(onChange).not.toHaveBeenCalled();
    expect((second as HTMLInputElement).value).toBe("Closed");
  });

  it("recolors from the ten colors", () => {
    const onChange = vi.fn();
    renderUi(<SelectOptionsEditor options={OPTIONS} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Color for Open: Green" }));
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(10);
    fireEvent.click(screen.getByRole("menuitem", { name: "Purple" }));
    expect(onChange).toHaveBeenLastCalledWith([{ ...OPTIONS[0], color: "purple" }, OPTIONS[1], OPTIONS[2]]);
    expect(Object.keys(MANTINE_COLOR)).toEqual([...OPTION_COLORS]);
  });

  it("reorders and removes", () => {
    const onChange = vi.fn();
    renderUi(<SelectOptionsEditor options={OPTIONS} onChange={onChange} />);
    expect((screen.getByRole("button", { name: "Move Open up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move Open down" }));
    expect(onChange).toHaveBeenLastCalledWith([OPTIONS[1], OPTIONS[0], OPTIONS[2]]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Stuck" }));
    expect(onChange).toHaveBeenLastCalledWith([OPTIONS[0], OPTIONS[1]]);
  });
});
