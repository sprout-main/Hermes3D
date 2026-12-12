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

// Builder wiring test (tripwire retired, Sprint 3 -- see
// docs/adr-builder-wiring.md). The published builder map was previously
// disconnected from the live /office screen; OfficeScreen now consumes it
// client-side via GET /api/office (publishedMap field, workspace "default",
// the same shape the builder page resolves server-side) through the
// extractPublishedDeskAssignments/resolveBuilderDeskAssignments helpers,
// with settings desk assignments as fallback. OfficeScreen still must not
// import the server office store directly -- consumption is via the API.
// See docs/office-builder-decision.md.
describe("office builder wiring (published map consumed by /office)", () => {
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

  it("OfficeScreen (/office) consumes publishedMap via the API + mapping helpers", () => {
    const officeScreen = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    // Same workspace/publishedMap shape the builder page resolves
    // server-side, fetched client-side (no direct store import, below).
    expect(officeScreen).toContain("/api/office?workspaceId=default");
    expect(officeScreen).toContain("publishedMap");
    expect(getImportSpecifiers(officeScreen)).toContain(
      "@/lib/office/builderDeskMapping",
    );
    expect(officeScreen).toMatch(/\bextractPublishedDeskAssignments\s*\(/);
    expect(officeScreen).toMatch(/\bresolveBuilderDeskAssignments\s*\(/);
    // CR3-05: available desks prefer the renderer true desk universe
    // (materializeDefaults desk_cubicle uids, the same defaults
    // RetroOffice3D materializes) unioned with settings deskAssignment
    // keys, EXCLUDING desks held in settings by agents NOT in the
    // builder mapping -- so resolution never takes an unmapped holder's
    // desk and the merge never drops one. Mapped agents' own settings
    // desks stay free (they are in the mapping).
    expect(officeScreen).toContain("materializeDefaults");
    expect(officeScreen).toContain("DEFAULT_OFFICE_DESK_UIDS");
    expect(officeScreen).toContain("Object.keys(deskAssignmentByDeskUid)");
    expect(officeScreen).toContain("mappedPublishedAgentIds");
    expect(officeScreen).toContain(
      "mappedPublishedAgentIds.has(holderAgentId)",
    );
    expect(officeScreen).toContain("availableDeskIds");
    expect(officeScreen).toContain("effectiveDeskAssignmentByDeskUid");
    expect(officeScreen).toContain(
      "deskAssignmentByDeskUid={effectiveDeskAssignmentByDeskUid}",
    );
    // Builder-wins merge: mapped agents' old settings entries are removed,
    // unmapped agents keep settings, and no mapping falls back to settings.
    // Current same-ref fallback (post department-seating merge): when no
    // department desk was filled, an empty builder mapping returns the
    // settings map itself; otherwise the merged/withDepartments map.
    expect(officeScreen).toContain("mappedAgentIds.has(agentId)");
    expect(officeScreen).toContain(
      "mappedAgentIds.size === 0 ? deskAssignmentByDeskUid : merged",
    );
    expect(officeScreen).toContain("if (!filledDepartmentDesk)");
    expect(officeScreen).toContain("return withDepartments");
  });

  it("excludes department-cluster desks from the builder available universe (CR4-03)", () => {
    const officeScreen = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    const furnitureDefaults = readSource(
      "src/features/retro-office/core/furnitureDefaults.ts",
    );
    expect(furnitureDefaults).toContain(
      "export const OFFICE_DEPARTMENT_DESK_ID_PREFIX",
    );
    expect(officeScreen).toContain("OFFICE_DEPARTMENT_DESK_ID_PREFIX");
    expect(officeScreen).toMatch(
      /deskUid\.startsWith\(OFFICE_DEPARTMENT_DESK_ID_PREFIX\)/,
    );
    // Exclusion lives in the availableDeskIds filter, while the later
    // department fill still consumes the dept-* desks.
    expect(officeScreen).toContain("availableDeskIds");
    expect(officeScreen).toContain("OFFICE_DEPARTMENT_DESK_IDS[departmentId]");
  });

  it("published-map fetch runs on mount, window focus, and retries after failure (CR3-10)", () => {
    const officeScreen = readSource(
      "src/features/office/screens/OfficeScreen.tsx",
    );
    // Extracted fetch fn + failure flag (fallback stays settings).
    expect(officeScreen).toContain("fetchPublishedDeskAssignments");
    expect(officeScreen).toContain("publishedDeskFetchFailed");
    expect(officeScreen).toContain("setPublishedDeskFetchFailed(true)");
    expect(officeScreen).toContain("setPublishedDeskFetchFailed(false)");
    // Mount call.
    expect(officeScreen).toContain("void fetchPublishedDeskAssignments();");
    // Focus refetch with listener cleanup.
    expect(officeScreen).toContain(
      'window.addEventListener("focus", handlePublishedDeskFocus)',
    );
    expect(officeScreen).toContain(
      'window.removeEventListener("focus", handlePublishedDeskFocus)',
    );
    // Retry keyed on the failure flag.
    expect(officeScreen).toContain("publishedDeskFetchFailed");
    expect(officeScreen).toContain(
      "[fetchPublishedDeskAssignments, publishedDeskFetchFailed]",
    );
  });

  it("OfficeScreen (/office) still does not import the office store in any form", () => {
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