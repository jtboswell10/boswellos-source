// BoswellOS databases (AGPL-3.0). Shared helpers for the toolbar tests.
import { MantineProvider } from "@mantine/core";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import type { PropertyType, SelectOption, TableProperty } from "../types";

export function installDomShims(matches = false) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO;
  Element.prototype.scrollIntoView = () => {};
}

export function renderUi(ui: ReactElement) {
  const result = render(<MantineProvider env="test">{ui}</MantineProvider>);
  return {
    ...result,
    rerender: (next: ReactElement) =>
      result.rerender(<MantineProvider env="test">{next}</MantineProvider>),
  };
}

export const OPTIONS: SelectOption[] = [
  { id: "aaaaaaa1", name: "Open", color: "green" },
  { id: "aaaaaaa2", name: "Closed", color: "gray" },
  { id: "aaaaaaa3", name: "Stuck", color: "red" },
];

export function prop(
  id: string,
  name: string,
  type: PropertyType,
  extra: Partial<TableProperty> = {},
): TableProperty {
  return {
    id,
    pageId: "page1",
    name,
    type,
    position: id,
    isPrimary: false,
    typeOptions: null,
    ...extra,
  };
}

export const PROPS: TableProperty[] = [
  prop("name0000", "Name", "text", { isPrimary: true }),
  prop("amount00", "Amount", "number"),
  prop("done0000", "Done", "checkbox"),
  prop("due00000", "Due", "date"),
  prop("status00", "Status", "select", { typeOptions: { options: OPTIONS } }),
  prop("tags0000", "Tags", "multiSelect", { typeOptions: { options: OPTIONS } }),
  prop("site0000", "Site", "url"),
  prop("link0000", "Link", "page"),
];
