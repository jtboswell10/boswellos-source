// BoswellOS page templates (AGPL-3.0).
// Templates are our own code. Nothing in this folder, and none of the entry
// points that open it, may import from an Enterprise folder.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");
const importsEe = /(from\s+|import\s*\(|import\s+|require\s*\(|vi\.mock\s*\()\s*["'`](@\/ee\/|(\.\.?\/)+[./]*ee\/)/;

const entryPoints = [
  "App.tsx",
  "components/layouts/global/global-sidebar.tsx",
  "features/space/components/sidebar/space-sidebar.tsx",
  "features/editor/components/empty-page/empty-page-get-started.tsx",
  "features/page/tree/components/space-tree-row.tsx",
  "features/page/tree/components/space-tree-node-menu.tsx",
  "features/page/tree/hooks/use-tree-mutation.ts",
  "pages/settings/workspace/workspace-settings.tsx",
];

describe("licence boundary for templates", () => {
  it("has no ee import in the templates folder", () => {
    const offenders = readdirSync(__dirname)
      .filter((f) => /\.(ts|tsx)$/.test(f) && f !== "no-ee-imports.test.ts")
      .filter((f) => importsEe.test(readFileSync(join(__dirname, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("no longer reaches for the paid template pages, picker or setting", () => {
    const paid = /@\/ee\/(template|security\/components\/allow-member-templates)|Feature\.TEMPLATES/;
    const offenders = entryPoints.filter((f) => paid.test(readFileSync(join(SRC, f), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("starts every file in this folder with the BoswellOS header", () => {
    const missing = readdirSync(__dirname)
      .filter((f) => /\.(ts|tsx|css)$/.test(f))
      .filter((f) => !/^(\/\/|\/\*) BoswellOS page templates \(AGPL-3\.0\)\.?/.test(readFileSync(join(__dirname, f), "utf8")));
    expect(missing).toEqual([]);
  });
});
