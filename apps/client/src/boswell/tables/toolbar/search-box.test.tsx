// BoswellOS databases (AGPL-3.0).
import { cleanup, fireEvent, screen, within, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react-i18next", async () => await import("./test-i18n"));
import { installDomShims, renderUi, PROPS, OPTIONS, prop } from "./test-utils";

import { SearchBox } from "./search-box";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SearchBox", () => {
  beforeEach(() => installDomShims(false));

  it("waits 250 ms after the last keystroke", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    renderUi(<SearchBox value="" onChange={onChange} />);
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "r" } });
    act(() => void vi.advanceTimersByTime(200));
    fireEvent.change(input, { target: { value: "rent" } });
    act(() => void vi.advanceTimersByTime(200));
    expect(onChange).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(60));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("rent");
  });

  it("clears at once with the clear button", () => {
    const onChange = vi.fn();
    renderUi(<SearchBox value="rent" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onChange).toHaveBeenCalledWith("");
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
  });

  it("follows the value prop", () => {
    const { rerender } = renderUi(<SearchBox value="a" onChange={() => {}} />);
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("a");
    rerender(<SearchBox value="b" onChange={() => {}} />);
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("b");
  });
});

describe("SearchBox on a phone", () => {
  beforeEach(() => installDomShims(true));

  it("collapses to an icon and opens on tap", () => {
    renderUi(<SearchBox value="" onChange={() => {}} />);
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByRole("searchbox")).toBeTruthy();
  });

  it("stays open while it holds text", () => {
    renderUi(<SearchBox value="rent" onChange={() => {}} />);
    expect(screen.getByRole("searchbox")).toBeTruthy();
  });
});
