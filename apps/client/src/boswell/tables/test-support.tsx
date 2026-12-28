// BoswellOS databases (AGPL-3.0).
// Test helpers: a small in-memory server that speaks the databases contract,
// and a render wrapper with the providers the screens need.
import { vi } from "vitest";
import type { ReactElement } from "react";
import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { Notifications } from "@mantine/notifications";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type {
  CellPatch,
  TableInfo,
  TableProperty,
  TableRow,
  TableView,
  ViewConfig,
} from "./types";

export const PAGE_ID = "00000000-0000-4000-8000-0000000000aa";

export const STATUS_OPTIONS = [
  { id: "stat0001", name: "Open", color: "green" as const },
  { id: "stat0002", name: "Closed", color: "red" as const },
];
export const TAG_OPTIONS = [
  { id: "tag00001", name: "Alpha", color: "blue" as const },
  { id: "tag00002", name: "Beta", color: "orange" as const },
  { id: "tag00003", name: "Gamma", color: "pink" as const },
];

const prop = (
  id: string,
  name: string,
  type: TableProperty["type"],
  position: string,
  extra: Partial<TableProperty> = {},
): TableProperty => ({
  id,
  pageId: PAGE_ID,
  name,
  type,
  position,
  isPrimary: false,
  typeOptions: null,
  ...extra,
});

export const baseProperties = (): TableProperty[] => [
  prop("title001", "Name", "text", "a0", { isPrimary: true }),
  prop("num00001", "Amount", "number", "a1", { typeOptions: { format: "currency" } }),
  prop("done0001", "Done", "checkbox", "a2"),
  prop("when0001", "Due", "date", "a3", { typeOptions: { includeTime: false } }),
  prop("status01", "Status", "select", "a4", { typeOptions: { options: STATUS_OPTIONS } }),
  prop("tags0001", "Tags", "multiSelect", "a5", { typeOptions: { options: TAG_OPTIONS } }),
  prop("site0001", "Site", "url", "a6"),
  prop("mail0001", "Email", "email", "a7"),
  prop("tel00001", "Phone", "phone", "a8"),
  prop("link0001", "Related", "page", "a9"),
];

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

class FakeServer {
  properties: TableProperty[] = baseProperties();
  views: TableView[] = [];
  rows: TableRow[] = [];
  deleted = new Map<string, TableRow>();
  canEdit = true;
  deletedAt: string | null = null;
  failNext: Record<string, unknown> = {};
  gate: Record<string, ReturnType<typeof deferred<void>> | undefined> = {};
  nextId = 1;
  api = {} as Record<string, ReturnType<typeof vi.fn>>;

  reset(opts: { rows?: number; canEdit?: boolean; deletedAt?: string | null } = {}) {
    this.properties = baseProperties();
    this.views = [
      { id: "view0001", pageId: PAGE_ID, name: "Table", type: "table", position: "a0", config: {} },
    ];
    this.canEdit = opts.canEdit ?? true;
    this.deletedAt = opts.deletedAt ?? null;
    this.rows = Array.from({ length: opts.rows ?? 3 }, (_, i) => this.makeRow(i));
    this.deleted.clear();
    this.failNext = {};
    this.gate = {};
    this.nextId = 1;
    this.build();
  }

  makeRow(i: number): TableRow {
    return {
      id: `row-${String(i).padStart(5, "0")}`,
      pageId: PAGE_ID,
      cells: { title001: `Row ${i}` },
      position: `p${String(i).padStart(6, "0")}`,
      rowPage: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
  }

  info(): TableInfo {
    return {
      page: {
        id: PAGE_ID,
        slugId: "dbslug01",
        title: "Test database",
        icon: null,
        spaceId: "space-1",
        parentPageId: null,
        deletedAt: this.deletedAt,
      },
      properties: this.properties,
      views: this.views,
      rowCount: this.rows.length,
      canEdit: this.canEdit,
    };
  }

  private async maybeFail(name: string) {
    const gate = this.gate[name];
    if (gate) await gate.promise;
    const err = this.failNext[name];
    if (err !== undefined) {
      delete this.failNext[name];
      throw err;
    }
  }

  /** Make the next call to `name` fail. */
  fail(name: string, status = 400, message = "Nope") {
    this.failNext[name] = { response: { status, data: { message } } };
  }

  /** Hold calls to `name` until `release(name)`. */
  hold(name: string) {
    this.gate[name] = deferred<void>();
  }
  release(name: string) {
    this.gate[name]?.resolve();
    this.gate[name] = undefined;
  }

  private build() {
    const mk = (name: string, impl: (input: any) => any) => {
      this.api[name] = vi.fn(async (input: any) => {
        await this.maybeFail(name);
        return impl(input);
      });
    };
    mk("info", () => structuredClone(this.info()));
    mk("create", (input) => ({
      ...this.info(),
      page: { ...this.info().page, id: "new-db", slugId: "newdb001", spaceId: input.spaceId },
    }));
    mk("queryRows", (input) => {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 200;
      let list = this.rows;
      if (input.search) {
        const q = String(input.search).toLowerCase();
        list = list.filter((r) => String(r.cells.title001 ?? "").toLowerCase().includes(q));
      }
      const s = input.sorts?.[0];
      if (s) {
        list = list.slice().sort((a, b) => {
          const x = String(a.cells[s.propertyId] ?? "");
          const y = String(b.cells[s.propertyId] ?? "");
          return (x < y ? -1 : x > y ? 1 : 0) * (s.direction === "desc" ? -1 : 1);
        });
      }
      return structuredClone({ items: list.slice(offset, offset + limit), total: list.length, offset, limit });
    });
    mk("updateRows", (input) => {
      const items: TableRow[] = [];
      for (const u of input.updates) {
        const row = this.rows.find((r) => r.id === u.rowId);
        if (!row) throw { response: { status: 404, data: { message: "Row not found" } } };
        for (const [k, v] of Object.entries(u.cells ?? {} as CellPatch)) {
          if (v === null) delete row.cells[k];
          else row.cells[k] = v as any;
        }
        row.updatedAt = new Date().toISOString();
        items.push(structuredClone(row));
      }
      return { items };
    });
    mk("createRows", (input) => {
      const items = input.rows.map((r: any) => {
        const row = this.makeRow(1000 + this.nextId++);
        row.cells = { ...(r.cells ?? {}) };
        return row;
      });
      this.rows.push(...items);
      return { items: structuredClone(items) };
    });
    mk("deleteRows", (input) => {
      for (const id of input.rowIds) {
        const r = this.rows.find((x) => x.id === id);
        if (r) this.deleted.set(id, r);
      }
      this.rows = this.rows.filter((r) => !input.rowIds.includes(r.id));
      return { ok: true };
    });
    mk("restoreRows", (input) => {
      const items: TableRow[] = [];
      for (const id of input.rowIds) {
        const r = this.deleted.get(id);
        if (r) {
          this.rows.push(r);
          this.deleted.delete(id);
          items.push(r);
        }
      }
      this.rows.sort((a, b) => (a.position < b.position ? -1 : 1));
      return { items: structuredClone(items) };
    });
    mk("reorderRow", (input) => {
      const row = this.rows.find((r) => r.id === input.rowId)!;
      this.rows = this.rows.filter((r) => r !== row);
      const at = input.afterRowId ? this.rows.findIndex((r) => r.id === input.afterRowId) + 1 : 0;
      this.rows.splice(at, 0, row);
      return structuredClone(row);
    });
    mk("createRowPage", (input) => {
      const row = this.rows.find((r) => r.id === input.rowId)!;
      row.rowPage = { id: "rp-1", slugId: "rowpage1", title: String(row.cells.title001 ?? ""), icon: null };
      return structuredClone(row);
    });
    mk("createProperty", (input) => {
      const p = prop(`new${this.nextId++}000`.slice(0, 8), input.name, input.type, `b${this.nextId}`, {
        typeOptions: input.typeOptions ?? null,
      });
      this.properties.push(p);
      return structuredClone(p);
    });
    mk("updateProperty", (input) => {
      const p = this.properties.find((x) => x.id === input.propertyId)!;
      if (input.name !== undefined) p.name = input.name;
      if (input.type !== undefined) p.type = input.type;
      if (input.typeOptions !== undefined) p.typeOptions = input.typeOptions;
      return { property: structuredClone(p), converted: 0, lost: 0 };
    });
    mk("deleteProperty", (input) => {
      this.properties = this.properties.filter((p) => p.id !== input.propertyId);
      return { ok: true };
    });
    mk("createView", (input) => {
      const v: TableView = {
        id: `view${this.nextId++}000`.slice(0, 8),
        pageId: PAGE_ID,
        name: input.name,
        type: input.type ?? "table",
        position: `v${this.nextId}`,
        config: input.config ?? {},
      };
      this.views.push(v);
      return structuredClone(v);
    });
    mk("updateView", (input) => {
      const v = this.views.find((x) => x.id === input.viewId)!;
      if (input.name !== undefined) v.name = input.name;
      if (input.config !== undefined) v.config = input.config as ViewConfig;
      return structuredClone(v);
    });
    mk("deleteView", (input) => {
      this.views = this.views.filter((v) => v.id !== input.viewId);
      return { ok: true };
    });
  }
}

export const fake = new FakeServer();
fake.reset();

/** Browser bits jsdom lacks, set up once per test file. */
export function installDomStubs(opts: { narrow?: boolean } = {}) {
  window.matchMedia = ((media: string) => ({
    media,
    matches: !!opts.narrow && media.includes("max-width"),
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
  // Mantine's autosizing textarea listens for font loading.
  if (!(document as any).fonts) {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { addEventListener() {}, removeEventListener() {}, ready: Promise.resolve() },
    });
  }
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 1000 });
}

/** A tiny i18n: returns the key with {{vars}} filled in. */
export function fakeT(key: string, vars?: Record<string, unknown>): string {
  return String(key).replace(/\{\{(\w+)\}\}/g, (_m, name) => String(vars?.[name] ?? ""));
}

export function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
}

export function renderWithApp(ui: ReactElement, client = makeClient()) {
  const result = render(
    <MantineProvider env="test">
      <ModalsProvider>
        <Notifications />
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/s/general/p/test"]}>
            <Routes>
              <Route path="/s/:spaceSlug/p/:pageSlug" element={ui} />
              <Route path="*" element={<div data-testid="elsewhere" />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </ModalsProvider>
    </MantineProvider>,
  );
  return { ...result, client };
}
