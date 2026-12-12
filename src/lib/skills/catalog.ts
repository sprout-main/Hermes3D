import type {
  RemovableSkillSource,
  SkillStatusEntry,
} from "@/lib/skills/types";

export type PackagedSkillId = "soundhermes" | "task-manager" | "todo-board";

export type PackagedSkillDefinition = {
  packageId: PackagedSkillId;
  skillKey: string;
  name: string;
  description: string;
  installSource: RemovableSkillSource;
  creatorName?: string;
  creatorUrl?: string;
};

const EMPTY_REQUIREMENTS = {
  bins: [],
  anyBins: [],
  env: [],
  config: [],
  os: [],
};

const PACKAGED_SKILLS: PackagedSkillDefinition[] = [
  {
    packageId: "todo-board",
    skillKey: "todo-board",
    name: "todo",
    description: "Maintain a shared workspace TODO list with blocked tasks.",
    installSource: "hermes-workspace",
    creatorName: "iamlukethedev",
    creatorUrl: "http://x.com/iamlukethedev/",
  },
  {
    packageId: "task-manager",
    skillKey: "task-manager",
    name: "task-manager",
    description:
      "Capture actionable requests as persistent tasks and keep a shared Kanban task store in sync.",
    installSource: "hermes-workspace",
    creatorName: "iamlukethedev",
    creatorUrl: "https://github.com/iamlukethedev",
  },
  {
    packageId: "soundhermes",
    skillKey: "soundhermes",
    name: "soundhermes",
    description: "Control Spotify playback, search music, and return shareable music links.",
    installSource: "hermes-workspace",
    creatorName: "iamlukethedev",
    creatorUrl: "https://github.com/iamlukethedev",
  },
];

export const listPackagedSkills = (): PackagedSkillDefinition[] => [
  ...PACKAGED_SKILLS,
];

export const getPackagedSkillById = (
  packageId: string,
): PackagedSkillDefinition | null =>
  PACKAGED_SKILLS.find((skill) => skill.packageId === packageId) ?? null;

export const getPackagedSkillBySkillKey = (
  skillKey: string | null | undefined,
): PackagedSkillDefinition | null => {
  const normalized = typeof skillKey === "string" ? skillKey.trim() : "";
  if (!normalized) {
    return null;
  }
  return PACKAGED_SKILLS.find((skill) => skill.skillKey === normalized) ?? null;
};

export const buildPackagedSkillStatusEntry = (
  skill: PackagedSkillDefinition,
): SkillStatusEntry => ({
  name: skill.name,
  description: skill.description,
  source: "hermes-extra",
  bundled: false,
  filePath: "",
  baseDir: "",
  skillKey: skill.skillKey,
  always: false,
  disabled: false,
  blockedByAllowlist: false,
  eligible: false,
  requirements: { ...EMPTY_REQUIREMENTS },
  missing: { ...EMPTY_REQUIREMENTS },
  configChecks: [],
  install: [],
});

const trimmedStringOrEmpty = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const normalizeRequirementSet = (
  value: unknown,
): SkillStatusEntry["requirements"] => {
  const record =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const list = (field: string): string[] =>
    Array.isArray(record[field])
      ? record[field].filter((entry): entry is string => typeof entry === "string")
      : [];
  return {
    bins: list("bins"),
    anyBins: list("anyBins"),
    env: list("env"),
    config: list("config"),
    os: list("os"),
  };
};

// Runtime entries from the demo/OpenCode adapters are partial
// ({ name, status, version? } with no skillKey/source/missing), so
// normalize defensively: derive name/skillKey from
// name -> title -> id -> skillKey, skip entries with none of them,
// and fill the fields downstream marketplace code trims/reads.
const normalizeSkillStatusEntry = (
  skill: SkillStatusEntry,
): SkillStatusEntry | null => {
  if (!skill || typeof skill !== "object") {
    return null;
  }
  const raw = skill as SkillStatusEntry & {
    title?: unknown;
    id?: unknown;
    status?: unknown;
  };
  const name =
    trimmedStringOrEmpty(raw.name) ||
    trimmedStringOrEmpty(raw.title) ||
    trimmedStringOrEmpty(raw.id) ||
    trimmedStringOrEmpty(raw.skillKey);
  const skillKey =
    trimmedStringOrEmpty(raw.skillKey) ||
    trimmedStringOrEmpty(raw.name) ||
    trimmedStringOrEmpty(raw.title) ||
    trimmedStringOrEmpty(raw.id);
  if (!name || !skillKey) {
    return null;
  }
  const stringOrEmpty = (value: unknown): string =>
    typeof value === "string" ? value : "";
  const booleanOr = (value: unknown, fallback: boolean): boolean =>
    typeof value === "boolean" ? value : fallback;
  return {
    ...raw,
    name,
    skillKey,
    description: stringOrEmpty(raw.description),
    source: stringOrEmpty(raw.source),
    bundled: booleanOr(raw.bundled, false),
    filePath: stringOrEmpty(raw.filePath),
    baseDir: stringOrEmpty(raw.baseDir),
    always: booleanOr(raw.always, false),
    disabled: booleanOr(raw.disabled, false),
    blockedByAllowlist: booleanOr(raw.blockedByAllowlist, false),
    eligible: booleanOr(raw.eligible, raw.status === "installed"),
    requirements: normalizeRequirementSet(raw.requirements),
    missing: normalizeRequirementSet(raw.missing),
    configChecks: Array.isArray(raw.configChecks)
      ? raw.configChecks.filter(
          (check) =>
            check &&
            typeof check === "object" &&
            typeof check.path === "string" &&
            typeof check.satisfied === "boolean",
        )
      : [],
    install: Array.isArray(raw.install) ? raw.install : [],
  };
};

export const appendPackagedSkillsToMarketplace = (
  skills: SkillStatusEntry[],
): SkillStatusEntry[] => {
  const normalizedSkills = (Array.isArray(skills) ? skills : [])
    .map(normalizeSkillStatusEntry)
    .filter((skill): skill is SkillStatusEntry => skill !== null);
  const presentKeys = new Set(
    normalizedSkills.map((skill) => skill.skillKey.trim()),
  );
  const additions = PACKAGED_SKILLS.filter(
    (skill) => !presentKeys.has(skill.skillKey),
  ).map(buildPackagedSkillStatusEntry);
  if (additions.length === 0) {
    return normalizedSkills;
  }
  return [...additions, ...normalizedSkills];
};
