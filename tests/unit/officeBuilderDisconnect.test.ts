// @vitest-environment node

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");

const readSource = (relativePath: string) =>
  readFileSync(resolve(REPO_ROOT, relativePath), "utf8");

// No AST parser is wired into the unit tests, so import specifiers are
// extracted with regexes scoped to import statements rather than raw
// substring search over the whole file: static `from "spec"` (including
// `import type` / re-exports and multiline braces), side-effect
// `import "spec"`, dynamic `import("spec")` (incl. template literals),
// and `require("spec")`. A plain string mentioning the path outside an
// import is therefore not flagged, while every import form is.
const getImportSpecifiers = (source: string): string[] => {
  const specifiers = new Set<string>();
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["'\x60]([^"'\x60]+)["'\x60]\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.add(match[1]);
    }
  }
  return [...specifiers];
};

const isOfficeStoreSpecifier = (specifier: string): boolean => {
  const normalized = specifier
    .replace(/\\/g, "/")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.(?:ts|tsx|js|jsx|mjs|cjs)$/i, "")
    .replace(/\/index$/, "");
  // Anchored at the end so office/storefront, office/standup/store and
  // agents/state/store do not match. The (?:^|\/)office\/store$ tail
  // covers "@/lib/office/store", relative paths at any depth ending in
  // office/store (e.g. "../lib/office/store", "../../lib/office/store"),
  // and the bare "office/store" form used by dynamic imports.
  return /(?:^|\/)office\/store$/.test(normalized);
};

const getOfficeStoreSpecifiers = (source: string): string[] =>
  getImportSpecifiers(source).filter(isOfficeStoreSpecifier);

const importsGetPublishedOfficeMapFromStore = (source: string): boolean => {
  const namedImport =
    /\bimport\s+(?:type\s+)?\{[^}]*\bgetPublishedOfficeMap\b[^}]*\}\s+from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(namedImport)) {
    if (match[1] && isOfficeStoreSpecifier(match[1])) return true;
  }
  return false;
};

// Characterization / tripwire test for the office-builder disconnect.
// The published builder map API exists server-side and is consumed by the
// builder page and the office API route, but the live /office screen
// (OfficeScreen) does not consume it today. When the builder map is wired
// into /office, this test MUST be updated to assert consumption instead --
// a failure here is the intended signal, not a regression.
// See docs/office-builder-decision.md.
describe("office builder disconnect (characterization)", () => {
  it("publishes a builder map via getPublishedOfficeMap in the office store", () => {
    const store = readSource("src/lib/office/store.ts");
    expect(store).toMatch(/export\s+const\s+getPublishedOfficeMap\b/);
  });

  it("builder page consumes the published map (positive control)", () => {
    const builderPage = readSource("src/app/office/builder/page.tsx");
    expect(getOfficeStoreSpecifiers(builderPage)).toContain(
      "@/lib/office/store",
    );
    expect(importsGetPublishedOfficeMapFromStore(builderPage)).toBe(true);
    expect(builderPage).toMatch(/\bgetPublishedOfficeMap\s*\(/);
  });

  it("OfficeScreen (/office) does not import the office store in any form", () => {
    const officeScreen = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    expect(getOfficeStoreSpecifiers(officeScreen)).toEqual([]);
    expect(officeScreen).not.toMatch(/\bgetPublishedOfficeMap\b/);
  });

  it("extractor flags every office/store import form", () => {
    const forms = [
      'import { getPublishedOfficeMap } from "@/lib/office/store";',
      'import { listOfficesForWorkspace } from "../lib/office/store";',
      'import { listOfficesForWorkspace } from "../../lib/office/store";',
      'import { listOfficesForWorkspace } from "../../../lib/office/store";',
      'import type { OfficeRecord } from "@/lib/office/store";',
      'import "@/lib/office/store";',
      'export { getPublishedOfficeMap } from "@/lib/office/store";',
      'const m = await import("@/lib/office/store");',
      'const m = await import("../../lib/office/store");',
      'const m = await import("office/store");',
      "const m = await import('../../lib/office/store');",
      'const m = await import(`../../lib/office/store`);',
      'const s = require("../../lib/office/store");',
      'import {\n  getPublishedOfficeMap,\n} from "@/lib/office/store";',
      'import { getPublishedOfficeMap } from "@/lib/office/store.ts";',
    ];
    for (const source of forms) {
      expect(getOfficeStoreSpecifiers(source)).not.toEqual([]);
      expect(isOfficeStoreSpecifier(getOfficeStoreSpecifiers(source)[0])).toBe(
        true,
      );
    }
  });

  it("extractor does not flag non-store imports or plain path strings", () => {
    const nonForms = [
      'import { normalizeOfficeMap } from "@/lib/office/schema";',
      'import { useAgentStore } from "@/features/agents/state/store";',
      'import { x } from "@/lib/office/standup/store";',
      'import { x } from "@/lib/office/storefront";',
      'import { desks } from "@/lib/office/desks";',
      'const label = "@/lib/office/store";',
    ];
    for (const source of nonForms) {
      expect(getOfficeStoreSpecifiers(source)).toEqual([]);
    }
  });
});