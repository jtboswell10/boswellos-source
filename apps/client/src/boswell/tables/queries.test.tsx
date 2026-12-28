// BoswellOS databases (AGPL-3.0).
// The query hooks: what the cache looks like before the server answers, and
// after it refuses.
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_ID, fake, fakeT, makeClient } from "./test-support";
import { allRows, totalOf, type RowsData } from "./cache";
import { tablesKeys } from "./keys";
import {
  useCreateRow,
  useDeleteRows,
  useReorderRow,
  useTableInfo,
  useTableRows,
  useUpdateCells,
  useUpdateProperty,
  useUpdateView,
} from "./queries";
import type { TableInfo } from "./types";

const { show } = vi.hoisted(() => ({ show: vi.fn() }));

vi.mock("@/boswell/tables/api", async (orig) => {
  const actual = await orig<typeof import("./api")>();
  const { fake } = await import("./test-support");
  return { ...actual, tablesApi: fake.api };
});
vi.mock("react-i18next", async () => {
  const { fakeT } = await import("./test-support");
  return { useTranslation: () => ({ t: fakeT }) };
});
vi.mock("@mantine/notifications", () => ({
  notifications: { show, hide: vi.fn(), clean: vi.fn() },
}));

const params = { filter: null, sorts: [], search: "" };

function setup(rows = 3) {
  fake.reset({ rows });
  const client = makeClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const loaded = renderHook(
    () => ({ rows: useTableRows(PAGE_ID, params), info: useTableInfo(PAGE_ID) }),
    { wrapper },
  );
  return { client, wrapper, loaded };
}

const cache = (client: ReturnType<typeof makeClient>) =>
  client.getQueryData<RowsData>(tablesKeys.rows(PAGE_ID, params));
const infoOf = (client: ReturnType<typeof makeClient>) =>
  client.getQueryData<TableInfo>(tablesKeys.info(PAGE_ID));

beforeEach(() => {
  show.mockClear();
});
afterEach(() => vi.clearAllMocks());

describe("reading rows", () => {
  it("loads 200 at a time and keeps going until the server's total is reached", async () => {
    const { loaded } = setup(450);
    await waitFor(() => expect(loaded.result.current.rows.data).toBeTruthy());
    expect(fake.api.queryRows).toHaveBeenLastCalledWith({ pageId: PAGE_ID, offset: 0, limit: 200 });
    expect(loaded.result.current.rows.hasNextPage).toBe(true);
    await act(async () => {
      await loaded.result.current.rows.fetchNextPage();
    });
    await act(async () => {
      await loaded.result.current.rows.fetchNextPage();
    });
    const data = loaded.result.current.rows.data as RowsData;
    expect(data.pages.map((p) => p.items.length)).toEqual([200, 200, 50]);
    expect(totalOf(data)).toBe(450);
    expect(loaded.result.current.rows.hasNextPage).toBe(false);
    expect(fake.api.queryRows).toHaveBeenCalledWith(expect.objectContaining({ offset: 400 }));
  });

  it("sends the filter, sorts and search only when they are set", async () => {
    fake.reset({ rows: 2 });
    const client = makeClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const filter = { op: "and" as const, conditions: [{ propertyId: "title001", operator: "isNotEmpty" as const }] };
    const sorts = [{ propertyId: "title001", direction: "asc" as const }];
    renderHook(() => useTableRows(PAGE_ID, { filter, sorts, search: " hi " }), { wrapper });
    await waitFor(() => expect(fake.api.queryRows).toHaveBeenCalled());
    expect(fake.api.queryRows).toHaveBeenCalledWith({
      pageId: PAGE_ID,
      filter,
      sorts,
      search: "hi",
      offset: 0,
      limit: 200,
    });
  });
});

describe("cell edits", () => {
  it("shows the change before the server answers, then keeps the server's metadata", async () => {
    const { client, wrapper, loaded } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateCells(PAGE_ID), { wrapper });
    fake.hold("updateRows");
    act(() => hook.result.current.mutate({ rowId: "row-00000", patch: { title001: "Changed", num00001: 5 } }));
    await waitFor(() => expect(allRows(cache(client))[0].cells).toEqual({ title001: "Changed", num00001: 5 }));
    expect(fake.api.updateRows).not.toHaveBeenCalledTimes(0);
    await act(async () => fake.release("updateRows"));
    await waitFor(() => expect(hook.result.current.isSuccess).toBe(true));
    expect(allRows(cache(client))[0].cells).toEqual({ title001: "Changed", num00001: 5 });
    expect(show).not.toHaveBeenCalled();
    expect(loaded.result.current.rows.data).toBeTruthy();
  });

  it("puts only that row's old values back, and shows a toast, when the server refuses", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateCells(PAGE_ID), { wrapper });
    fake.fail("updateRows", 400, "Row 0: Amount must be a number");
    act(() => hook.result.current.mutate({ rowId: "row-00000", patch: { title001: "Oops", num00001: 1 } }));
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(allRows(cache(client))[0].cells).toEqual({ title001: "Row 0" });
    expect(show).toHaveBeenCalledWith({ message: "Row 0: Amount must be a number", color: "red" });
  });

  it("applies edits in order when several are in flight", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateCells(PAGE_ID), { wrapper });
    fake.hold("updateRows");
    act(() => {
      hook.result.current.mutate({ rowId: "row-00000", patch: { title001: "one" } });
      hook.result.current.mutate({ rowId: "row-00000", patch: { title001: "two" } });
    });
    await waitFor(() => expect(allRows(cache(client))[0].cells.title001).toBe("two"));
    await act(async () => fake.release("updateRows"));
    await waitFor(() => expect(fake.api.updateRows).toHaveBeenCalledTimes(2));
    expect(fake.api.updateRows.mock.calls.map((c) => c[0].updates[0].cells.title001)).toEqual(["one", "two"]);
    expect(allRows(cache(client))[0].cells.title001).toBe("two");
  });
});

describe("adding rows", () => {
  it("adds a temporary row and the count at once, then swaps in the real row", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useCreateRow(PAGE_ID), { wrapper });
    fake.hold("createRows");
    let temp!: { id: string };
    act(() => {
      temp = hook.result.current.add({ cells: { title001: "Brand new" } });
    });
    await waitFor(() => expect(allRows(cache(client))).toHaveLength(4));
    expect(allRows(cache(client))[3].id).toBe(temp.id);
    expect(totalOf(cache(client))).toBe(4);
    expect(infoOf(client)?.rowCount).toBe(4);
    await act(async () => fake.release("createRows"));
    await waitFor(() => expect(allRows(cache(client))[3].id).not.toBe(temp.id));
    expect(allRows(cache(client))[3].cells).toEqual({ title001: "Brand new" });
    expect(fake.api.createRows).toHaveBeenCalledWith({
      pageId: PAGE_ID,
      rows: [{ cells: { title001: "Brand new" } }],
    });
  });

  it("removes it again and restores the count when the server refuses", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useCreateRow(PAGE_ID), { wrapper });
    fake.fail("createRows", 400, "No room");
    act(() => {
      hook.result.current.add();
    });
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(allRows(cache(client))).toHaveLength(3);
    expect(totalOf(cache(client))).toBe(3);
    expect(infoOf(client)?.rowCount).toBe(3);
    expect(show).toHaveBeenCalledWith({ message: "No room", color: "red" });
  });
});

describe("deleting and restoring", () => {
  it("removes rows at once and restores them if the server says no", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useDeleteRows(PAGE_ID), { wrapper });
    fake.fail("deleteRows", 403, "Not allowed");
    act(() => hook.result.current.deleteWithUndo(["row-00000", "row-00002"]));
    await waitFor(() => expect(hook.result.current.del.isError).toBe(true));
    expect(allRows(cache(client)).map((r) => r.id)).toEqual(["row-00000", "row-00001", "row-00002"]);
    expect(infoOf(client)?.rowCount).toBe(3);
    expect(totalOf(cache(client))).toBe(3);
  });

  it("drops the rows and the counts on success", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useDeleteRows(PAGE_ID), { wrapper });
    act(() => hook.result.current.deleteWithUndo(["row-00001"]));
    await waitFor(() => expect(hook.result.current.del.isSuccess).toBe(true));
    expect(allRows(cache(client)).map((r) => r.id)).toEqual(["row-00000", "row-00002"]);
    expect(infoOf(client)?.rowCount).toBe(2);
    expect(show).toHaveBeenCalledTimes(1); // the Undo toast
    expect(fake.api.deleteRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rowIds: ["row-00001"] });
  });

  it("never sends rows that were not saved yet", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useDeleteRows(PAGE_ID), { wrapper });
    act(() => hook.result.current.deleteWithUndo(["tmp-notsaved1", "row-00000"]));
    await waitFor(() => expect(hook.result.current.del.isSuccess).toBe(true));
    expect(fake.api.deleteRows).toHaveBeenCalledWith({ pageId: PAGE_ID, rowIds: ["row-00000"] });
  });
});

describe("reordering", () => {
  it("moves at once and undoes the move on failure", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(cache(client)).toBeTruthy());
    const hook = renderHook(() => useReorderRow(PAGE_ID), { wrapper });
    fake.hold("reorderRow");
    act(() => hook.result.current.mutate({ rowId: "row-00000", afterRowId: "row-00002" }));
    await waitFor(() =>
      expect(allRows(cache(client)).map((r) => r.id)).toEqual(["row-00001", "row-00002", "row-00000"]),
    );
    fake.fail("reorderRow", 400, "Cannot move");
    await act(async () => fake.release("reorderRow"));
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(allRows(cache(client)).map((r) => r.id)).toEqual(["row-00000", "row-00001", "row-00002"]);
  });
});

describe("columns and views", () => {
  it("a changed column replaces the old one in the cached info", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateProperty(PAGE_ID), { wrapper });
    await act(async () => {
      await hook.result.current.mutateAsync({ propertyId: "num00001", name: "Total" });
    });
    expect(infoOf(client)?.properties.find((p) => p.id === "num00001")?.name).toBe("Total");
  });

  it("a type change that would lose cells is a question, not an error toast", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateProperty(PAGE_ID), { wrapper });
    fake.api.updateProperty.mockRejectedValueOnce({ response: { status: 409, data: { lost: 4 } } });
    await act(async () => {
      await hook.result.current.mutateAsync({ propertyId: "num00001", type: "text" }).catch(() => {});
    });
    expect(show).not.toHaveBeenCalled();
  });

  it("a saved view setting shows at once and rolls back with a toast on failure", async () => {
    const { client, wrapper } = setup();
    await waitFor(() => expect(infoOf(client)).toBeTruthy());
    const hook = renderHook(() => useUpdateView(PAGE_ID), { wrapper });
    fake.hold("updateView");
    act(() =>
      hook.result.current.mutate({ viewId: "view0001", config: { wrap: true, widths: { title001: 300 } } }),
    );
    await waitFor(() => expect(infoOf(client)?.views[0].config).toEqual({ wrap: true, widths: { title001: 300 } }));
    fake.fail("updateView", 400, "View is locked");
    await act(async () => fake.release("updateView"));
    await waitFor(() => expect(hook.result.current.isError).toBe(true));
    expect(infoOf(client)?.views[0].config).toEqual({});
    expect(show).toHaveBeenCalledWith({ message: "View is locked", color: "red" });
  });
});
