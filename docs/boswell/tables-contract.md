# BoswellOS databases: build contract (v1, Dec 6, 2026)

One page for every lane. If something here is wrong or missing, do the sensible
thing, keep the wire shapes below unless they cannot work, and list every
deviation at the top of your final report.

## What we are building

A Notion-style database for BoswellOS: a page that is a table of rows with typed
columns, saved views, filters and sorts, edited in a grid. In the product it is
called a **database** (user-facing word) and the code name is **tables**.

## Licence rule (hard)

- `apps/client/src/ee/**` and `apps/server/src/ee/**` are under the Docmost
  Enterprise licence. **Do not open, read, copy or adapt any file under an `ee`
  folder.** Not for reference, not for "how did they do it". We write our own.
- You may read the open (AGPL) files that *import* from `@/ee/base`, to find the
  places to hook in. You may read the three open migrations that create the
  storage (`apps/server/src/database/migrations/20260529T125146-bases.ts`,
  `20261118T230128-base-forms-calendar.ts`, `20261126T135045-base-row-links.ts`).
- All new code goes under a `boswell/tables` folder with the header comment
  `// BoswellOS databases (AGPL-3.0).`
- When the client lane is done, no file outside `src/ee` may import from
  `@/ee/base`.

## Storage (already in the live database, do not change these tables)

- `pages.is_base boolean`: true marks a database page. `pages.base_schema_version int`.
- `base_properties (page_id uuid, id varchar, name, type, position varchar,
  type_options jsonb, is_primary bool, schema_version int, workspace_id,
  created_at, updated_at, deleted_at)`, primary key `(page_id, id)`, unique
  alive name per page on `lower(trim(name))`. Ignore the `pending_*` columns.
- `base_rows (id uuid default gen_uuid_v7(), page_id, cells jsonb default '{}',
  position varchar, creator_id, last_updated_by_id, workspace_id, created_at,
  updated_at, deleted_at)`.
- `base_views (id uuid, page_id, name, type default 'table', position, config jsonb,
  workspace_id, creator_id, created_at, updated_at)`.
- SQL helpers that exist: `base_cell_text(cells, prop)`, `base_cell_numeric`,
  `base_cell_timestamptz`, `base_cell_bool`, `base_cell_array`,
  `jsonb_set_many(target, patches)` (a null patch value removes the key).
- Leave `base_view_shares`, `base_pending_conversions`, `base_row_links` alone in v1.
- One addition, made by the server lane as a BoswellOS migration (same pattern
  as `apps/server/src/boswell/migrations/`): `base_rows.boswell_page_id uuid null
  references pages(id) on delete set null`, with an index. This links a row to
  its own page.

Positions are fractional-index strings, the same library and collation the
pages tree uses (`fractional-indexing-jittered`, `COLLATE "C"`).

## Column types (v1)

| type | cell value in `cells[propertyId]` | type_options |
| --- | --- | --- |
| `text` | string | none |
| `number` | JSON number | `{ "format": "plain" | "comma" | "currency" | "percent" }` |
| `checkbox` | boolean | none |
| `date` | `{ "start": "YYYY-MM-DD" or ISO datetime, "end"?: same }` | `{ "includeTime": bool }` |
| `select` | option id (string) | `{ "options": [{ "id", "name", "color" }] }` |
| `multiSelect` | array of option ids | same as select |
| `url`, `email`, `phone` | string | none |
| `page` | `{ "pageId": uuid }` | none |

An empty cell is an absent key. Never store JSON null, empty string or empty array.
Property ids are 8 lowercase letters/digits made by the server (`^[a-z0-9]{6,16}$`).
Option ids follow the same rule. Colors come from a fixed list:
`gray, red, orange, yellow, green, teal, blue, indigo, purple, pink`.
Exactly one property per database is primary; it is always `text` and cannot be
deleted or change type. It is the row's title.

Later phases add: `person`, `files`, `relation`, `rollup`, `formula`,
`createdTime`, `updatedTime`. Do not build them now, but do not make them hard
to add (a registry keyed by type on both sides).

## API (server lane builds, everyone else consumes)

All routes are `POST`, JSON body, under the app's `/api` prefix, with the app's
normal auth (browser session or a bot API key) and the app's normal response
envelope. Reading needs the same right as reading the page; every write needs
the same right as editing the page. Check it the way the open page controller
does, including any page-level restriction that exists in open code. A page
that is in the trash is read-only. `pageId` accepts the uuid or the slug id.

```
/tables/create              { spaceId, parentPageId?, title?, icon?, properties?: [{ name, type, typeOptions?, isPrimary? }] }
                            -> TableInfo            (makes the page with is_base, a primary "Name" column unless given, and a "Table" view)
/tables/info                { pageId }              -> TableInfo
/tables/list                { spaceId?, query? }    -> { items: [{ id, slugId, title, icon, spaceId, parentPageId, rowCount, updatedAt }] }   (live databases the caller may read, newest first, 200 at most)
/tables/properties/create   { pageId, name, type, typeOptions?, afterPropertyId? }        -> Property
/tables/properties/update   { pageId, propertyId, name?, type?, typeOptions?, afterPropertyId?, force? } -> { property, converted, lost }
/tables/properties/delete   { pageId, propertyId }  -> { ok }     (soft: sets deleted_at, cell data stays)
/tables/rows/query          { pageId, viewId?, filter?, sorts?, search?, offset?, limit? } -> { items: Row[], total, offset, limit }
/tables/rows/create         { pageId, rows: [{ cells?, rowPageId? }], afterRowId? }       -> { items: Row[] }
/tables/rows/update         { pageId, updates: [{ rowId, cells?, rowPageId? }] }           -> { items: Row[] }
/tables/rows/delete         { pageId, rowIds }      -> { ok }     (soft)
/tables/rows/restore        { pageId, rowIds }      -> { items: Row[] }
/tables/rows/reorder        { pageId, rowId, afterRowId }   (afterRowId null = first)      -> Row
/tables/rows/page           { pageId, rowId }       -> Row       (makes the row's page as a child of the database page if it has none, titled from the primary cell)
/tables/views/create        { pageId, name, type?, config? }    -> View     (type 'table' (default) or 'board'; fixed after creation)
/tables/views/update        { pageId, viewId, name?, config?, afterViewId? } -> View
/tables/views/delete        { pageId, viewId }      -> { ok }     (the last view cannot be deleted)
```

Shapes:

```ts
TableInfo = { page: { id, slugId, title, icon, spaceId, parentPageId, deletedAt },
              properties: Property[], views: View[], rowCount: number, canEdit: boolean }
Property  = { id, pageId, name, type, position, isPrimary, typeOptions }
Row       = { id, pageId, cells: Record<propertyId, CellValue>, position,
              rowPage: { id, slugId, title, icon } | null, createdAt, updatedAt }
View      = { id, pageId, name, type: 'table' | 'board', position, config: ViewConfig }
ViewConfig = { filter?: FilterGroup | null, sorts?: SortRule[], hidden?: string[],
               order?: string[], widths?: Record<propertyId, number>, wrap?: boolean,
               groupBy?: propertyId }   // boards: a live select column, dropped if it no longer is one
FilterGroup = { op: 'and' | 'or', conditions: (FilterCondition | FilterGroup)[] }   // nesting depth 2 at most, 30 conditions at most
FilterCondition = { propertyId, operator, value? }
SortRule = { propertyId | 'createdAt' | 'updatedAt', direction: 'asc' | 'desc' }     // 3 at most; default order is position
```

Operators by type:
- text, url, email, phone: `is`, `isNot`, `contains`, `notContains`, `startsWith`, `endsWith`, `isEmpty`, `isNotEmpty` (all case-insensitive)
- number: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `isEmpty`, `isNotEmpty`
- checkbox: `isChecked`, `isNotChecked`
- date: `is`, `before`, `after`, `onOrBefore`, `onOrAfter`, `isEmpty`, `isNotEmpty` (compare on `start`; value is `YYYY-MM-DD`)
- select: `is`, `isNot`, `anyOf`, `noneOf`, `isEmpty`, `isNotEmpty`
- multiSelect: `contains`, `notContains`, `anyOf`, `noneOf`, `isEmpty`, `isNotEmpty`
- page: `isEmpty`, `isNotEmpty`

Rules for the server:
- `rows/query`: `limit` default 200, max 1000. An explicit `filter`/`sorts` in the
  body wins over the view's saved config; with only `viewId`, use the view's.
  `search` matches any text-like cell and select option names, case-insensitive.
  Sorting empties last. `total` counts after filter and search.
- `rows/update`: `cells` is a patch. A key with value `null` clears that cell.
- Writes validate every cell against its column type and reject the whole
  request with a 400 that names the row index, property and reason. Unknown
  property ids are rejected. Select values must be existing option ids.
- Batches: at most 1000 rows per create or update call. The app rejects bodies
  over 1 MiB, so callers batch smaller.
- Changing a column's type converts existing cells in one transaction. If any
  non-empty cell cannot be converted, refuse with 409 and `{ lost: n }` unless
  `force: true`; with force, unconvertible cells are cleared. Text to select or
  multiSelect creates the options it needs.
- Every property id that reaches SQL is first checked against the database's own
  live properties and always passed as a bound parameter. No string-built SQL
  from request data.
- There is no permanent delete in v1 for rows, columns or views of a table that
  holds data. Bots (API keys) therefore need no new hard-delete rule, but check
  that the existing bot write log records these routes.
- Bump `pages.base_schema_version` on any column change; touch `pages.updated_at`
  on row writes at most once a minute.
- No websockets in v1. The client refetches.

## Client seam (grid lane and toolbar lane)

Shared types are in `apps/client/src/boswell/tables/types.ts` (already committed
on the base branch; add to it only by agreement in your report).

- **Grid lane owns** `apps/client/src/boswell/tables/` except `toolbar/`: the api
  client and queries, the page view, the grid, cell display and editors, the row
  panel, "New database" entry points, and every hook into open code.
- **Toolbar lane owns** `apps/client/src/boswell/tables/toolbar/` and exports
  from `toolbar/index.ts` exactly the components declared in `types.ts`
  (`ToolbarExports`). All are controlled components: they take values and
  callbacks, and never call the API themselves.
- Stack already in the repo: React, Mantine, TanStack Query, `@tanstack/react-table`,
  `@tanstack/react-virtual`, `papaparse`, `zod`, Tabler icons, vitest. Add no new
  dependency without saying why in your report.
- Must work at phone width (390 px) and in dark mode. Match the look of the rest
  of the app; no new colors outside Mantine's theme.

## Not in v1 (planned later, do not build)

Calendar, gallery and timeline views; relations, rollups, formulas;
people and file columns; live updates between browsers; public sharing and
forms; CSV import and export in the UI; row comments; history of row changes.

## Working rules for every lane

- Work only in your own git worktree and branch. Commit there. Do not push, do
  not merge, do not touch the `boswell` branch or the main checkout.
- The live site is compose project `boswellos` (containers `boswellos-*`) and its
  database. Never start, stop, restart, rebuild, exec a write into, or change
  it. No sudo beyond the `sudo -u merlin` wrapper, no nginx, no systemd.
- A test stack of your own is fine: its own compose project name and its own
  loopback ports, as given in your brief. Stop it when you finish.
- Secrets by reference only. Never print, paste or commit a key, token or
  password. Env files are sourced, never shown.
- Alex's tables hold private data (money, family, church). Never paste cell
  contents into a report or a commit. Counts and column names are fine.
- User-facing words: plain English, no em dashes, "database" for the feature.
- Finish with: what you built, what you ran and its real result, what is not
  done, every deviation from this contract, and the commit hash.
