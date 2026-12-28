// BoswellOS databases (AGPL-3.0).
import type { ToolbarExports } from "../types";
import { ViewTabs } from "./view-tabs";
import { FilterButton } from "./filter-button";
import { SortButton } from "./sort-button";
import { FieldsButton } from "./fields-button";
import { SearchBox } from "./search-box";
import { AddPropertyButton } from "./add-property-button";
import { PropertyMenu } from "./property-menu";
import { SelectOptionsEditor } from "./select-options-editor";
import { operatorsFor, operatorLabel, countConditions } from "./filter-model";
import { newOptionId } from "./option-colors";

export {
  ViewTabs,
  FilterButton,
  SortButton,
  FieldsButton,
  SearchBox,
  AddPropertyButton,
  PropertyMenu,
  SelectOptionsEditor,
  operatorsFor,
  operatorLabel,
  newOptionId,
  countConditions,
};

// Compile-time check: if types.ts changes, the typecheck fails here.
const _check: ToolbarExports = {
  ViewTabs,
  FilterButton,
  SortButton,
  FieldsButton,
  SearchBox,
  AddPropertyButton,
  PropertyMenu,
  SelectOptionsEditor,
  operatorsFor,
  operatorLabel,
  newOptionId,
  countConditions,
};
void _check;

// Extras the grid may want.
export { MANTINE_COLOR } from "./option-colors";
export { PROPERTY_TYPE_META } from "./property-types";
