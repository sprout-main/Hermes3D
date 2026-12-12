const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const STATE_DIRNAME = ".hermes";

const resolveUserPath = (input) => {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("~")) {
    const expanded = trimmed.replace(/^~(?=$|[\\/])/, os.homedir());
    return path.resolve(expanded);
  }
  return path.resolve(trimmed);
};

const resolveDefaultHomeDir = () => {
  const home = os.homedir();
  if (home) {
    try {
      if (fs.existsSync(home)) return home;
    } catch {}
  }
  return os.tmpdir();
};

const resolveStateDir = (env = process.env) => {
  const override = env.HERMES_STATE_DIR?.trim();
  if (override) return resolveUserPath(override);
  return path.join(resolveDefaultHomeDir(), STATE_DIRNAME);
};

const resolveStudioSettingsPath = (env = process.env) => {
  return path.join(resolveStateDir(env), "hermes3d", "settings.json");
};

const readJsonFile = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Read-only resolver: warn (without file content/tokens) and fall back
      // to defaults. Deliberately does NOT rename/quarantine the file here,
      // unlike the TS settings-store writer, to avoid racing that writer;
      // the TS store quarantines corrupt settings.json on its next load.
      console.warn(
        `[studio-settings] Failed to parse JSON file at ${filePath}; returning null.`
      );
      return null;
    }
    throw error;
  }
};


const DEFAULT_GATEWAY_URL = "ws://localhost:18789";
const DEFAULT_LOCAL_GATEWAY_PORT = 18789;
const HERMES_CONFIG_FILENAME = "hermes.json";
const ADAPTER_TYPES = new Set(["hermes", "hermes-agent", "demo", "local", "hermes3d", "custom", "opencode"]);
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

const isRecord = (value) => Boolean(value && typeof value === "object");

const normalizeAdapterTypeOrNull = (value) => {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return ADAPTER_TYPES.has(normalized) ? normalized : null;
};

const normalizeAdapterType = (value, fallback = "hermes") =>
  normalizeAdapterTypeOrNull(value) ?? fallback;

const trimString = (value) => (typeof value === "string" ? value.trim() : "");

const validGatewayUrl = (value) => {
  const raw = trimString(value);
  if (!raw) return "";
  try {
    new URL(raw);
    return raw;
  } catch {
    return "";
  }
};

const normalizeOriginPath = (value) => {
  const raw = trimString(value);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.toLowerCase();
    const host = LOOPBACK_HOSTNAMES.has(hostname) ? "localhost" : hostname;
    const port = parsed.port ? ":" + parsed.port : "";
    let pathname = parsed.pathname;
    while (pathname.length > 1 && pathname.endsWith("/")) {
      pathname = pathname.slice(0, -1);
    }
    if (pathname === "/") pathname = "";
    return parsed.protocol + "//" + host + port + pathname;
  } catch {
    return raw;
  }
};

const gatewayUrlsMatch = (a, b) => {
  const normalizedA = normalizeOriginPath(a);
  const normalizedB = normalizeOriginPath(b);
  return Boolean(normalizedA && normalizedB && normalizedA === normalizedB);
};

const normalizeGatewayProfile = (value) => {
  if (!isRecord(value)) return null;
  const url = validGatewayUrl(value.url);
  if (!url) return null;
  return { url, token: trimString(value.token) };
};

const normalizeGatewayProfiles = (value) => {
  const profiles = {};
  if (!isRecord(value)) return profiles;
  for (const [key, profileRaw] of Object.entries(value)) {
    const adapterType = normalizeAdapterTypeOrNull(key);
    if (!adapterType) continue;
    const profile = normalizeGatewayProfile(profileRaw);
    if (profile) profiles[adapterType] = profile;
  }
  return profiles;
};

const normalizeConnectionState = (value) => {
  if (!isRecord(value)) return null;
  const url = validGatewayUrl(value.url);
  if (!url) return null;
  return {
    url,
    token: trimString(value.token),
    adapterType: normalizeAdapterType(value.adapterType, "hermes"),
  };
};

const readPortBasedGatewayProfile = (env, envKey) => {
  const rawPort = trimString(env[envKey]);
  if (!rawPort) return null;
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isFinite(port) || port <= 0) return null;
  return { url: "ws://localhost:" + port, token: "" };
};

// Mirror TS buildEnvGatewayDefaults (settings-store.ts). NEXT_PUBLIC_GATEWAY_URL
// is a client-only default in GatewayClient and is not used by the TS store,
// so it is deliberately not mirrored in this server resolver.
const buildEnvGatewayDefaults = (env = process.env) => {
  const envUrl = trimString(env.HERMES3D_GATEWAY_URL);
  const envToken = trimString(env.HERMES3D_GATEWAY_TOKEN);
  const envAdapterType = normalizeAdapterType(env.HERMES3D_GATEWAY_ADAPTER_TYPE, "hermes");
  const profiles = {};
  const hermesProfile = readPortBasedGatewayProfile(env, "HERMES_ADAPTER_PORT");
  const demoProfile = readPortBasedGatewayProfile(env, "DEMO_ADAPTER_PORT");
  if (hermesProfile) profiles.hermes = hermesProfile;
  if (demoProfile) profiles.demo = demoProfile;
  if (envUrl) {
    profiles[envAdapterType] = { url: envUrl, token: envToken };
    return { url: envUrl, token: envToken, adapterType: envAdapterType, profiles };
  }
  const fallbackProfile = profiles.hermes ?? profiles.demo ?? null;
  if (!fallbackProfile) return null;
  const fallbackAdapterType = profiles.hermes ? "hermes" : "demo";
  return {
    url: fallbackProfile.url,
    token: fallbackProfile.token,
    adapterType: fallbackAdapterType,
    profiles,
  };
};

const readHermesGatewayDefaults = (env = process.env) => {
  try {
    const stateDir = resolveStateDir(env);
    const configPath = path.join(stateDir, HERMES_CONFIG_FILENAME);
    const parsed = readJsonFile(configPath);
    if (!isRecord(parsed)) return null;
    const gateway = isRecord(parsed.gateway) ? parsed.gateway : null;
    if (!gateway) return null;
    const auth = isRecord(gateway.auth) ? gateway.auth : null;
    const token = trimString(auth?.token);
    if (!token) return null;
    const port =
      typeof gateway.port === "number" && Number.isFinite(gateway.port) && gateway.port > 0
        ? gateway.port
        : DEFAULT_LOCAL_GATEWAY_PORT;
    const url = "ws://localhost:" + port;
    return {
      url,
      token,
      adapterType: "hermes",
      profiles: { hermes: { url, token } },
    };
  } catch {
    return null;
  }
};

const loadLocalGatewayDefaults = (env = process.env) => {
  const fromFile = readHermesGatewayDefaults(env);
  const fromEnv = buildEnvGatewayDefaults(env);
  if (fromEnv) {
    const profiles = { ...(fromFile?.profiles ?? {}), ...(fromEnv.profiles ?? {}) };
    return { ...fromEnv, profiles };
  }
  return fromFile;
};

// CR2-05 (mirrors TS): fallback token only on normalized origin+path match.
const scopedFallbackToken = ({ url, adapterType, localDefaults }) => {
  if (!localDefaults) return "";
  const candidates = [];
  const profile = localDefaults.profiles?.[adapterType];
  if (profile?.token) candidates.push(profile);
  if (normalizeAdapterType(localDefaults.adapterType) === adapterType) {
    if (localDefaults.token) {
      candidates.push({ url: localDefaults.url, token: localDefaults.token });
    }
  }
  const matched = candidates.find((candidate) => gatewayUrlsMatch(url, candidate.url));
  return matched ? matched.token : "";
};

const loadUpstreamGatewaySettings = (env = process.env) => {
  const settingsPath = resolveStudioSettingsPath(env);
  const parsed = readJsonFile(settingsPath);
  const gateway = isRecord(parsed?.gateway) ? parsed.gateway : null;
  const savedUrl = validGatewayUrl(gateway?.url);
  const savedToken = trimString(gateway?.token);
  const rawAdapterType = normalizeAdapterTypeOrNull(gateway?.adapterType);
  const savedProfiles = normalizeGatewayProfiles(gateway?.profiles);
  const lastKnownGood = normalizeConnectionState(gateway?.lastKnownGood);
  const localDefaults = loadLocalGatewayDefaults(env);

  if (savedUrl) {
    const adapterType = rawAdapterType ?? "hermes";
    const token =
      savedToken ||
      scopedFallbackToken({ url: savedUrl, adapterType, localDefaults });
    return { url: savedUrl, token, adapterType, settingsPath };
  }

  const selectedAdapterType =
    rawAdapterType ??
    lastKnownGood?.adapterType ??
    normalizeAdapterTypeOrNull(localDefaults?.adapterType) ??
    "hermes";

  const savedProfile = savedProfiles[selectedAdapterType];
  if (savedProfile?.url) {
    const token =
      savedProfile.token ||
      scopedFallbackToken({
        url: savedProfile.url,
        adapterType: selectedAdapterType,
        localDefaults,
      });
    return { url: savedProfile.url, token, adapterType: selectedAdapterType, settingsPath };
  }

  if (lastKnownGood?.url) {
    const token =
      lastKnownGood.token ||
      scopedFallbackToken({
        url: lastKnownGood.url,
        adapterType: lastKnownGood.adapterType,
        localDefaults,
      });
    return {
      url: lastKnownGood.url,
      token,
      adapterType: lastKnownGood.adapterType,
      settingsPath,
    };
  }

  if (localDefaults) {
    const localProfile = localDefaults.profiles?.[selectedAdapterType];
    if (localProfile?.url) {
      return {
        url: localProfile.url,
        token: localProfile.token || "",
        adapterType: selectedAdapterType,
        settingsPath,
      };
    }
    if (localDefaults.url) {
      return {
        url: localDefaults.url,
        token: localDefaults.token || "",
        adapterType: normalizeAdapterType(localDefaults.adapterType),
        settingsPath,
      };
    }
  }

  return { url: DEFAULT_GATEWAY_URL, token: "", adapterType: selectedAdapterType, settingsPath };
};

module.exports = {
  resolveStateDir,
  resolveStudioSettingsPath,
  loadUpstreamGatewaySettings,
};
