// BoswellOS layout (AGPL-3.0). Row heights for the page tree in the menu.
import { useMediaQuery } from "@mantine/hooks";

export const TREE_ROW_HEIGHT = 32;
export const TOUCH_TREE_ROW_HEIGHT = 44;
/** Must stay the same as the touch rule in `tree.module.css`. */
export const TOUCH_ROW_QUERY = "(hover: none), (max-width: 47.99em)";

/** The list is virtualized, so it has to know the height the css gives a row. */
export function useTreeRowHeight() {
  const touch = useMediaQuery(TOUCH_ROW_QUERY, undefined, {
    getInitialValueInEffect: false,
  });
  return touch ? TOUCH_TREE_ROW_HEIGHT : TREE_ROW_HEIGHT;
}
