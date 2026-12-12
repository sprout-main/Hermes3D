import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  OFFICE_DEPARTMENT_BY_ID,
  type DepartmentId,
} from "@/lib/office/departments";

const AGENTS_ROOT = join(process.cwd(), ".opencode", "agents");

const DEPARTMENTS = [
  { department: "strategy", lead: "product-manager", members: ["roadmap-analyst"] },
  { department: "architecture", lead: "architect", members: ["platform-engineer"] },
  { department: "agents", lead: "agent-architect", members: ["gateway-engineer"] },
  {
    department: "experience",
    lead: "experience-lead",
    members: ["threejs-engineer", "pixel-office-engineer"],
  },
  {
    department: "verification",
    lead: "qa-lead",
    members: ["code-reviewer", "test-engineer"],
  },
] as const;

interface FirmEntry {
  department: DepartmentId;
  kind: "lead" | "member";
  stem: string;
  agentId: string;
  relPath: string;
  members: string[];
}

const ENTRIES: FirmEntry[] = DEPARTMENTS.flatMap((dept) => [
  {
    department: dept.department,
    kind: "lead" as const,
    stem: dept.lead,
    agentId: dept.department + "/" + dept.lead,
    relPath: dept.department + "/" + dept.lead + ".md",
    members: dept.members.map((member) => dept.department + "/" + member),
  },
  ...dept.members.map(
    (member): FirmEntry => ({
      department: dept.department,
      kind: "member",
      stem: member,
      agentId: dept.department + "/" + member,
      relPath: dept.department + "/" + member + ".md",
      members: [],
    }),
  ),
]);

const SECTIONS = [
  "Department Charter",
  "Member Rules",
  "Authority",
  "Reporting",
  "Spawn Protocol",
];

const READ_ENV_DENY = '{ action: "read", resource: "**/.env*", effect: deny }';
const READ_ENV_EXAMPLE_ALLOW =
  '{ action: "read", resource: "**/.env.example", effect: allow }';

function listMarkdownFiles(dir: string, prefix: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.isDirectory()) {
      out.push(...listMarkdownFiles(join(dir, entry.name), rel));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(rel);
    }
  }
  return out.sort();
}

function splitFrontmatter(content: string): { frontmatter: string; body: string } {
  const lines = content.split(/\r?\n/);
  expect(lines[0]).toBe("---");
  const end = lines.indexOf("---", 1);
  expect(end).toBeGreaterThan(0);
  return {
    frontmatter: lines.slice(1, end).join("\n"),
    body: lines.slice(end + 1).join("\n"),
  };
}

function modeOf(frontmatter: string): string | undefined {
  const line = frontmatter
    .split("\n")
    .find((candidate) => candidate.startsWith("mode:"));
  return line ? line.slice("mode:".length).trim() : undefined;
}

interface SubagentPermission {
  resource: string;
  effect: string;
}

// Parse subagent permissions from the frontmatter only, in file order.
// Supports flow-map entries (- { action: "subagent", resource: "x", effect: allow })
// and block entries (- action: "subagent" followed by resource:/effect: lines).
function parseSubagentPermissions(frontmatter: string): SubagentPermission[] {
  const entries: SubagentPermission[] = [];
  let block: { resource?: string; effect?: string } | null = null;
  const flushBlock = () => {
    if (block?.resource !== undefined && block?.effect !== undefined) {
      entries.push({ resource: block.resource, effect: block.effect });
    }
    block = null;
  };
  for (const line of frontmatter.split("\n")) {
    const trimmed = line.trim();
    const isEntryLine = trimmed.startsWith("- ") || trimmed.startsWith("-{");
    if (block && isEntryLine) flushBlock();
    if (
      /^-\s*\{\s*action:\s*["']?subagent["']?(\s|,|$)/.test(trimmed)
    ) {
      const resource = trimmed.match(/resource:\s*["']([^"']*)["']/)?.[1];
      const effect = trimmed.match(/effect:\s*["']?([A-Za-z]+)["']?/)?.[1];
      if (resource !== undefined && effect !== undefined) {
        entries.push({ resource, effect });
      }
      continue;
    }
    if (/^-\s+action:\s*["']?subagent["']?\s*,?$/.test(trimmed)) {
      block = {};
      continue;
    }
    if (block) {
      const resource = trimmed.match(
        /^resource:\s*["']?([^"',]*)["']?,?$/
      )?.[1];
      const effect = trimmed.match(/^effect:\s*["']?([A-Za-z]+)["']?,?$/)?.[1];
      if (resource !== undefined) block.resource = resource;
      if (effect !== undefined) block.effect = effect;
    }
  }
  flushBlock();
  return entries;
}

describe("firm agent files (.opencode/agents)", () => {
  it("discovers exactly the 12 firm agent files", () => {
    expect(ENTRIES).toHaveLength(12);
    expect(listMarkdownFiles(AGENTS_ROOT, "")).toEqual(
      ENTRIES.map((entry) => entry.relPath).sort(),
    );
  });

  ENTRIES.forEach((entry) => {
    it(entry.relPath + " declares mode and subagent permissions for its kind", () => {
      const content = readFileSync(
        join(AGENTS_ROOT, entry.department, entry.stem + ".md"),
        "utf8",
      );
      const { frontmatter } = splitFrontmatter(content);
      expect(modeOf(frontmatter)).toBe(entry.kind === "lead" ? "all" : "subagent");
      const permissions = parseSubagentPermissions(frontmatter);
      if (entry.kind === "lead") {
        const allows = permissions
          .filter((permission) => permission.effect === "allow")
          .map((permission) => permission.resource);
        expect(
          [...allows].sort(),
          entry.relPath + " subagent allow set must equal its department members",
        ).toEqual([...entry.members].sort());
        const denyStarIndex = permissions.findIndex(
          (permission) => permission.resource === "*" && permission.effect === "deny",
        );
        const firstAllowIndex = permissions.findIndex(
          (permission) => permission.effect === "allow",
        );
        expect(
          denyStarIndex,
          entry.relPath + " must deny subagent * before the first allow",
        ).toBeGreaterThan(-1);
        expect(firstAllowIndex).toBeGreaterThan(-1);
        expect(denyStarIndex).toBeLessThan(firstAllowIndex);
      } else {
        expect(
          permissions.filter((permission) => permission.effect === "allow"),
          entry.relPath + " member must have zero subagent allows",
        ).toEqual([]);
        expect(
          permissions.some(
            (permission) => permission.resource === "*" && permission.effect === "deny",
          ),
          entry.relPath + " member must deny subagent *",
        ).toBe(true);
        expect(
          permissions.every((permission) => permission.effect === "deny"),
          entry.relPath + " member subagent entries must all be deny",
        ).toBe(true);
      }
    });

    it(entry.relPath + " has the required body sections", () => {
      const content = readFileSync(
        join(AGENTS_ROOT, entry.department, entry.stem + ".md"),
        "utf8",
      );
      const { body } = splitFrontmatter(content);
      const headings = body
        .split("\n")
        .filter((line) => /^#{1,6}\s+/.test(line));
      for (const section of SECTIONS) {
        expect(
          headings.some((heading) =>
            heading.toLowerCase().includes(section.toLowerCase()),
          ),
          entry.relPath + " must have a heading containing: " + section,
        ).toBe(true);
      }
    });

    it(entry.relPath + " contains its OFFICE_DEPARTMENTS charter verbatim", () => {
      const content = readFileSync(
        join(AGENTS_ROOT, entry.department, entry.stem + ".md"),
        "utf8",
      );
      const charter = OFFICE_DEPARTMENT_BY_ID[entry.department].charter;
      expect(
        content,
        entry.relPath + " must contain charter verbatim: " + charter,
      ).toContain(charter);
    });

    it(entry.relPath + " denies reading .env before allowing .env.example", () => {
      const content = readFileSync(
        join(AGENTS_ROOT, entry.department, entry.stem + ".md"),
        "utf8",
      );
      const { frontmatter } = splitFrontmatter(content);
      const denyIndex = frontmatter.indexOf(READ_ENV_DENY);
      const allowIndex = frontmatter.indexOf(READ_ENV_EXAMPLE_ALLOW);
      expect(denyIndex).toBeGreaterThan(-1);
      expect(allowIndex).toBeGreaterThan(denyIndex);
    });
  });
});
