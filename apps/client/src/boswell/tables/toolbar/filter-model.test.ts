// BoswellOS databases (AGPL-3.0).
import { describe, expect, it } from "vitest";
import { PROPERTY_TYPES, type FilterGroup, type FilterOperator } from "../types";
import {
  countConditions,
  defaultCondition,
  dropMissingColumns,
  isConditionComplete,
  isValueless,
  operatorLabel,
  operatorsFor,
  pruneFilter,
  updateGroupAt,
  valueKind,
  withOperator,
  withProperty,
} from "./filter-model";
import { newOptionId } from "./option-colors";
import { isNameTaken, moveItem, normalizeName } from "./column-helpers";
import { PROPS, OPTIONS, prop } from "./test-utils";

const TEXT_OPS = ["is", "isNot", "contains", "notContains", "startsWith", "endsWith", "isEmpty", "isNotEmpty"];

describe("operatorsFor", () => {
  const expected: Record<string, string[]> = {
    text: TEXT_OPS,
    url: TEXT_OPS,
    email: TEXT_OPS,
    phone: TEXT_OPS,
    number: ["eq", "neq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"],
    checkbox: ["isChecked", "isNotChecked"],
    date: ["is", "before", "after", "onOrBefore", "onOrAfter", "isEmpty", "isNotEmpty"],
    select: ["is", "isNot", "anyOf", "noneOf", "isEmpty", "isNotEmpty"],
    multiSelect: ["contains", "notContains", "anyOf", "noneOf", "isEmpty", "isNotEmpty"],
    page: ["isEmpty", "isNotEmpty"],
  };
  for (const type of PROPERTY_TYPES) {
    it(`lists the contract operators for ${type}`, () => {
      expect(operatorsFor(type)).toEqual(expected[type]);
    });
  }
  it("covers every type", () => {
    expect(Object.keys(expected).sort()).toEqual([...PROPERTY_TYPES].sort());
  });
  it("returns a copy", () => {
    operatorsFor("text").pop();
    expect(operatorsFor("text")).toHaveLength(8);
  });
});

describe("operatorLabel", () => {
  const all = new Set<FilterOperator>(PROPERTY_TYPES.flatMap((t) => operatorsFor(t)));
  it("has a distinct plain English label for every operator, without symbols or em dashes", () => {
    const labels = new Set<string>();
    for (const op of all) {
      const label = operatorLabel(op);
      expect(label).toMatch(/^[a-z ]+$/);
      labels.add(label);
    }
    expect(labels.size).toBe(all.size);
    expect(all.size).toBe(22);
  });
  it("reads naturally", () => {
    expect(operatorLabel("notContains")).toBe("does not contain");
    expect(operatorLabel("onOrAfter")).toBe("is on or after");
  });
});

describe("valueKind", () => {
  it("is none for operators without a value", () => {
    for (const type of PROPERTY_TYPES) {
      for (const op of operatorsFor(type)) {
        if (isValueless(op)) expect(valueKind(type, op)).toBe("none");
      }
    }
    expect(valueKind("checkbox", "isChecked")).toBe("none");
  });
  it("matches the input to the type", () => {
    expect(valueKind("text", "contains")).toBe("text");
    expect(valueKind("email", "is")).toBe("text");
    expect(valueKind("number", "gt")).toBe("number");
    expect(valueKind("date", "before")).toBe("date");
    expect(valueKind("select", "is")).toBe("option");
    expect(valueKind("select", "anyOf")).toBe("options");
    expect(valueKind("multiSelect", "contains")).toBe("option");
    expect(valueKind("multiSelect", "noneOf")).toBe("options");
  });
});

describe("countConditions", () => {
  it("counts nested conditions and handles null", () => {
    expect(countConditions(null)).toBe(0);
    expect(countConditions({ op: "and", conditions: [] })).toBe(0);
    const f: FilterGroup = {
      op: "and",
      conditions: [
        { propertyId: "a", operator: "isEmpty" },
        { op: "or", conditions: [{ propertyId: "b", operator: "isEmpty" }, { propertyId: "c", operator: "isEmpty" }] },
      ],
    };
    expect(countConditions(f)).toBe(3);
  });
});

describe("defaultCondition", () => {
  it("uses the first operator of the column type and no value", () => {
    for (const p of PROPS) {
      const c = defaultCondition(p);
      expect(c).toEqual({ propertyId: p.id, operator: operatorsFor(p.type)[0] });
    }
  });
});

describe("isConditionComplete", () => {
  const by = Object.fromEntries(PROPS.map((p) => [p.id, p]));
  const ok = (propertyId: string, operator: FilterOperator, value?: never) =>
    isConditionComplete({ propertyId, operator, value }, by[propertyId]);

  it("needs a value only where the operator takes one", () => {
    for (const p of PROPS) {
      for (const op of operatorsFor(p.type)) {
        const expectComplete = valueKind(p.type, op) === "none";
        expect(ok(p.id, op)).toBe(expectComplete);
      }
    }
  });
  it("checks each kind of value", () => {
    expect(ok("name0000", "contains", "x" as never)).toBe(true);
    expect(ok("name0000", "contains", "  " as never)).toBe(false);
    expect(ok("amount00", "gt", 0 as never)).toBe(true);
    expect(ok("amount00", "gt", NaN as never)).toBe(false);
    expect(ok("amount00", "gt", "5" as never)).toBe(false);
    expect(ok("due00000", "before", "2026-12-06" as never)).toBe(true);
    expect(ok("due00000", "before", "12/06/2026" as never)).toBe(false);
    expect(ok("status00", "is", "aaaaaaa1" as never)).toBe(true);
    expect(ok("status00", "is", "zzzzzzzz" as never)).toBe(false);
    expect(ok("status00", "anyOf", ["aaaaaaa1"] as never)).toBe(true);
    expect(ok("status00", "anyOf", [] as never)).toBe(false);
    expect(ok("status00", "anyOf", ["nope0000"] as never)).toBe(false);
    expect(ok("tags0000", "contains", "aaaaaaa2" as never)).toBe(true);
  });
  it("rejects an unknown column or an operator that does not fit the type", () => {
    expect(isConditionComplete({ propertyId: "gone", operator: "isEmpty" }, undefined)).toBe(false);
    expect(isConditionComplete({ propertyId: "amount00", operator: "contains", value: "x" }, by.amount00)).toBe(false);
    expect(isConditionComplete({ propertyId: "other000", operator: "isEmpty" }, by.amount00)).toBe(false);
  });
});

describe("pruneFilter", () => {
  it("returns null for nothing, or when nothing is complete", () => {
    expect(pruneFilter(null, PROPS)).toBeNull();
    expect(pruneFilter({ op: "and", conditions: [] }, PROPS)).toBeNull();
    expect(pruneFilter({ op: "and", conditions: [{ propertyId: "name0000", operator: "contains" }] }, PROPS)).toBeNull();
  });
  it("leaves out incomplete rows and rows of deleted columns, keeps the rest", () => {
    const draft: FilterGroup = {
      op: "or",
      conditions: [
        { propertyId: "name0000", operator: "contains", value: "tax" },
        { propertyId: "amount00", operator: "gt" },
        { propertyId: "gone0000", operator: "isEmpty" },
        { propertyId: "done0000", operator: "isChecked", value: "stale" as never },
      ],
    };
    expect(pruneFilter(draft, PROPS)).toEqual({
      op: "or",
      conditions: [
        { propertyId: "name0000", operator: "contains", value: "tax" },
        { propertyId: "done0000", operator: "isChecked" },
      ],
    });
  });
  it("removes empty nested groups and strips unknown option ids", () => {
    const draft: FilterGroup = {
      op: "and",
      conditions: [
        { op: "or", conditions: [{ propertyId: "amount00", operator: "eq" }] },
        { op: "or", conditions: [{ propertyId: "status00", operator: "anyOf", value: ["aaaaaaa1", "dead0000"] }] },
      ],
    };
    expect(pruneFilter(draft, PROPS)).toEqual({
      op: "and",
      conditions: [{ op: "or", conditions: [{ propertyId: "status00", operator: "anyOf", value: ["aaaaaaa1"] }] }],
    });
  });
  it("does not change its input", () => {
    const draft: FilterGroup = { op: "and", conditions: [{ propertyId: "amount00", operator: "eq" }] };
    const copy = JSON.stringify(draft);
    pruneFilter(draft, PROPS);
    expect(JSON.stringify(draft)).toBe(copy);
  });
});

describe("dropMissingColumns", () => {
  it("drops rows of deleted columns and empty groups, keeps unfinished rows of live ones", () => {
    const f: FilterGroup = {
      op: "and",
      conditions: [
        { propertyId: "amount00", operator: "gt" },
        { propertyId: "gone0000", operator: "isEmpty" },
        { op: "or", conditions: [{ propertyId: "gone0001", operator: "isEmpty" }] },
      ],
    };
    expect(dropMissingColumns(f, PROPS)).toEqual({ op: "and", conditions: [{ propertyId: "amount00", operator: "gt" }] });
    expect(dropMissingColumns({ op: "and", conditions: [{ propertyId: "gone", operator: "isEmpty" }] }, PROPS)).toBeNull();
    expect(dropMissingColumns(null, PROPS)).toBeNull();
  });
});

describe("withProperty and withOperator", () => {
  const amount = PROPS[1];
  const status = PROPS[4];
  it("resets the condition when the column changes", () => {
    expect(withProperty({ propertyId: "amount00", operator: "gt", value: 3 }, status)).toEqual({
      propertyId: "status00",
      operator: "is",
    });
    const same = { propertyId: "amount00", operator: "gt" as const, value: 3 };
    expect(withProperty(same, amount)).toBe(same);
  });
  it("keeps the value between operators of the same kind and drops it otherwise", () => {
    expect(withOperator({ propertyId: "amount00", operator: "gt", value: 3 }, amount, "lte")).toEqual({
      propertyId: "amount00",
      operator: "lte",
      value: 3,
    });
    expect(withOperator({ propertyId: "amount00", operator: "gt", value: 3 }, amount, "isEmpty")).toEqual({
      propertyId: "amount00",
      operator: "isEmpty",
    });
    expect(withOperator({ propertyId: "status00", operator: "is", value: "aaaaaaa1" }, status, "anyOf")).toEqual({
      propertyId: "status00",
      operator: "anyOf",
    });
  });
});

describe("updateGroupAt", () => {
  it("updates the root or a nested group by path", () => {
    const root: FilterGroup = { op: "and", conditions: [{ op: "or", conditions: [] }] };
    expect(updateGroupAt(root, [], (g) => ({ ...g, op: "or" })).op).toBe("or");
    const next = updateGroupAt(root, [0], (g) => ({ ...g, op: "and" }));
    expect((next.conditions[0] as FilterGroup).op).toBe("and");
    expect(updateGroupAt(root, [5], (g) => ({ ...g, op: "and" }))).toBe(root);
  });
});

describe("option ids and names", () => {
  it("makes ids that match the contract", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const id = newOptionId();
      expect(id).toMatch(/^[a-z0-9]{8}$/);
      seen.add(id);
    }
    expect(seen.size).toBeGreaterThan(495);
  });
  it("compares names ignoring case and spacing", () => {
    expect(normalizeName("  My   Column ")).toBe("my column");
    expect(isNameTaken("name", ["Name", "Due"])).toBe(true);
    expect(isNameTaken("  NAME ", ["Name"])).toBe(true);
    expect(isNameTaken("Due  date", ["due date"])).toBe(true);
    expect(isNameTaken("Other", ["Name"])).toBe(false);
    expect(isNameTaken("", ["Name"])).toBe(false);
    expect(isNameTaken("name", ["Name"], "Name")).toBe(false);
  });
  it("moves items one step at a time", () => {
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], 2, -1)).toEqual([1, 3, 2]);
    const a = [1, 2];
    expect(moveItem(a, 0, -1)).toBe(a);
    expect(moveItem(a, 1, 1)).toBe(a);
  });
  it("keeps test fixtures sane", () => {
    expect(OPTIONS).toHaveLength(3);
    expect(prop("x", "X", "text").isPrimary).toBe(false);
  });
});
