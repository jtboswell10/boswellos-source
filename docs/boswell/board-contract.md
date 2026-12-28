# Board view: contract

A board shows a database's rows as cards, in columns made from the options of one
select column. It is another kind of view: `type: 'board'` on the view, and
`config.groupBy` with the select column's id. The server part is done; see
`tables-contract.md`. The working rules at the end of that file still apply, plus:
never open, read or copy anything in an `ee` folder.

## Client work (one lane)

Work in `apps/client/src/boswell/tables/`. New code goes in `board/`; touch the
existing files only where listed. No new dependencies.

1. `types.ts`: `TableView.type: "table" | "board"`, `ViewConfig.groupBy?: string`,
   `ViewTabsProps.onCreate(name, type)`.
2. `queries.tsx` / `api.ts`: `useCreateView` accepts `type`.
3. `toolbar/view-tabs.tsx`: the "Add view" popover gets a Table / Board choice
   (SegmentedControl labelled "View type", Table first). Each tab shows a small
   icon for its kind (hidden from screen readers).
4. `table-view.tsx`: when `view.type === "board"`, render the board instead of
   `TableGrid`, and "Group by" instead of the wrap toggle. Creating a board sets
   `groupBy` to the first select column in display order, if there is one.
   Everything else (search, filter, sort, fields, row panel) is shared.
5. `board/`: the board itself, plus a pure module with the grouping and
   drop-position logic and its unit tests.

### Behaviour

- **Columns:** "No value" first, then the options in their saved order, each with
  the option's pill and a count. Empty columns show too. A cell whose option no
  longer exists counts as "No value". The "No value" column is hidden when it is
  empty and the person can't edit.
- **Cards:** the primary cell's text (or "Untitled"), then the visible fields that
  have a value, using the existing cell displays, without the grouped column.
  Checkboxes show with their name. A click, Enter or Space opens the row panel.
  Links inside a card still open the link, not the panel.
- **All rows count.** The rows query loads in pages of 200; a board keeps fetching
  until everything is loaded and shows "Loading more rows…" while it does. If a
  page fails, stop, say so, and offer "Try again"; never loop. While it is
  incomplete, counts show a plus sign ("40+").
- **Big columns:** draw at most 50 cards per column, with a "Show more" button
  that adds 50. Databases here reach 1,500 rows.
- **Dragging a card** (pragmatic-drag-and-drop, with auto-scroll) to another column
  sets the cell, `null` for "No value". A drop line shows where it lands. If row
  order can be changed (`reorderOk`: no sort, filter or search) the card also takes
  the dropped position, in the same column too; otherwise only the column changes
  and dropping in the same column does nothing. A card dropped at the top of a
  column goes directly before that column's first card in the overall row order,
  at the bottom directly after its last one.
- **Order of requests:** the cell change and the reorder are separate calls. Both
  are optimistic. If the cell change fails the card goes back and the reorder is
  not sent.
- **Without dragging:** each card has a menu button "Options for <title>" with
  "Move to" (every column, current one checked), "Open" and "Delete row" (uses
  the existing delete with undo). This is the way to move cards on a phone and
  with a keyboard. It must always be visible on touch screens.
- **Add a card:** a "New" button at the bottom of each column creates a row with
  the grouped cell set, and opens the row panel on it when it is saved (not on
  the temporary id).
- **Group by:** a menu listing the select columns, current one checked. Read-only
  people can change it for themselves, as with other view settings.
- **No grouping:** if `groupBy` is missing or no longer a select column, show "Choose
  a column to group by" with the select columns as buttons. If there are none:
  "A board needs a select column" and, for editors, a "Create a Status column"
  button that makes a select column "Status" (or "Status 2"…) with To do (gray),
  In progress (blue) and Done (green), then groups by it.
- **Read-only:** no dragging, no "New", no "Move to" or delete.
- **Layout:** columns 280 px wide, the board scrolls sideways inside itself, never
  the page; each column scrolls on its own; headers stay visible. At 390 px a
  column is about 85% of the width with sideways scroll snapping, and dragging
  must not block scrolling. Works embedded inside a page, and in dark mode.
  Mantine theme colors only.
- **Screen readers:** each column is a labelled list; a move is announced.
- User-visible text goes through `t()`.

### Tests (vitest)

Grouping (unknown option, "No value"), drop position (top, bottom, middle, same
column, when reorder is not allowed), Move to, add card with preset cell, a failed
cell change not sending a reorder, page loading stopping on error, no-select
state, read-only, view tabs creating a board. Run the tables tests and `tsc`
once at the end; fix what fails and rerun only that.
