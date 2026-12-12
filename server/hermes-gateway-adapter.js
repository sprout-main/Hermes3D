"use strict";

/**
 * Hermes Gateway Adapter — with multi-agent orchestration
 *
 * The main Hermes agent acts as an orchestrator and can:
 *   - spawn_agent(name, role, instructions, wipe, continuity, boundaries)
 *   - delegate_task(agent_id, message)
 *   - list_team()
 *   - configure_agent(agent_id, ...)
 *   - dismiss_agent(agent_id)
 *
 * Sub-agents appear as 3D characters in the office, each with their own
 * conversation history, system prompt, and settings.
 *
 * Environment variables:
 *   HERMES_API_URL        Hermes HTTP API base URL   (default: http://localhost:8642)
 *   HERMES_API_KEY        Bearer token for Hermes     (default: empty)
 *   HERMES_ADAPTER_PORT   WebSocket port              (default: 18789)
 *   HERMES_MODEL          Model identifier            (default: hermes)
 *   HERMES_AGENT_NAME     Display name in Hermes3D UI   (default: Hermes)
 */

const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

function loadDotenvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;
    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function loadRuntimeEnv() {
  const cwd = process.cwd();
  loadDotenvFile(path.join(cwd, ".env.local"));
  loadDotenvFile(path.join(cwd, ".env"));
}

function readRuntimeConfigFromEnv() {
  return {
    HERMES_API_URL: (process.env.HERMES_API_URL || "http://localhost:8642").replace(/\/$/, ""),
    HERMES_API_KEY: process.env.HERMES_API_KEY || "",
    ADAPTER_PORT: parseInt(process.env.HERMES_ADAPTER_PORT || "18789", 10),
    HERMES_MODEL: process.env.HERMES_MODEL || "hermes",
    HERMES_AGENT_NAME: process.env.HERMES_AGENT_NAME || "Hermes",
    HOME: process.env.HOME || "/tmp",
  };
}

// NOTE (CR-11): loadRuntimeEnv() is deliberately not called at module load,
// so requiring this module (e.g. from tests) has no .env-file side effect.
// It runs only via applyRuntimeEnv() on the startup path (startAdapter(),
// reached directly under the require.main guard below), which refreshes
// the mutable config captured here from the real process environment.
let {
  HERMES_API_URL,
  HERMES_API_KEY,
  ADAPTER_PORT,
  HERMES_MODEL,
  HERMES_AGENT_NAME,
  HOME,
} = readRuntimeConfigFromEnv();

const AGENT_ID = "hermes";
const MAIN_KEY = "main";
const MAIN_SESSION_KEY = `agent:${AGENT_ID}:${MAIN_KEY}`;
const MAX_TOOL_ROUNDS = 8;

// ---------------------------------------------------------------------------
// Orchestrator system prompt
// ---------------------------------------------------------------------------

let ORCHESTRATOR_SYSTEM_PROMPT = `You are ${HERMES_AGENT_NAME}, an AI orchestrator managing a team of sub-agents in a virtual 3D office.

You have tools to build and manage your team autonomously:

- **spawn_agent**: Create a new specialist agent with a name, role, instructions, and settings (wipe/continuity/boundaries).
- **delegate_task**: Send a task to a specific agent and receive their response.
- **list_team**: See all current team members and their IDs, names, and roles.
- **configure_agent**: Update an agent's name, role/title, instructions, or settings.
- **dismiss_agent**: Remove an agent from the team.
- **read_agent_context**: Read the recent conversation history of another agent to understand what they are currently working on, what they have already done, or what their status is. Use this for coordination — before delegating a task, check if the agent already has relevant context.

When given a goal:
1. Analyse what specialist roles are needed.
2. spawn_agent for each specialist.
3. delegate_task to assign work and coordinate.
4. Use read_agent_context to check what an agent has done or is doing before re-delegating.
5. Synthesise results into a final answer for the user.

Each spawned agent will appear as an animated character in the 3D office — walking when active, standing when idle.
Be concise in your responses to the user; do the heavy lifting via tool calls.`;

// ---------------------------------------------------------------------------
// Team management tools definition (OpenAI tool-calling format)
// ---------------------------------------------------------------------------

const TEAM_TOOLS = [
  {
    type: "function",
    function: {
      name: "spawn_agent",
      description: "Create a new sub-agent team member. Returns the agent's ID.",
      parameters: {
        type: "object",
        required: ["name", "role"],
        properties: {
          name: { type: "string", description: "Display name, e.g. 'Backend Dev'" },
          role: { type: "string", description: "Short role description, e.g. 'Python backend specialist'" },
          instructions: { type: "string", description: "System prompt / instructions for this agent" },
          wipe: { type: "boolean", description: "Clear history before each run (stateless). Default false." },
          continuity: { type: "boolean", description: "Maintain full conversation history. Default true." },
          boundaries: { type: "string", description: "Hard constraints on what this agent may do" },
          model: { type: "string", description: "Model to use. Defaults to hermes." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delegate_task",
      description: "Send a task or question to a specific team member and get their response.",
      parameters: {
        type: "object",
        required: ["agent_id", "message"],
        properties: {
          agent_id: { type: "string", description: "ID returned by spawn_agent" },
          message: { type: "string", description: "The task, question, or instructions to send" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_team",
      description: "List all current team members with their IDs, names, and roles.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "configure_agent",
      description: "Update an existing agent's name, role/title, instructions, or settings.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string" },
          name: { type: "string" },
          role: { type: "string", description: "Short role or title shown as subtitle below the agent name in the office (e.g. 'Marketing Chef', 'Code Reviewer')." },
          instructions: { type: "string" },
          wipe: { type: "boolean" },
          continuity: { type: "boolean" },
          boundaries: { type: "string" },
          model: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "dismiss_agent",
      description: "Remove an agent from the team.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_agent_context",
      description: "Read the recent conversation history of another agent to understand what they are working on, what they have already done, or what their current status is. Useful for coordination and avoiding duplicate work.",
      parameters: {
        type: "object",
        required: ["agent_id"],
        properties: {
          agent_id: { type: "string", description: "ID of the agent whose context you want to read" },
          last_n: { type: "number", description: "How many recent messages to return (default 10, max 40)" },
        },
      },
    },
  },
];

// File tools available to every agent, sandboxed to that agent's own workspace
// directory (the same folder its installed skills and profile files live in).
const FS_TOOLS = [
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a text file from your own workspace. Path is relative to your workspace root (e.g. 'config.json', 'kpi/dashboard.json').",
      parameters: {
        type: "object",
        required: ["path"],
        properties: {
          path: { type: "string", description: "File path relative to your workspace root." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a text file in your own workspace. Creates parent directories as needed. Path is relative to your workspace root.",
      parameters: {
        type: "object",
        required: ["path", "content"],
        properties: {
          path: { type: "string", description: "File path relative to your workspace root." },
          content: { type: "string", description: "Full file content to write (replaces any existing content)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_directory",
      description: "List files and subdirectories at a path in your own workspace. Omit path (or use '.') to list the workspace root.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path relative to your workspace root. Defaults to the root." },
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// In-memory state
// ---------------------------------------------------------------------------

/** @type {Map<string, Array<{role: string, content: string}>>} */
const conversationHistory = new Map();

/** @type {Map<string, {model?: string, thinkingLevel?: string}>} */
const sessionSettings = new Map();

/** @type {Map<string, string>} agentId/filename → content */
const agentFiles = new Map();

/** @type {Map<string, {runId: string, sessionKey: string, agentId: string, abort: () => void}>} runId → abort handle */
const activeRuns = new Map();

/** @type {Map<string, object>} jobId → CronJobSummary */
const cronJobs = new Map();

/**
 * @type {Map<string, {
 *   id: string, name: string, workspace: string,
 *   role?: string, systemPrompt?: string,
 *   settings: { wipe: boolean, continuity: boolean, model: string, boundaries?: string }
 * }>}
 */
const agentRegistry = new Map([
  [AGENT_ID, {
    id: AGENT_ID,
    name: HERMES_AGENT_NAME,
    workspace: `${HOME}/.hermes/workspace-hermes`,
    role: "Orchestrator",
    systemPrompt: ORCHESTRATOR_SYSTEM_PROMPT,
    settings: { wipe: false, continuity: true, model: HERMES_MODEL },
  }],
]);

// ---------------------------------------------------------------------------
// Agent system prompt assembly (PR45 equivalent, adapted)
// ---------------------------------------------------------------------------
// Deviation from PR45: no chat-language rule is appended (that PR defaulted
// to Bahasa Indonesia); this fork leaves language choice to the caller and
// only assembles profile files + COMPANY.md + workspace skills.

const PROFILE_FILE_ORDER = ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md", "TOOLS.md", "MEMORY.md"];
const MAX_SKILL_PROMPT_CHARS = 60000;

function realpathNearestExisting(targetPath) {
  let current = path.resolve(targetPath);
  const remainder = [];
  for (;;) {
    try {
      const realCurrent = fs.realpathSync(current);
      return remainder.length ? path.join(realCurrent, ...remainder) : realCurrent;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(targetPath);
      remainder.unshift(path.basename(current));
      current = parent;
    }
  }
}

function isPathWithinRealRoot(realRoot, realTarget) {
  return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
}

function hermesAllowlistRoot() {
  return path.join(HOME, ".hermes");
}

function mainHermesWorkspace() {
  return path.join(HOME, ".hermes", "workspace-hermes");
}

function sanitizeWorkspaceId(id) {
  const cleaned = String(id || "").replace(/[^A-Za-z0-9-_]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "agent";
}

function defaultWorkspaceForAgentId(agentId) {
  return path.join(HOME, ".hermes", `workspace-${sanitizeWorkspaceId(agentId)}`);
}

// Returns { ok:true, workspace } or { ok:false, error }.
// Workspace must realpath-resolve strictly under <HOME>/.hermes; the main
// agent's own workspace-hermes is the reserved exception (only for main).
function validateHermesWorkspace(workspace, options = {}) {
  const isMain = options.isMain === true;
  if (typeof workspace !== "string" || !workspace.trim()) {
    return { ok: false, error: "workspace is required" };
  }
  const resolved = path.resolve(workspace);
  const realRoot = realpathNearestExisting(hermesAllowlistRoot());
  const realTarget = realpathNearestExisting(resolved);
  if (!realTarget.startsWith(realRoot + path.sep)) {
    return { ok: false, error: `workspace must be under ${hermesAllowlistRoot()}: ${workspace}` };
  }
  const realMain = realpathNearestExisting(mainHermesWorkspace());
  if (realTarget === realMain && !isMain) {
    return { ok: false, error: "workspace-hermes is reserved for the main agent" };
  }
  return { ok: true, workspace: resolved };
}

function quarantineCorruptPersistenceFile(filePath, label) {
  let quarantinedTo = null;
  try {
    if (fs.existsSync(filePath)) {
      quarantinedTo = `${filePath}.corrupt-${Date.now()}`;
      fs.renameSync(filePath, quarantinedTo);
    }
  } catch (err) {
    console.warn(`[hermes-adapter] Could not quarantine corrupt ${label}:`, sanitizeErrorMessage(err));
  }
  return quarantinedTo;
}

function readTextFileSafe(filePath, maxChars, workspaceRoot) {
  try {
    if (!fs.existsSync(filePath)) return null;
    if (workspaceRoot) {
      const realRoot = realpathNearestExisting(workspaceRoot);
      const realTarget = realpathNearestExisting(filePath);
      if (!isPathWithinRealRoot(realRoot, realTarget)) return null;
    }
    const text = fs.readFileSync(filePath, "utf8");
    return maxChars && text.length > maxChars ? `${text.slice(0, maxChars)}\n…(truncated)` : text;
  } catch {
    return null;
  }
}

function readWorkspaceSkills(workspace) {
  if (!workspace) return [];
  const skillsDir = path.join(workspace, "skills");
  let entries = [];
  try {
    if (!fs.existsSync(skillsDir)) return [];
    entries = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {
    return [];
  }
  const skills = [];
  let budget = MAX_SKILL_PROMPT_CHARS;
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (budget <= 0) break;
    const text = readTextFileSafe(path.join(skillsDir, entry.name, "SKILL.md"), budget, workspace);
    if (!text) continue;
    budget -= text.length;
    skills.push({ name: entry.name, text });
  }
  return skills;
}

function buildAgentSystemPrompt(agentId) {
  const agent = agentRegistry.get(agentId);
  const sections = [];
  if (agent?.systemPrompt) sections.push(agent.systemPrompt);

  const PROFILE_PROMPT_BUDGET_CHARS = 60000;
  let profileBudget = PROFILE_PROMPT_BUDGET_CHARS;
  let profileTruncated = false;
  const profile = [];
  for (const name of PROFILE_FILE_ORDER) {
    const text = ((agentFiles.get(`${agentId}/${name}`) || "")).trim();
    if (!text) continue;
    if (profileBudget <= 0) { profileTruncated = true; break; }
    if (text.length > profileBudget) {
      profile.push({ name, text: text.slice(0, profileBudget) });
      profileTruncated = true;
      profileBudget = 0;
      break;
    }
    profile.push({ name, text });
    profileBudget -= text.length;
  }
  if (profile.length > 0) {
    let profileSection =
      "# Your profile\nThese files define who you are and how you work. Follow them.\n\n" +
      profile.map((f) => `## ${f.name}\n${f.text}`).join("\n\n");
    if (profileTruncated) {
      profileSection += `\n…(profile truncated to ${PROFILE_PROMPT_BUDGET_CHARS} characters)`;
    }
    sections.push(profileSection);
  }

  const company = agent?.workspace ? readTextFileSafe(path.join(agent.workspace, "COMPANY.md"), 20000, agent.workspace) : null;
  if (company) sections.push(`# COMPANY.md (governance — read-only)\n${company.trim()}`);

  const skills = readWorkspaceSkills(agent?.workspace);
  if (skills.length > 0) {
    sections.push(
      "# Installed skills\nUse a skill when its description or trigger matches the request.\n\n" +
      skills.map((s) => `## Skill: ${s.name}\n${s.text.trim()}`).join("\n\n"),
    );
  }

  if (agent?.workspace) {
    sections.push(
      "# File tools\nYou have read_file, write_file, and list_directory tools, sandboxed to your own " +
      "workspace (the same folder your installed skills live in). Use them to read and write the state " +
      "files your skills describe (config, KPI dashboards, reports, logs, etc.) instead of assuming they " +
      "don't exist or guessing at their contents. Paths are relative to your workspace root.",
    );
  }

  return sections.join("\n\n---\n\n");
}

// ---------------------------------------------------------------------------
// Orchestrator persona — build the main agent's base prompt from its saved
// IDENTITY/SOUL/AGENTS/USER/HEARTBEAT files when present (PR45 equivalent).
// ---------------------------------------------------------------------------

const ORCHESTRATOR_PERSONA_FILES = new Set(["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md", "HEARTBEAT.md"]);

const ORCHESTRATOR_TOOLS_BRIEFING = `
You have tools to build and manage your team autonomously:

- **spawn_agent**: Create a new specialist agent with a name, role, instructions, and settings (wipe/continuity/boundaries).
- **delegate_task**: Send a task to a specific agent and receive their response.
- **list_team**: See all current team members and their IDs, names, and roles.
- **configure_agent**: Update an agent's name, role/title, instructions, or settings.
- **dismiss_agent**: Remove an agent from the team.
- **read_agent_context**: Read the recent conversation history of another agent to understand what they are currently working on, what they have already done, or what their status is. Use this for coordination — before delegating a task, check if the agent already has relevant context.

Each spawned agent will appear as an animated character in the 3D office — walking when active, standing when idle.
Be concise in your responses to the user; do the heavy lifting via tool calls.`;

function buildOrchestratorSystemPrompt() {
  const sections = [];
  for (const name of ORCHESTRATOR_PERSONA_FILES) {
    const content = agentFiles.get(`${AGENT_ID}/${name}`);
    if (typeof content === "string" && content.trim()) sections.push(content.trim());
  }
  if (sections.length === 0) return ORCHESTRATOR_SYSTEM_PROMPT;
  return `${sections.join("\n\n---\n\n")}\n\n---\n${ORCHESTRATOR_TOOLS_BRIEFING}`;
}

function refreshOrchestratorPersona() {
  const main = agentRegistry.get(AGENT_ID);
  if (!main) return;
  main.systemPrompt = buildOrchestratorSystemPrompt();
  const identity = agentFiles.get(`${AGENT_ID}/IDENTITY.md`);
  if (typeof identity === "string") {
    const nameMatch = identity.match(/^-\s*Name:\s*(.+)$/m);
    if (nameMatch && nameMatch[1].trim()) main.name = nameMatch[1].trim();
    const roleMatch = identity.match(/^-\s*Creature:\s*(.+)$/m);
    if (roleMatch && roleMatch[1].trim()) main.role = roleMatch[1].trim();
  }
}

// Set of all active sendEvent functions (one per connected WS client)
/** @type {Set<(frame: object) => void>} */
const activeSendEventFns = new Set();

// ---------------------------------------------------------------------------
// Disk persistence for conversation history
// ---------------------------------------------------------------------------

let HISTORY_FILE = path.join(HOME, ".hermes", "hermes3d-history.json");
let persistDebounceTimer = null;

// Startup-only (CR-11): load .env.local/.env from cwd, then refresh every
// config value derived from the environment at module load. Importing this
// module never calls this, so tests observe no env-file side effect.
function applyRuntimeEnv() {
  loadRuntimeEnv();
  const config = readRuntimeConfigFromEnv();
  HERMES_API_URL = config.HERMES_API_URL;
  HERMES_API_KEY = config.HERMES_API_KEY;
  ADAPTER_PORT = config.ADAPTER_PORT;
  HERMES_MODEL = config.HERMES_MODEL;
  HERMES_AGENT_NAME = config.HERMES_AGENT_NAME;
  HOME = config.HOME;
  HISTORY_FILE = path.join(HOME, ".hermes", "hermes3d-history.json");
  ORCHESTRATOR_SYSTEM_PROMPT = ORCHESTRATOR_SYSTEM_PROMPT.replace(
    /^You are [^,]+,/,
    () => `You are ${HERMES_AGENT_NAME},`
  );
  const mainAgent = agentRegistry.get(AGENT_ID);
  if (mainAgent) {
    mainAgent.name = HERMES_AGENT_NAME;
    mainAgent.workspace = `${HOME}/.hermes/workspace-hermes`;
    mainAgent.systemPrompt = ORCHESTRATOR_SYSTEM_PROMPT;
    mainAgent.settings = { ...mainAgent.settings, model: HERMES_MODEL };
  }
}

function loadHistoryFromDisk() {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const raw = fs.readFileSync(HISTORY_FILE, "utf8");
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        for (const [key, messages] of Object.entries(data)) {
          if (Array.isArray(messages)) conversationHistory.set(key, messages);
        }
        console.log(`[hermes-adapter] Loaded history for ${Object.keys(data).length} session(s).`);
      }
    }
  } catch (err) {
    console.warn("[hermes-adapter] Could not load history:", sanitizeErrorMessage(err));
  }
}

function writeHistoryToDisk() {
  try {
    const data = {};
    for (const [key, messages] of conversationHistory.entries()) {
      if (messages.length > 0) data[key] = messages;
    }
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch (err) {
    console.warn("[hermes-adapter] Could not save history:", sanitizeErrorMessage(err));
    return false;
  }
}

function saveHistoryToDisk() {
  if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
  persistDebounceTimer = setTimeout(writeHistoryToDisk, 500);
}

// ---------------------------------------------------------------------------
// Disk persistence for agents, agent files, and gateway config (PR45
// equivalent, adapted: atomic temp+rename writes; paths derive from the
// current HOME so applyRuntimeEnv() retargets them on the startup path).
// ---------------------------------------------------------------------------

function agentsFilePath() { return path.join(HOME, ".hermes", "hermes3d-agents.json"); }
function agentFilesFilePath() { return path.join(HOME, ".hermes", "hermes3d-agent-files.json"); }
function gatewayConfigFilePath() { return path.join(HOME, ".hermes", "hermes3d-config.json"); }

function writeJsonFileAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore cleanup failures */ }
    throw err;
  }
}

let agentsPersistDebounceTimer = null;

function writeAgentsToDisk() {
  try {
    const main = agentRegistry.get(AGENT_ID);
    const data = [
      ...(main ? [{ id: AGENT_ID, name: main.name, role: main.role || "" }] : []),
      ...[...agentRegistry.values()]
        .filter((a) => a.id !== AGENT_ID)
        .map((a) => ({ ...a, settings: { ...a.settings } })),
    ];
    writeJsonFileAtomic(agentsFilePath(), data);
    return true;
  } catch (err) {
    console.warn("[hermes-adapter] Could not save agents:", sanitizeErrorMessage(err));
    return false;
  }
}

function saveAgentsToDisk() {
  if (agentsPersistDebounceTimer) { clearTimeout(agentsPersistDebounceTimer); agentsPersistDebounceTimer = null; }
  return writeAgentsToDisk();
}

function loadAgentsFromDisk() {
  try {
    const filePath = agentsFilePath();
    if (!fs.existsSync(filePath)) return;
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!Array.isArray(data)) {
      throw new Error("agents payload shape invalid (expected an array)");
    }
    for (const agent of data) {
      if (!agent || typeof agent.id !== "string" || !agent.id) continue;
      if (agent.id === AGENT_ID) {
        // Main keeps its built-in system prompt; only name/role are restored.
        const main = agentRegistry.get(AGENT_ID);
        if (main && typeof agent.name === "string" && agent.name.trim()) main.name = agent.name.trim();
        if (main && typeof agent.role === "string") main.role = agent.role;
        continue;
      }
      if (typeof agent.name !== "string" || !agent.name.trim()) continue;
      let loadedWorkspace =
        typeof agent.workspace === "string" && agent.workspace.trim() ? agent.workspace.trim() : "";
      const workspaceCheck = validateHermesWorkspace(loadedWorkspace, { isMain: false });
      if (!workspaceCheck.ok) {
        loadedWorkspace = defaultWorkspaceForAgentId(agent.id);
        console.warn(`[hermes-adapter] Clamping agent ${agent.id} workspace outside ${hermesAllowlistRoot()} to ${loadedWorkspace}: ${workspaceCheck.error}`);
      } else {
        loadedWorkspace = workspaceCheck.workspace;
      }
      const settings = isPlainRecord(agent.settings) ? agent.settings : {};
      agentRegistry.set(agent.id, {
        id: agent.id,
        name: agent.name.trim(),
        workspace: loadedWorkspace,
        role: typeof agent.role === "string" ? agent.role : "",
        systemPrompt: typeof agent.systemPrompt === "string" && agent.systemPrompt ? agent.systemPrompt : `You are ${agent.name.trim()}.`,
        settings: {
          wipe: settings.wipe === true,
          continuity: settings.continuity !== false,
          model: typeof settings.model === "string" && settings.model.trim() ? settings.model.trim() : HERMES_MODEL,
          ...(typeof settings.boundaries === "string" ? { boundaries: settings.boundaries } : {}),
        },
      });
    }
    console.log(`[hermes-adapter] Loaded ${data.length} saved agent(s) from disk.`);
  } catch (err) {
    for (const id of [...agentRegistry.keys()]) {
      if (id !== AGENT_ID) agentRegistry.delete(id);
    }
    const quarantinedTo = quarantineCorruptPersistenceFile(agentsFilePath(), "agents persistence file");
    console.warn(`[hermes-adapter] Could not load agents (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`, sanitizeErrorMessage(err));
  }
}

let agentFilesPersistDebounceTimer = null;

function writeAgentFilesToDisk() {
  try {
    writeJsonFileAtomic(agentFilesFilePath(), Object.fromEntries(agentFiles.entries()));
    return true;
  } catch (err) {
    console.warn("[hermes-adapter] Could not save agent files:", sanitizeErrorMessage(err));
    return false;
  }
}

function saveAgentFilesToDisk() {
  if (agentFilesPersistDebounceTimer) { clearTimeout(agentFilesPersistDebounceTimer); agentFilesPersistDebounceTimer = null; }
  return writeAgentFilesToDisk();
}

function loadAgentFilesFromDisk() {
  try {
    const filePath = agentFilesFilePath();
    if (!fs.existsSync(filePath)) return;
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!isPlainRecord(data)) {
      throw new Error("agent files payload shape invalid (expected a JSON object)");
    }
    for (const [key, content] of Object.entries(data)) {
      if (typeof content === "string") agentFiles.set(key, content);
    }
  } catch (err) {
    agentFiles.clear();
    const quarantinedTo = quarantineCorruptPersistenceFile(agentFilesFilePath(), "agent files persistence file");
    console.warn(`[hermes-adapter] Could not load agent files (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`, sanitizeErrorMessage(err));
  }
}

// Synchronously flush debounced agent/agent-file/history writes (shutdown + tests).
function flushPersistence() {
  if (agentsPersistDebounceTimer) { clearTimeout(agentsPersistDebounceTimer); agentsPersistDebounceTimer = null; }
  if (agentFilesPersistDebounceTimer) { clearTimeout(agentFilesPersistDebounceTimer); agentFilesPersistDebounceTimer = null; }
  if (persistDebounceTimer) { clearTimeout(persistDebounceTimer); persistDebounceTimer = null; }
  const historyOk = writeHistoryToDisk();
  const agentsOk = writeAgentsToDisk();
  const filesOk = writeAgentFilesToDisk();
  return historyOk && agentsOk && filesOk;
}

// Adapter-local gateway config store (~/.hermes/hermes3d-config.json).
// Deliberately NOT ~/.hermes/config.json — that is the real Hermes CLI's own
// config file, and this adapter must never write to it.
const DEFAULT_GATEWAY_CONFIG = { gateway: { reload: { mode: "hot" } } };
let gatewayConfig = {};

function isPlainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function mergeGatewayConfig(base, patch) {
  if (!isPlainRecord(patch)) return patch;
  const out = isPlainRecord(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    out[key] = isPlainRecord(value) && isPlainRecord(out[key]) ? mergeGatewayConfig(out[key], value) : value;
  }
  return out;
}

function effectiveGatewayConfig() {
  return mergeGatewayConfig(DEFAULT_GATEWAY_CONFIG, gatewayConfig);
}

function gatewayConfigHash() {
  return require("crypto").createHash("sha256").update(JSON.stringify(effectiveGatewayConfig())).digest("hex").slice(0, 16);
}

function loadGatewayConfigFromDisk() {
  try {
    const filePath = gatewayConfigFilePath();
    if (!fs.existsSync(filePath)) return;
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!isPlainRecord(data)) {
      throw new Error("gateway config payload shape invalid (expected a JSON object)");
    }
    gatewayConfig = data;
  } catch (err) {
    gatewayConfig = {};
    const quarantinedTo = quarantineCorruptPersistenceFile(gatewayConfigFilePath(), "gateway config persistence file");
    console.warn(`[hermes-adapter] Could not load gateway config (starting empty${quarantinedTo ? `; corrupt file quarantined to ${quarantinedTo}` : ""}):`, sanitizeErrorMessage(err));
  }
}

function saveGatewayConfigToDisk() {
  try {
    writeJsonFileAtomic(gatewayConfigFilePath(), gatewayConfig);
    return true;
  } catch (err) {
    console.warn("[hermes-adapter] Could not save gateway config:", sanitizeErrorMessage(err));
    return false;
  }
}

function getHistory(sessionKey) {
  if (!conversationHistory.has(sessionKey)) conversationHistory.set(sessionKey, []);
  return conversationHistory.get(sessionKey);
}

function clearHistory(sessionKey) {
  conversationHistory.delete(sessionKey);
  saveHistoryToDisk();
}

function randomId() {
  return require("crypto").randomBytes(8).toString("hex");
}

function redactSecrets(value) {
  if (typeof value !== "string" || !value) return value;
  let redacted = value;
  if (HERMES_API_KEY) {
    redacted = redacted.split(HERMES_API_KEY).join("[REDACTED]");
  }
  redacted = redacted.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  redacted = redacted.replace(/\b\d{8,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]");
  return redacted;
}

// ---------------------------------------------------------------------------
// Hermes HTTP API helpers
// ---------------------------------------------------------------------------

function hermesPost(path, body) {
  return new Promise((resolve, reject) => {
    const urlStr = HERMES_API_URL + path;
    let url;
    try { url = new URL(urlStr); } catch { reject(new Error(`Invalid URL: ${urlStr}`)); return; }
    const transport = url.protocol === "https:" ? https : http;
    const bodyStr = JSON.stringify(body);
    const headers = { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bodyStr) };
    if (HERMES_API_KEY) headers["Authorization"] = `Bearer ${HERMES_API_KEY}`;
    const req = transport.request(
      { hostname: url.hostname, port: url.port ? parseInt(url.port, 10) : (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + (url.search || ""), method: "POST", headers },
      resolve
    );
    req.on("error", reject);
    req.write(bodyStr);
    req.end();
  });
}

function hermesGet(path) {
  return new Promise((resolve, reject) => {
    const urlStr = HERMES_API_URL + path;
    let url;
    try { url = new URL(urlStr); } catch { reject(new Error(`Invalid URL: ${urlStr}`)); return; }
    const transport = url.protocol === "https:" ? https : http;
    const headers = {};
    if (HERMES_API_KEY) headers["Authorization"] = `Bearer ${HERMES_API_KEY}`;
    const req = transport.request(
      { hostname: url.hostname, port: url.port ? parseInt(url.port, 10) : (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + (url.search || ""), method: "GET", headers },
      resolve
    );
    req.on("error", reject);
    req.end();
  });
}

async function readJsonBody(res) {
  const chunks = [];
  for await (const chunk of res) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function sanitizeErrorMessage(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return redactSecrets(error);
  return redactSecrets(error.message || String(error));
}

function extractOpenAiStyleError(payload, fallbackMessage) {
  if (payload && typeof payload === "object") {
    const message =
      typeof payload?.error?.message === "string"
        ? payload.error.message.trim()
        : "";
    if (message) return message;
  }
  return fallbackMessage;
}

let cachedHermesModels = null;
let cachedHermesModelsAt = 0;

async function fetchHermesModels() {
  const now = Date.now();
  if (cachedHermesModels && now - cachedHermesModelsAt < 30_000) {
    return cachedHermesModels;
  }
  const res = await hermesGet("/v1/models");
  if (res.statusCode >= 400) {
    res.resume();
    throw new Error(`Hermes models API HTTP ${res.statusCode}`);
  }
  const payload = await readJsonBody(res);
  const models = Array.isArray(payload?.data)
    ? payload.data
        .map((entry) => (typeof entry?.id === "string" ? entry.id.trim() : ""))
        .filter(Boolean)
    : [];
  cachedHermesModels = models;
  cachedHermesModelsAt = now;
  return models;
}

async function resolveHermesModel(requestedModel) {
  const trimmed = typeof requestedModel === "string" ? requestedModel.trim() : "";
  const normalized = trimmed.includes("/") ? trimmed.split("/").pop().trim() : trimmed;
  try {
    const models = await fetchHermesModels();
    if (models.length === 0) {
      return normalized || trimmed || HERMES_MODEL;
    }
    const candidates = [trimmed, normalized, HERMES_MODEL]
      .map((value) => (typeof value === "string" ? value.trim() : ""))
      .filter(Boolean);
    for (const candidate of candidates) {
      const exact = models.find((modelId) => modelId === candidate);
      if (exact) return exact;
    }
    for (const candidate of candidates) {
      const suffix = models.find((modelId) => modelId.endsWith(`/${candidate}`));
      if (suffix) return suffix;
    }
    return models[0];
  } catch {
    return normalized || trimmed || HERMES_MODEL;
  }
}

async function completeOneTurn(messages, model, tools) {
  const resolvedModel = await resolveHermesModel(model);
  const body = { model: resolvedModel, messages, stream: false };
  if (tools && tools.length > 0) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const res = await hermesPost("/v1/chat/completions", body);
  const payload = await readJsonBody(res);
  if (res.statusCode >= 400) {
    throw new Error(
      extractOpenAiStyleError(payload, `Hermes API HTTP ${res.statusCode}`)
    );
  }
  const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
  const message = choice?.message || {};
  const textContent =
    typeof message?.content === "string"
      ? message.content
      : Array.isArray(message?.content)
        ? message.content
            .map((part) => (typeof part?.text === "string" ? part.text : ""))
            .join("")
        : "";
  const finishReason =
    typeof choice?.finish_reason === "string" && choice.finish_reason
      ? choice.finish_reason
      : "stop";
  const toolCalls = Array.isArray(message?.tool_calls)
    ? message.tool_calls.map((tc) => {
        let args = {};
        const rawArgs = tc?.function?.arguments;
        if (typeof rawArgs === "string" && rawArgs.trim()) {
          try {
            args = JSON.parse(rawArgs);
          } catch {
            args = { _raw: rawArgs };
          }
        }
        return {
          id: typeof tc?.id === "string" ? tc.id : randomId(),
          name: typeof tc?.function?.name === "string" ? tc.function.name : "",
          args,
        };
      })
    : [];
  return { textContent, toolCalls, finishReason, resolvedModel };
}

// ---------------------------------------------------------------------------
// SSE streaming — handles both text deltas and tool calls
// ---------------------------------------------------------------------------

/**
 * Stream one LLM turn.
 * @returns {{ textContent: string, toolCalls: Array<{id,name,args}>, finishReason: string }}
 */
async function streamOneTurn(messages, model, tools, onTextDelta, abortCheck) {
  const body = { model, messages, stream: true };
  if (tools && tools.length > 0) { body.tools = tools; body.tool_choice = "auto"; }

  const resolvedModel = await resolveHermesModel(model);
  body.model = resolvedModel;
  const res = await hermesPost("/v1/chat/completions", body);
  if (res.statusCode >= 400) {
    res.resume();
    throw new Error(`Hermes API HTTP ${res.statusCode}`);
  }

  let textContent = "";
  let finishReason = "stop";
  /** @type {Record<number, {id: string, name: string, argsStr: string}>} */
  const toolCallAccum = {};
  let buffer = "";

  await new Promise((resolve, reject) => {
    res.on("data", (chunk) => {
      if (abortCheck && abortCheck()) { res.destroy(); return; }
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === "data: [DONE]") continue;
        if (!trimmed.startsWith("data: ")) continue;
        try {
          const data = JSON.parse(trimmed.slice(6));
          const choice = data?.choices?.[0];
          if (!choice) continue;
          if (typeof choice.finish_reason === "string" && choice.finish_reason) {
            finishReason = choice.finish_reason;
          }
          const delta = choice.delta || {};
          // Text content
          if (typeof delta.content === "string" && delta.content) {
            textContent += delta.content;
            if (onTextDelta) onTextDelta(textContent);
          }
          // Tool call accumulation
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = typeof tc.index === "number" ? tc.index : 0;
              if (!toolCallAccum[idx]) toolCallAccum[idx] = { id: "", name: "", argsStr: "" };
              if (tc.id) toolCallAccum[idx].id = tc.id;
              if (tc.function?.name) toolCallAccum[idx].name += tc.function.name;
              if (tc.function?.arguments) toolCallAccum[idx].argsStr += tc.function.arguments;
            }
          }
        } catch { /* ignore malformed */ }
      }
    });
    res.on("end", resolve);
    res.on("error", reject);
  });

  const toolCalls = Object.values(toolCallAccum).map((tc) => {
    let args = {};
    try { args = JSON.parse(tc.argsStr); } catch { args = { _raw: tc.argsStr }; }
    return { id: tc.id, name: tc.name, args };
  });

  if (!textContent.trim() && toolCalls.length === 0 && finishReason === "stop") {
    const fallback = await completeOneTurn(messages, resolvedModel, tools);
    return {
      textContent: fallback.textContent,
      toolCalls: fallback.toolCalls,
      finishReason: fallback.finishReason,
    };
  }

  return { textContent, toolCalls, finishReason };
}

// ---------------------------------------------------------------------------
// Broadcast a gateway event to all connected clients
// ---------------------------------------------------------------------------

function broadcastEvent(frame) {
  for (const fn of activeSendEventFns) {
    try { fn(frame); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Tool executors
// ---------------------------------------------------------------------------

async function execSpawnAgent(args) {
  const name = (typeof args.name === "string" ? args.name : "Agent").trim() || "Agent";
  const role = (typeof args.role === "string" ? args.role : "").trim();
  const instructions = typeof args.instructions === "string" ? args.instructions.trim() : "";
  const boundaries = typeof args.boundaries === "string" ? args.boundaries.trim() : "";
  const model = typeof args.model === "string" && args.model.trim() ? args.model.trim() : HERMES_MODEL;
  const wipe = Boolean(args.wipe);
  const continuity = args.continuity !== false;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
  let newId = `${slug}-${randomId().slice(0, 6)}`;
  while (agentRegistry.has(newId)) {
    newId = `${slug}-${randomId().slice(0, 6)}`;
  }

  let systemPrompt = instructions || `You are ${name}, a ${role || "specialist"} agent.`;
  if (boundaries) systemPrompt += `\n\nBoundaries: ${boundaries}`;

  const workspace = path.join(HOME, ".hermes", `workspace-${newId}`);
  agentRegistry.set(newId, {
    id: newId, name, workspace,
    role, systemPrompt, settings: { wipe, continuity, model, boundaries },
  });

  if (!saveAgentsToDisk()) {
    agentRegistry.delete(newId);
    return JSON.stringify({ ok: false, error: "Could not persist spawned agent" });
  }
  console.log(`[hermes-adapter] Spawned agent: ${name} (${newId})`);

  // Broadcast presence so the 3D office loads the new agent immediately
  broadcastEvent({
    type: "event", event: "presence",
    payload: {
      sessions: {
        recent: [],
        byAgent: [...agentRegistry.keys()].map((aid) => ({
          agentId: aid,
          recent: [],
        })),
      },
    },
  });

  return JSON.stringify({ ok: true, agent_id: newId, name, role });
}

async function execDelegateTask(args, sendEvent) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const message = typeof args.message === "string" ? args.message.trim() : "";
  if (!targetId || !message) return JSON.stringify({ ok: false, error: "agent_id and message required" });

  const agent = agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });

  const sessionKey = `agent:${targetId}:${MAIN_KEY}`;
  const model = agent.settings.model || HERMES_MODEL;

  // Emit chat start event for this sub-agent
  const subRunId = randomId();
  let seqCounter = 0;
  const emitSub = (state, extra) => {
    broadcastEvent({ type: "event", event: "chat", seq: seqCounter++,
      payload: { runId: subRunId, sessionKey, state, ...extra } });
  };

  emitSub("delta", { message: { role: "assistant", content: "…" } });

  let responseText = "";
  try {
    // Sub-agents get the same file tools (scoped to their own workspace) as a
    // direct chat turn; runAgenticLoop applies the assembled system prompt
    // and persists history per the sub-agent's continuity setting.
    responseText = await runAgenticLoop({
      sessionKey, agentId: targetId, userMessage: message, model,
      tools: FS_TOOLS,
      emitDelta: (partial) => emitSub("delta", { message: { role: "assistant", content: partial } }),
      abortCheck: () => false,
      sendEvent,
    });

    emitSub("final", { stopReason: "end_turn", message: { role: "assistant", content: responseText } });

    // Presence update for sub-agent session
    broadcastEvent({
      type: "event", event: "presence",
      payload: { sessions: { recent: [{ key: sessionKey, updatedAt: Date.now() }],
        byAgent: [{ agentId: targetId, recent: [{ key: sessionKey, updatedAt: Date.now() }] }] } },
    });
  } catch (err) {
    const message = sanitizeErrorMessage(err);
    emitSub("error", { errorMessage: message });
    return JSON.stringify({ ok: false, error: message });
  }

  return JSON.stringify({ ok: true, agent_id: targetId, response: responseText });
}

function execListTeam() {
  const members = [...agentRegistry.values()].map((a) => ({
    id: a.id, name: a.name, role: a.role || "",
    settings: a.settings,
  }));
  return JSON.stringify({ team: members });
}

function execConfigureAgent(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const agent = agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  const snapshot = { name: agent.name, role: agent.role, systemPrompt: agent.systemPrompt, settings: { ...agent.settings } };
  if (typeof args.name === "string" && args.name.trim()) agent.name = args.name.trim();
  if (typeof args.role === "string") agent.role = args.role.trim();
  if (typeof args.instructions === "string") agent.systemPrompt = args.instructions;
  if (typeof args.wipe === "boolean") agent.settings.wipe = args.wipe;
  if (typeof args.continuity === "boolean") agent.settings.continuity = args.continuity;
  if (typeof args.boundaries === "string") {
    agent.settings.boundaries = args.boundaries;
    if (agent.systemPrompt && args.boundaries) {
      agent.systemPrompt = agent.systemPrompt.replace(/\n\nBoundaries:.*$/s, "") + `\n\nBoundaries: ${args.boundaries}`;
    }
  }
  if (typeof args.model === "string" && args.model.trim()) agent.settings.model = args.model.trim();
  if (!saveAgentsToDisk()) {
    agent.name = snapshot.name; agent.role = snapshot.role; agent.systemPrompt = snapshot.systemPrompt; agent.settings = snapshot.settings;
    return JSON.stringify({ ok: false, error: "Could not persist configured agent" });
  }
  console.log(`[hermes-adapter] Configured agent: ${agent.name} (${targetId})`);
  broadcastEvent({
    type: "event", event: "presence",
    payload: {
      sessions: {
        recent: [],
        byAgent: [...agentRegistry.keys()].map((aid) => ({
          agentId: aid,
          recent: [],
        })),
      },
    },
  });
  return JSON.stringify({ ok: true, agent_id: targetId, name: agent.name, role: agent.role, settings: agent.settings });
}

function execDismissAgent(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  if (!targetId || targetId === AGENT_ID) return JSON.stringify({ ok: false, error: "Cannot dismiss the main orchestrator." });
  const agent = agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  const dismissedAgent = agent;
  agentRegistry.delete(targetId);
  clearHistory(`agent:${targetId}:${MAIN_KEY}`);
  if (!saveAgentsToDisk()) {
    agentRegistry.set(targetId, dismissedAgent);
    return JSON.stringify({ ok: false, error: "Could not persist dismissed agent" });
  }
  console.log(`[hermes-adapter] Dismissed agent: ${agent.name} (${targetId})`);
  return JSON.stringify({ ok: true, dismissed: targetId });
}

function execReadAgentContext(args) {
  const targetId = typeof args.agent_id === "string" ? args.agent_id.trim() : "";
  const agent = agentRegistry.get(targetId);
  if (!agent) return JSON.stringify({ ok: false, error: `Agent ${targetId} not found` });
  const lastN = Math.min(40, Math.max(1, typeof args.last_n === "number" ? Math.floor(args.last_n) : 10));
  const sessionKey = `agent:${targetId}:${MAIN_KEY}`;
  const history = getHistory(sessionKey);
  const messages = history.slice(-lastN);
  if (messages.length === 0) {
    return JSON.stringify({ ok: true, agent_id: targetId, name: agent.name, role: agent.role || "", message_count: 0, context: "(no conversation history yet)" });
  }
  const contextLines = messages.map((m) => {
    const role = m.role === "assistant" ? agent.name : "User";
    const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    return `[${role}]: ${content.slice(0, 800)}${content.length > 800 ? "…" : ""}`;
  });
  return JSON.stringify({
    ok: true,
    agent_id: targetId,
    name: agent.name,
    role: agent.role || "",
    message_count: history.length,
    showing_last: messages.length,
    context: contextLines.join("\n\n"),
  });
}

const MAX_FS_TOOL_FILE_CHARS = 262144;
const MAX_FS_TOOL_WRITE_CHARS = 262144;

/** Resolve a relative path inside a workspace, refusing anything that escapes it (lexically or via symlink realpath). */
function resolveWorkspaceRelativePath(workspace, relPath) {
  const normalized = String(relPath || ".").replace(/^[/\\]+/, "");
  const resolvedWorkspace = path.resolve(workspace);
  const resolvedTarget = path.resolve(resolvedWorkspace, normalized);
  if (resolvedTarget !== resolvedWorkspace && !resolvedTarget.startsWith(resolvedWorkspace + path.sep)) {
    throw new Error(`Path escapes your workspace: ${relPath}`);
  }
  const realWorkspace = realpathNearestExisting(resolvedWorkspace);
  const realTarget = realpathNearestExisting(resolvedTarget);
  if (!isPathWithinRealRoot(realWorkspace, realTarget)) {
    throw new Error(`Path escapes your workspace: ${relPath}`);
  }
  return resolvedTarget;
}

function execReadFile(agentId, args) {
  const agent = agentRegistry.get(agentId);
  if (!agent?.workspace) return JSON.stringify({ ok: false, error: "No workspace for this agent." });
  const relPath = typeof args.path === "string" ? args.path.trim() : "";
  if (!relPath) return JSON.stringify({ ok: false, error: "path is required." });
  try {
    const absPath = resolveWorkspaceRelativePath(agent.workspace, relPath);
    if (!fs.existsSync(absPath)) return JSON.stringify({ ok: false, error: `File not found: ${relPath}` });
    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) return JSON.stringify({ ok: false, error: `${relPath} is a directory, not a file. Use list_directory.` });
    if (!stat.isFile()) return JSON.stringify({ ok: false, error: `${relPath} is not a regular file.` });
    let content;
    let truncated = false;
    if (stat.size > MAX_FS_TOOL_FILE_CHARS) {
      const fd = fs.openSync(absPath, "r");
      try {
        const buffer = Buffer.alloc(MAX_FS_TOOL_FILE_CHARS);
        const bytesRead = fs.readSync(fd, buffer, 0, MAX_FS_TOOL_FILE_CHARS, 0);
        content = buffer.subarray(0, bytesRead).toString("utf8");
      } finally {
        fs.closeSync(fd);
      }
      truncated = true;
    } else {
      content = fs.readFileSync(absPath, "utf8");
      if (content.length > MAX_FS_TOOL_FILE_CHARS) {
        content = content.slice(0, MAX_FS_TOOL_FILE_CHARS);
        truncated = true;
      }
    }
    return JSON.stringify({ ok: true, path: relPath, content, truncated });
  } catch (err) {
    return JSON.stringify({ ok: false, error: sanitizeErrorMessage(err) });
  }
}

function execWriteFile(agentId, args) {
  const agent = agentRegistry.get(agentId);
  if (!agent?.workspace) return JSON.stringify({ ok: false, error: "No workspace for this agent." });
  const relPath = typeof args.path === "string" ? args.path.trim() : "";
  const content = typeof args.content === "string" ? args.content : "";
  if (!relPath) return JSON.stringify({ ok: false, error: "path is required." });
  const byteLength = Buffer.byteLength(content, "utf8");
  if (byteLength > MAX_FS_TOOL_WRITE_CHARS) {
    return JSON.stringify({ ok: false, error: `Content too large (${byteLength} bytes, max ${MAX_FS_TOOL_WRITE_CHARS}).` });
  }
  try {
    const absPath = resolveWorkspaceRelativePath(agent.workspace, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf8");
    console.log(`[hermes-adapter] ${agentId} wrote ${relPath} (${content.length} chars)`);
    return JSON.stringify({ ok: true, path: relPath, bytesWritten: byteLength });
  } catch (err) {
    return JSON.stringify({ ok: false, error: sanitizeErrorMessage(err) });
  }
}

function execListDirectory(agentId, args) {
  const agent = agentRegistry.get(agentId);
  if (!agent?.workspace) return JSON.stringify({ ok: false, error: "No workspace for this agent." });
  const relPath = typeof args.path === "string" && args.path.trim() ? args.path.trim() : ".";
  try {
    const absPath = resolveWorkspaceRelativePath(agent.workspace, relPath);
    if (!fs.existsSync(absPath)) return JSON.stringify({ ok: true, path: relPath, exists: false, entries: [] });
    const stat = fs.statSync(absPath);
    if (!stat.isDirectory()) return JSON.stringify({ ok: false, error: `${relPath} is a file, not a directory. Use read_file.` });
    const entries = fs.readdirSync(absPath, { withFileTypes: true }).map((e) => ({
      name: e.name,
      type: e.isDirectory() ? "directory" : "file",
    }));
    return JSON.stringify({ ok: true, path: relPath, exists: true, entries });
  } catch (err) {
    return JSON.stringify({ ok: false, error: sanitizeErrorMessage(err) });
  }
}

const TEAM_TOOL_NAMES = new Set(["spawn_agent", "delegate_task", "list_team", "configure_agent", "dismiss_agent", "read_agent_context"]);

async function executeToolCall(tc, sendEvent, agentId) {
  console.log(`[hermes-adapter] Tool call: ${tc.name}`, JSON.stringify(tc.args).slice(0, 120));
  if (TEAM_TOOL_NAMES.has(tc.name) && agentId !== AGENT_ID) {
    return JSON.stringify({ ok: false, error: `Unsupported tool for this agent: ${tc.name} is only available to the main orchestrator.` });
  }
  switch (tc.name) {
    case "read_file":            return execReadFile(agentId, tc.args);
    case "write_file":           return execWriteFile(agentId, tc.args);
    case "list_directory":       return execListDirectory(agentId, tc.args);
    case "spawn_agent":          return execSpawnAgent(tc.args, sendEvent);
    case "delegate_task":        return execDelegateTask(tc.args, sendEvent);
    case "list_team":            return execListTeam();
    case "configure_agent":      return execConfigureAgent(tc.args);
    case "dismiss_agent":        return execDismissAgent(tc.args);
    case "read_agent_context":   return execReadAgentContext(tc.args);
    default:                     return JSON.stringify({ ok: false, error: `Unknown tool: ${tc.name}` });
  }
}

// ---------------------------------------------------------------------------
// Agentic loop — handles multi-round tool-calling conversations
// ---------------------------------------------------------------------------

async function runAgenticLoop({ sessionKey, agentId, userMessage, model, tools, emitDelta, abortCheck, sendEvent }) {
  const agent = agentRegistry.get(agentId);
  const assembledPrompt = buildAgentSystemPrompt(agentId);
  const systemMsg = assembledPrompt ? [{ role: "system", content: assembledPrompt }] : [];
  const history = getHistory(sessionKey);
  const contextHistory = (agent?.settings?.wipe) ? [] : [...history];
  let messages = [...systemMsg, ...contextHistory, { role: "user", content: userMessage }];

  let finalText = "";
  let round = 0;

  while (round < MAX_TOOL_ROUNDS) {
    round++;
    const { textContent, toolCalls, finishReason } = await streamOneTurn(
      messages, model, tools, emitDelta, abortCheck
    );

    if (finishReason === "tool_calls" && toolCalls.length > 0) {
      // Inform user that tools are being executed (brief status text)
      const toolNames = toolCalls.map((t) => t.name).join(", ");
      const statusText = textContent || `Executing: ${toolNames}…`;
      if (statusText) emitDelta(statusText);

      // Add assistant message with tool_calls to messages
      messages.push({
        role: "assistant",
        content: textContent || null,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id, type: "function",
          function: { name: tc.name, arguments: JSON.stringify(tc.args) },
        })),
      });

      // Execute all tool calls and collect results
      const toolResults = await Promise.all(
        toolCalls.map(async (tc) => {
          const result = await executeToolCall(tc, sendEvent, agentId);
          return { role: "tool", tool_call_id: tc.id, content: result };
        })
      );
      messages.push(...toolResults);
      continue;
    }

    // finish_reason = "stop" (or length/unknown) — we're done
    finalText = textContent;
    break;
  }

  // Persist to history
  if (agent?.settings?.continuity !== false) {
    history.push({ role: "user", content: userMessage });
    history.push({ role: "assistant", content: finalText });
    saveHistoryToDisk();
  }

  return finalText;
}

// ---------------------------------------------------------------------------
// Frame builders
// ---------------------------------------------------------------------------

function resOk(id, payload) { return { type: "res", id, ok: true, payload: payload ?? {} }; }
function resErr(id, code, message) { return { type: "res", id, ok: false, error: { code, message } }; }

// ---------------------------------------------------------------------------
// Method handlers
// ---------------------------------------------------------------------------

async function handleMethod(method, params, id, sendEvent) {
  const p = params || {};

  switch (method) {
    // --- Agent management ---------------------------------------------------

    case "agents.list": {
      const allAgents = [...agentRegistry.values()].map((agent) => ({
        id: agent.id, name: agent.name, workspace: agent.workspace,
        identity: { name: agent.name, emoji: "🤖" },
        role: agent.role,
      }));
      return resOk(id, { defaultId: AGENT_ID, mainKey: MAIN_KEY, agents: allAgents });
    }

    case "agents.create": {
      const agentName = (typeof p.name === "string" && p.name.trim()) ? p.name.trim() : "Agent";
      const slug = agentName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent";
      let newId = `${slug}-${randomId().slice(0, 6)}`;
      while (agentRegistry.has(newId)) {
        newId = `${slug}-${randomId().slice(0, 6)}`;
      }
      let workspace;
      if (typeof p.workspace === "string" && p.workspace.trim()) {
        const check = validateHermesWorkspace(p.workspace, { isMain: false });
        if (!check.ok) return resErr(id, "invalid_params", check.error);
        workspace = check.workspace;
      } else {
        workspace = path.join(HOME, ".hermes", `workspace-${newId}`);
      }
      agentRegistry.set(newId, {
        id: newId, name: agentName, workspace,
        role: "", systemPrompt: `You are ${agentName}.`,
        settings: { wipe: false, continuity: true, model: HERMES_MODEL },
      });
      if (!saveAgentsToDisk()) {
        agentRegistry.delete(newId);
        return resErr(id, "internal_error", "Could not persist new agent");
      }
      return resOk(id, { agentId: newId, name: agentName, workspace });
    }

    case "agents.delete": {
      const delId = typeof p.agentId === "string" ? p.agentId : "";
      if (delId && delId !== AGENT_ID && agentRegistry.has(delId)) {
        const deletedAgent = agentRegistry.get(delId);
        agentRegistry.delete(delId);
        clearHistory(`agent:${delId}:${MAIN_KEY}`);
        if (!saveAgentsToDisk()) {
          agentRegistry.set(delId, deletedAgent);
          return resErr(id, "internal_error", "Could not persist agent deletion");
        }
      }
      return resOk(id, { ok: true, removedBindings: 0 });
    }

    case "agents.update": {
      const updId = typeof p.agentId === "string" ? p.agentId : "";
      const existing = agentRegistry.get(updId);
      if (existing) {
        let nextWorkspace = existing.workspace;
        if (typeof p.workspace === "string" && p.workspace.trim()) {
          const check = validateHermesWorkspace(p.workspace, { isMain: updId === AGENT_ID });
          if (!check.ok) return resErr(id, "invalid_params", check.error);
          nextWorkspace = check.workspace;
        }
        const snapshot = { name: existing.name, workspace: existing.workspace, role: existing.role };
        if (typeof p.name === "string" && p.name.trim()) existing.name = p.name.trim();
        existing.workspace = nextWorkspace;
        if (typeof p.role === "string") existing.role = p.role.trim();
        if (!saveAgentsToDisk()) {
          existing.name = snapshot.name; existing.workspace = snapshot.workspace; existing.role = snapshot.role;
          return resErr(id, "internal_error", "Could not persist agent update");
        }
      }
      return resOk(id, { ok: true, removedBindings: 0 });
    }

    case "agents.files.get": {
      const key = `${p.agentId || AGENT_ID}/${p.name || ""}`;
      const content = agentFiles.get(key);
      return resOk(id, { file: content !== undefined ? { content } : { missing: true } });
    }

    case "agents.files.set": {
      const filesAgentId = p.agentId || AGENT_ID;
      const key = `${filesAgentId}/${p.name || ""}`;
      const content = typeof p.content === "string" ? p.content : "";
      const byteLength = Buffer.byteLength(content, "utf8");
      if (byteLength > 256 * 1024) {
        return resErr(id, "invalid_params", `Agent file exceeds the ${256 * 1024}-byte cap: ${String(p.name || "")}`);
      }
      const hadPrevious = agentFiles.has(key);
      const previousContent = agentFiles.get(key);
      agentFiles.set(key, content);
      if (!saveAgentFilesToDisk()) {
        if (hadPrevious) agentFiles.set(key, previousContent); else agentFiles.delete(key);
        return resErr(id, "internal_error", "Could not persist agent file");
      }
      if (filesAgentId === AGENT_ID && ORCHESTRATOR_PERSONA_FILES.has(p.name)) {
        refreshOrchestratorPersona();
        if (!saveAgentsToDisk()) {
          return resErr(id, "internal_error", "Could not persist agent update");
        }
      }
      return resOk(id, {});
    }

    // --- Config -------------------------------------------------------------

    case "config.get":
      return resOk(id, { config: effectiveGatewayConfig(),
        hash: gatewayConfigHash(), exists: true, path: gatewayConfigFilePath() });

    case "config.patch":
    case "config.set": {
      if (typeof p.baseHash === "string" && p.baseHash && p.baseHash !== gatewayConfigHash()) {
        return resErr(id, "conflict", "config changed since last load; re-run config.get and retry");
      }
      let payload = null;
      let payloadIsPatch = method === "config.patch";
      if (typeof p.raw === "string") {
        try {
          payload = JSON.parse(p.raw);
        } catch (err) {
          return resErr(id, "invalid_request", `Invalid config payload: ${sanitizeErrorMessage(err)}`);
        }
        if (!isPlainRecord(payload)) {
          return resErr(id, "invalid_request", "Invalid config payload: expected a JSON object.");
        }
      } else if (isPlainRecord(p.patch)) {
        payload = p.patch;
        payloadIsPatch = true;
      } else if (isPlainRecord(p.config)) {
        payload = p.config;
      }
      if (!payload) {
        return resErr(id, "invalid_request", `${method} requires a raw JSON object payload.`);
      }
      const previousConfig = gatewayConfig;
      gatewayConfig = payloadIsPatch ? mergeGatewayConfig(gatewayConfig, payload) : payload;
      if (!saveGatewayConfigToDisk()) {
        gatewayConfig = previousConfig;
        return resErr(id, "internal_error", "Could not persist gateway config");
      }
      return resOk(id, { hash: gatewayConfigHash() });
    }

    // --- Sessions -----------------------------------------------------------

    case "sessions.list": {
      const sessions = [...agentRegistry.values()].map((agent) => {
        const sessionKey = `agent:${agent.id}:${MAIN_KEY}`;
        const history = getHistory(sessionKey);
        const settings = sessionSettings.get(sessionKey) || {};
        return {
          key: sessionKey, agentId: agent.id,
          updatedAt: history.length > 0 ? Date.now() : null,
          displayName: "Main",
          origin: { label: agent.name, provider: "hermes" },
          model: settings.model || agent.settings?.model || HERMES_MODEL,
          modelProvider: "hermes",
        };
      });
      return resOk(id, { sessions });
    }

    case "sessions.preview": {
      const keys = Array.isArray(p.keys) ? p.keys : [];
      const limit = typeof p.limit === "number" ? p.limit : 8;
      const maxChars = typeof p.maxChars === "number" ? p.maxChars : 240;
      const previews = keys.map((key) => {
        const history = getHistory(key);
        if (history.length === 0) return { key, status: "empty", items: [] };
        const items = history.slice(-limit).map((msg) => ({
          role: msg.role === "assistant" ? "assistant" : "user",
          text: String(msg.content || "").slice(0, maxChars),
          timestamp: Date.now(),
        }));
        return { key, status: "ok", items };
      });
      return resOk(id, { ts: Date.now(), previews });
    }

    case "sessions.patch": {
      const key = typeof p.key === "string" ? p.key : MAIN_SESSION_KEY;
      const current = sessionSettings.get(key) || {};
      const next = { ...current };
      if (p.model !== undefined) next.model = typeof p.model === "string" ? p.model.trim() : p.model;
      if (p.thinkingLevel !== undefined) next.thinkingLevel = p.thinkingLevel;
      if (p.execHost !== undefined) next.execHost = p.execHost;
      if (p.execSecurity !== undefined) next.execSecurity = p.execSecurity;
      if (p.execAsk !== undefined) next.execAsk = p.execAsk;
      sessionSettings.set(key, next);
      const resolvedModel = await resolveHermesModel(next.model || HERMES_MODEL);
      return resOk(id, { ok: true, key, entry: { thinkingLevel: next.thinkingLevel },
        resolved: { model: resolvedModel, modelProvider: "hermes" } });
    }

    case "sessions.reset": {
      const key = typeof p.key === "string" ? p.key : MAIN_SESSION_KEY;
      clearHistory(key);
      return resOk(id, { ok: true });
    }

    // --- Chat ---------------------------------------------------------------

    case "chat.send": {
      const sessionKey = typeof p.sessionKey === "string" ? p.sessionKey : MAIN_SESSION_KEY;
      const userMessage = typeof p.message === "string" ? p.message.trim() : String(p.message || "").trim();
      const runId = (typeof p.idempotencyKey === "string" && p.idempotencyKey) ? p.idempotencyKey : randomId();

      if (!userMessage) return resOk(id, { status: "no-op", runId });

      // Resolve which agent owns this session
      const sessionAgentId = sessionKey.startsWith("agent:") ? sessionKey.split(":")[1] : AGENT_ID;
      const agent = agentRegistry.get(sessionAgentId);
      const isOrchestrator = sessionAgentId === AGENT_ID;

      let aborted = false;
      activeRuns.set(runId, {
        runId,
        sessionKey,
        agentId: sessionAgentId,
        abort() { aborted = true; },
      });

      setImmediate(async () => {
        const model = (sessionSettings.get(sessionKey) || {}).model
          || agent?.settings?.model || HERMES_MODEL;
        let seqCounter = 0;

        const emitChat = (state, extra) => {
          sendEvent({ type: "event", event: "chat", seq: seqCounter++,
            payload: { runId, sessionKey, state, ...extra } });
        };

        const onTextDelta = (partial) => {
          if (!aborted) emitChat("delta", { message: { role: "assistant", content: partial } });
        };

        try {
          // Every agent gets file tools scoped to its own workspace; only the
          // orchestrator additionally gets team management tools.
          const tools = isOrchestrator ? [...TEAM_TOOLS, ...FS_TOOLS] : FS_TOOLS;

          const finalText = await runAgenticLoop({
            sessionKey, agentId: sessionAgentId, userMessage,
            model, tools, emitDelta: onTextDelta,
            abortCheck: () => aborted, sendEvent,
          });

          if (aborted) {
            emitChat("aborted", {});
          } else {
            emitChat("final", { stopReason: "end_turn",
              message: { role: "assistant", content: finalText } });
            sendEvent({ type: "event", event: "presence", seq: seqCounter++,
              payload: { sessions: { recent: [{ key: sessionKey, updatedAt: Date.now() }],
                byAgent: [{ agentId: sessionAgentId, recent: [{ key: sessionKey, updatedAt: Date.now() }] }] } } });
          }
        } catch (err) {
          if (!aborted) emitChat("error", { errorMessage: sanitizeErrorMessage(err) || "Hermes API error" });
          else emitChat("aborted", {});
        } finally {
          activeRuns.delete(runId);
        }
      });

      return resOk(id, { status: "started", runId });
    }

    case "chat.abort": {
      const runId = typeof p.runId === "string" ? p.runId.trim() : "";
      const sessionKey = typeof p.sessionKey === "string" ? p.sessionKey.trim() : "";
      let aborted = 0;
      if (runId) {
        const handle = activeRuns.get(runId);
        if (handle) {
          handle.abort();
          activeRuns.delete(runId);
          aborted += 1;
        }
      } else if (sessionKey) {
        for (const [activeRunId, handle] of activeRuns.entries()) {
          if (handle.sessionKey !== sessionKey) continue;
          handle.abort();
          activeRuns.delete(activeRunId);
          aborted += 1;
        }
      }
      return resOk(id, { ok: true, aborted });
    }

    case "chat.history": {
      const histKey = typeof p.sessionKey === "string" ? p.sessionKey : MAIN_SESSION_KEY;
      return resOk(id, { sessionKey: histKey, messages: getHistory(histKey) });
    }

    case "agent.wait": {
      const { runId, timeoutMs = 30000 } = p;
      const start = Date.now();
      while (activeRuns.has(runId) && Date.now() - start < timeoutMs) {
        await new Promise((r) => setTimeout(r, 100));
      }
      return resOk(id, { status: activeRuns.has(runId) ? "running" : "done" });
    }

    // --- Approvals ----------------------------------------------------------

    case "exec.approvals.get":
      return resOk(id, { path: "", exists: true, hash: "hermes-approvals",
        file: { version: 1, defaults: { security: "full", ask: "off", autoAllowSkills: true }, agents: {} } });

    case "exec.approvals.set":
      return resErr(id, "unsupported_method", `Hermes runtime does not support ${method}.`);

    case "exec.approval.resolve":
      return resErr(id, "unsupported_method", `Hermes runtime does not support ${method}.`);

    // --- Status & heartbeat -------------------------------------------------

    case "status": {
      const recent = [...agentRegistry.keys()].flatMap((aid) => {
        const h = getHistory(`agent:${aid}:${MAIN_KEY}`);
        return h.length > 0 ? [{ key: `agent:${aid}:${MAIN_KEY}`, updatedAt: Date.now() }] : [];
      });
      return resOk(id, { sessions: { recent,
        byAgent: [...agentRegistry.keys()].map((aid) => ({
          agentId: aid,
          recent: recent.filter((r) => r.key.includes(`:${aid}:`)),
        })) } });
    }

    case "wake":
      return resOk(id, { ok: true });

    // --- Skills & models ----------------------------------------------------

    case "skills.status":
      return resOk(id, { skills: [] });

    case "models.list":
      try {
        const models = await fetchHermesModels();
        return resOk(id, {
          models: (models.length > 0 ? models : [HERMES_MODEL]).map((modelId) => ({
            id: modelId,
            name: modelId,
          })),
        });
      } catch {
        return resOk(id, { models: [{ id: HERMES_MODEL, name: HERMES_MODEL }] });
      }

    case "tasks.list":
      return resOk(id, { tasks: [] });

    // --- Cron jobs ----------------------------------------------------------

    case "cron.list": {
      const includeDisabled = p.includeDisabled !== false;
      const jobs = [...cronJobs.values()];
      return resOk(id, { jobs: includeDisabled ? jobs : jobs.filter((j) => j.enabled) });
    }

    case "cron.add": {
      const jobId = randomId();
      const job = {
        id: jobId, name: typeof p.name === "string" ? p.name : "Cron Job",
        agentId: typeof p.agentId === "string" ? p.agentId : AGENT_ID,
        sessionKey: typeof p.sessionKey === "string" ? p.sessionKey : MAIN_SESSION_KEY,
        description: typeof p.description === "string" ? p.description : "",
        enabled: p.enabled !== false, deleteAfterRun: Boolean(p.deleteAfterRun),
        updatedAtMs: Date.now(), schedule: p.schedule || { kind: "every", everyMs: 3600000 },
        sessionTarget: p.sessionTarget || "main", wakeMode: p.wakeMode || "next-heartbeat",
        payload: p.payload || { kind: "systemEvent", text: "tick" }, state: {},
      };
      cronJobs.set(jobId, job);
      return resOk(id, job);
    }

    case "cron.remove": {
      const jobId = typeof p.id === "string" ? p.id : "";
      return resOk(id, { ok: true, removed: cronJobs.delete(jobId) });
    }

    case "cron.patch": {
      const jobId = typeof p.id === "string" ? p.id : "";
      const job = cronJobs.get(jobId);
      if (!job) return resOk(id, { ok: false, error: "not_found" });
      const updated = { ...job };
      if (p.enabled !== undefined) updated.enabled = Boolean(p.enabled);
      if (p.name !== undefined) updated.name = String(p.name);
      if (p.schedule !== undefined) updated.schedule = p.schedule;
      if (p.payload !== undefined) updated.payload = p.payload;
      updated.updatedAtMs = Date.now();
      cronJobs.set(jobId, updated);
      return resOk(id, { ok: true, job: updated });
    }

    case "cron.run":
      return resErr(id, "unsupported_method", `Hermes runtime does not support ${method}.`);

    default:
      console.warn(`[hermes-adapter] Unhandled method: ${method}`);
      return resErr(id, "unsupported_method", `Hermes runtime does not support ${method}.`);
  }
}

// ---------------------------------------------------------------------------
// WebSocket server
// ---------------------------------------------------------------------------

let persistenceFlushRegistered = false;
function registerPersistenceFlushOnSignals() {
  if (persistenceFlushRegistered) return;
  persistenceFlushRegistered = true;
  process.on("SIGINT", () => { flushPersistence(); process.exit(0); });
  process.on("SIGTERM", () => { flushPersistence(); process.exit(0); });
  process.on("exit", () => { flushPersistence(); });
}

function startAdapter() {
  // CR-11: .env loading and history loading happen only on this startup
  // path, never as an import side effect.
  applyRuntimeEnv();
  loadHistoryFromDisk();
  loadAgentsFromDisk();
  loadAgentFilesFromDisk();
  loadGatewayConfigFromDisk();
  refreshOrchestratorPersona();
  registerPersistenceFlushOnSignals();
  const httpServer = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Hermes Gateway Adapter – OK\n");
  });

  const wss = new WebSocketServer({ server: httpServer });
  wss.on("error", (err) => {
    if (err.code !== "EADDRINUSE") console.error("[hermes-adapter] Server error:", sanitizeErrorMessage(err));
  });

  wss.on("connection", (ws) => {
    let connected = false;
    let globalSeq = 0;

    const send = (frame) => {
      if (ws.readyState === ws.OPEN) {
        try { ws.send(JSON.stringify(frame)); }
        catch (e) { console.error("[hermes-adapter] send error:", sanitizeErrorMessage(e)); }
      }
    };

    // Register this connection's send function for broadcasts
    const sendEventFn = (frame) => {
      if (frame.type === "event" && typeof frame.seq !== "number") frame.seq = globalSeq++;
      send(frame);
    };
    activeSendEventFns.add(sendEventFn);

    send({ type: "event", event: "connect.challenge", payload: { nonce: randomId() } });

    ws.on("message", async (raw) => {
      let frame;
      try { frame = JSON.parse(raw.toString("utf8")); } catch { return; }
      if (!frame || typeof frame !== "object" || frame.type !== "req") return;
      const { id, method, params } = frame;
      if (typeof id !== "string" || typeof method !== "string") return;

      if (method === "connect") {
        connected = true;
        const allAgents = [...agentRegistry.values()].map((a) => ({ agentId: a.id, name: a.name, isDefault: a.id === AGENT_ID }));
        send({
          type: "res", id, ok: true,
          payload: {
            type: "hello-ok", protocol: 3,
            adapterType: "hermes",
            features: { methods: ["agents.list","agents.create","agents.delete","agents.update",
              "sessions.list","sessions.preview","sessions.patch","sessions.reset",
              "chat.send","chat.abort","chat.history","agent.wait",
              "status","config.get","config.set","config.patch",
              "agents.files.get","agents.files.set",
              "exec.approvals.get",
              "wake","skills.status","models.list",
              "tasks.list",
              "cron.list","cron.add","cron.remove","cron.patch"],
              events: ["chat","presence","heartbeat","cron"] },
            snapshot: { health: { agents: allAgents, defaultAgentId: AGENT_ID },
              sessionDefaults: { mainKey: MAIN_KEY } },
            auth: { role: "operator", scopes: ["operator.admin","operator.approvals"] },
            policy: { tickIntervalMs: 30000 },
          },
        });
        return;
      }

      if (!connected) { send(resErr(id, "not_connected", "Send connect first.")); return; }

      try {
        const response = await handleMethod(method, params, id, sendEventFn);
        send(response);
      } catch (err) {
        const message = sanitizeErrorMessage(err);
        console.error(`[hermes-adapter] Error handling ${method}:`, message);
        send(resErr(id, "internal_error", message || "Internal error"));
      }
    });

    ws.on("close", () => activeSendEventFns.delete(sendEventFn));
    ws.on("error", (err) => {
      console.error("[hermes-adapter] WebSocket error:", sanitizeErrorMessage(err));
      activeSendEventFns.delete(sendEventFn);
    });
  });

  httpServer.listen(ADAPTER_PORT, "127.0.0.1", () => {
    console.log(`\n[hermes-adapter] ✓ Listening on ws://localhost:${ADAPTER_PORT}`);
    console.log(`[hermes-adapter] ✓ Forwarding to Hermes API at ${HERMES_API_URL}`);
    console.log(`[hermes-adapter] ✓ Model: ${HERMES_MODEL}`);
    console.log(`[hermes-adapter] ✓ Multi-agent orchestration: ENABLED`);
    console.log(`\nOpen Hermes3D → ws://localhost:${ADAPTER_PORT}\n`);
  });

  httpServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[hermes-adapter] Port ${ADAPTER_PORT} in use. Set HERMES_ADAPTER_PORT to change it.`);
    } else {
      console.error("[hermes-adapter] Server error:", sanitizeErrorMessage(err));
    }
    process.exit(1);
  });
}

if (require.main === module) {
  startAdapter();
}

module.exports = {
  handleMethod,
  startAdapter,
  // Exported for tests / lifecycle hooks (PR45 equivalents).
  buildAgentSystemPrompt,
  executeToolCall,
  loadAgentsFromDisk,
  loadAgentFilesFromDisk,
  loadGatewayConfigFromDisk,
  flushPersistence,
  registerPersistenceFlushOnSignals,
  resolveWorkspaceRelativePath,
  validateHermesWorkspace,
  realpathNearestExisting,
  hermesAllowlistRoot,
  defaultWorkspaceForAgentId,
};
