// BoswellOS databases (AGPL-3.0).
// The databases feature is our own code. No file outside src/ee may import
// from the Docmost Enterprise base folder (`@/ee/base`).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("licence boundary", () => {
  it("has no import of @/ee/base outside src/ee", () => {
    const eeRoot = join(SRC, "ee") + sep;
    const pattern = /(from\s+|import\s*\(|import\s+|require\s*\(|vi\.mock\s*\()\s*["'`](@\/ee\/base|(\.\.?\/)+[./]*ee\/base)/;
    const offenders = walk(SRC)
      .filter((f) => !f.startsWith(eeRoot) && !f.endsWith("no-ee-base-imports.test.ts"))
      .filter((f) => pattern.test(readFileSync(f, "utf8")))
      .map((f) => relative(SRC, f));
    expect(offenders).toEqual([]);
  });
});
