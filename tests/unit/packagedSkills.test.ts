import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  appendPackagedSkillsToMarketplace,
  buildPackagedSkillStatusEntry,
  getPackagedSkillBySkillKey,
  listPackagedSkills,
} from "@/lib/skills/catalog";
import type { SkillStatusEntry } from "@/lib/skills/types";
import { resolveSkillMarketplaceMetadata } from "@/lib/skills/marketplace";
import { readPackagedSkillFiles } from "@/lib/skills/packaged";

const resolveAssetDir = (packageId: string) => path.join(process.cwd(), "assets/skills", packageId);
const normalizeLineEndings = (value: string) => value.replace(/\r\n/g, "\n");

describe("packaged skills", () => {
  it("keeps packaged skill files synchronized with the asset source files", () => {
    for (const packagedSkill of listPackagedSkills()) {
      const assetDir = resolveAssetDir(packagedSkill.packageId);
      const expectedFiles = readdirSync(assetDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();
      const packagedFiles = readPackagedSkillFiles(packagedSkill.packageId);
      const packagedRelativePaths = packagedFiles.map((file) => file.relativePath).sort();

      expect(packagedRelativePaths).toEqual(expectedFiles);

      for (const file of packagedFiles) {
        const assetContent = readFileSync(path.join(assetDir, file.relativePath), "utf8");
        expect(normalizeLineEndings(file.content)).toBe(normalizeLineEndings(assetContent));
      }
    }
  });

  it("exposes creator attribution and hides fake popularity stats for packaged skills", () => {
    for (const packagedSkill of listPackagedSkills()) {
      expect(packagedSkill.creatorName).toBeTruthy();
      expect(packagedSkill.creatorUrl).toBeTruthy();

      const metadata = resolveSkillMarketplaceMetadata(buildPackagedSkillStatusEntry(packagedSkill));

      expect(metadata.poweredByName).toBe(packagedSkill.creatorName);
      expect(metadata.poweredByUrl).toBe(packagedSkill.creatorUrl);
      expect(metadata.hideStats).toBe(true);
    }
  });

  it("appendPackagedSkillsToMarketplace tolerates nameless/partial adapter entries without throwing", () => {
    const asEntry = (value: unknown): SkillStatusEntry =>
      value as SkillStatusEntry;
    const partials = [
      // OpenCode/demo-adapter shape: no skillKey/source/missing at all.
      asEntry({ name: "review", status: "installed", version: "1.2.0" }),
      // Title-only and id-only fallbacks.
      asEntry({ title: "titled-skill" }),
      asEntry({ id: "by-id-skill" }),
      // No name/title/id/skillKey anywhere: skipped, never trimmed.
      asEntry({}),
      asEntry({ name: "   ", skillKey: undefined }),
      asEntry(undefined),
    ];

    let result: SkillStatusEntry[] = [];
    expect(() => {
      result = appendPackagedSkillsToMarketplace(partials);
    }).not.toThrow();

    const byKey = new Map(result.map((skill) => [skill.skillKey, skill]));
    expect(byKey.get("review")).toMatchObject({
      name: "review",
      skillKey: "review",
      description: "",
      source: "",
      baseDir: "",
      eligible: true,
    });
    expect(byKey.get("review")?.missing).toEqual({
      bins: [],
      anyBins: [],
      env: [],
      config: [],
      os: [],
    });
    expect(byKey.get("review")?.install).toEqual([]);
    expect(byKey.get("titled-skill")?.name).toBe("titled-skill");
    expect(byKey.get("by-id-skill")?.name).toBe("by-id-skill");
    expect(byKey.has("")).toBe(false);
    // Packaged additions still prepend when absent.
    for (const packaged of listPackagedSkills()) {
      expect(byKey.has(packaged.skillKey)).toBe(true);
    }
    expect(getPackagedSkillBySkillKey(undefined)).toBeNull();
    expect(getPackagedSkillBySkillKey("  ")).toBeNull();
  });

  it("appendPackagedSkillsToMarketplace suppresses the packaged twin of a present skillKey", () => {
    const present = {
      name: "todo",
      skillKey: "todo-board",
      description: "",
      source: "hermes-workspace",
      bundled: false,
      filePath: "",
      baseDir: "/tmp/todo-board",
      always: false,
      disabled: false,
      blockedByAllowlist: false,
      eligible: true,
      requirements: { bins: [], anyBins: [], env: [], config: [], os: [] },
      missing: { bins: [], anyBins: [], env: [], config: [], os: [] },
      configChecks: [],
      install: [],
    } satisfies SkillStatusEntry;
    const result = appendPackagedSkillsToMarketplace([present]);
    expect(result.filter((skill) => skill.skillKey === "todo-board")).toHaveLength(1);
    expect(result[result.length - 1]).toMatchObject({ skillKey: "todo-board", name: "todo" });
  });
});
