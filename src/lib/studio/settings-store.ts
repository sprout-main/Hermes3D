import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { resolveStateDir } from "@/lib/hermes/paths";
import {
  defaultStudioSettings,
  mergeStudioSettings,
  normalizeStudioSettings,
  type StudioGatewayAdapterType,
  type StudioGatewayProfile,
  type StudioGatewaySettings,
  type StudioSettings,
  type StudioSettingsPatch,
} from "@/lib/studio/settings";

// Studio settings are intentionally stored as a local JSON file for a single-user workflow.
// That includes gateway connection details, so treat the state directory as plaintext secret
// storage and document any changes to this threat model in README.md and SECURITY.md.
const SETTINGS_DIRNAME = "hermes3d";
const SETTINGS_FILENAME = "settings.json";
const HERMES_CONFIG_FILENAME = "hermes.json";
const DEFAULT_LOCAL_GATEWAY_PORT = 18789;

export const resolveStudioSettingsPath = () =>
  path.join(resolveStateDir(), SETTINGS_DIRNAME, SETTINGS_FILENAME);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object");

const buildGatewaySettings = (params: {
  adapterType: StudioGatewayAdapterType;
  url: string;
  token?: string;
  profiles?: Partial<Record<StudioGatewayAdapterType, StudioGatewayProfile>>;
}): StudioGatewaySettings => ({
  url: params.url,
  token: params.token ?? "",
  adapterType: params.adapterType,
  ...(params.profiles ? { profiles: params.profiles } : {}),
});

const buildLocalProfile = (url: string, token = ""): StudioGatewayProfile => ({ url, token });

const readHermesGatewayDefaults = (): StudioGatewaySettings | null => {
  try {
    const configPath = path.join(resolveStateDir(), HERMES_CONFIG_FILENAME);
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    const gateway = isRecord(parsed.gateway) ? parsed.gateway : null;
    if (!gateway) return null;
    const auth = isRecord(gateway.auth) ? gateway.auth : null;
    const token = typeof auth?.token === "string" ? auth.token.trim() : "";
    const port = typeof gateway.port === "number" && Number.isFinite(gateway.port) ? gateway.port : null;
    if (!token) return null;
    const url = port ? `ws://localhost:${port}` : `ws://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`;
    if (!url) return null;
    return buildGatewaySettings({
      adapterType: "hermes",
      url,
      token,
      profiles: {
        hermes: buildLocalProfile(url, token),
      },
    });
  } catch {
    return null;
  }
};

const normalizeAdapterType = (value: string | undefined): StudioGatewayAdapterType | null => {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized === "hermes" ||
    normalized === "hermes-agent" ||
    normalized === "demo" ||
    normalized === "local" ||
    normalized === "hermes3d" ||
    normalized === "custom"
  ) {
    return normalized;
  }
  return null;
};

const readPortBasedGatewayProfile = (
  adapterType: Extract<StudioGatewayAdapterType, "hermes" | "demo">,
  envKey: "HERMES_ADAPTER_PORT" | "DEMO_ADAPTER_PORT"
): StudioGatewayProfile | null => {
  const rawPort = process.env[envKey]?.trim();
  if (!rawPort) return null;
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isFinite(port) || port <= 0) return null;
  return buildLocalProfile(`ws://localhost:${port}`);
};

const buildEnvGatewayDefaults = (): StudioGatewaySettings | null => {
  const envUrl = process.env.HERMES3D_GATEWAY_URL?.trim();
  const envToken = process.env.HERMES3D_GATEWAY_TOKEN?.trim() ?? "";
  const envAdapterType =
    normalizeAdapterType(process.env.HERMES3D_GATEWAY_ADAPTER_TYPE) ?? "hermes";

  const hermesProfile = readPortBasedGatewayProfile("hermes", "HERMES_ADAPTER_PORT");
  const demoProfile = readPortBasedGatewayProfile("demo", "DEMO_ADAPTER_PORT");

  const profiles: Partial<Record<StudioGatewayAdapterType, StudioGatewayProfile>> = {};
  if (hermesProfile) profiles.hermes = hermesProfile;
  if (demoProfile) profiles.demo = demoProfile;

  if (envUrl) {
    profiles[envAdapterType] = buildLocalProfile(envUrl, envToken);
    return buildGatewaySettings({
      adapterType: envAdapterType,
      url: envUrl,
      token: envToken,
      profiles,
    });
  }

  const fallbackProfile = profiles.hermes ?? profiles.demo ?? null;
  if (!fallbackProfile) return null;
  const fallbackAdapterType = profiles.hermes ? "hermes" : "demo";
  return buildGatewaySettings({
    adapterType: fallbackAdapterType,
    url: fallbackProfile.url,
    token: fallbackProfile.token,
    profiles,
  });
};

const mergeGatewayProfiles = (
  base: StudioGatewaySettings,
  extra: StudioGatewaySettings | null
): StudioGatewaySettings => {
  if (!extra?.profiles) {
    return base;
  }
  const mergedProfiles: Partial<Record<StudioGatewayAdapterType, StudioGatewayProfile>> = {
    ...(base.profiles ?? {}),
  };
  for (const [adapterType, profile] of Object.entries(extra.profiles) as Array<
    [StudioGatewayAdapterType, StudioGatewayProfile | undefined]
  >) {
    if (!profile || mergedProfiles[adapterType]) {
      continue;
    }
    mergedProfiles[adapterType] = profile;
  }
  return {
    ...base,
    profiles: mergedProfiles,
  };
};

export const loadLocalGatewayDefaults = (): StudioGatewaySettings | null => {
  const fromFile = readHermesGatewayDefaults();
  const fromEnv = buildEnvGatewayDefaults();
  if (fromEnv) {
    return mergeGatewayProfiles(fromEnv, fromFile);
  }
  if (fromFile) {
    return fromFile;
  }
  // No local defaults exist in either source.
  return null;
};

const withLocalGatewayDefaults = (settings: StudioSettings): StudioSettings => {
  const gateway = loadLocalGatewayDefaults();
  return gateway ? { ...settings, gateway } : settings;
};

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

/** Normalized origin+path for URL-scoped token fallback (CR2-05). */
const normalizeGatewayOriginPath = (value: string): string | null => {
  const raw = value.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.toLowerCase();
    const host = LOOPBACK_HOSTNAMES.has(hostname) ? "localhost" : hostname;
    const port = parsed.port ? `:${parsed.port}` : "";
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${host}${port}${pathname}`;
  } catch {
    return raw;
  }
};

const gatewayUrlsMatch = (a: string, b: string): boolean => {
  const normalizedA = normalizeGatewayOriginPath(a);
  const normalizedB = normalizeGatewayOriginPath(b);
  return Boolean(normalizedA && normalizedB && normalizedA === normalizedB);
};

const quarantineCorruptSettingsFile = (settingsPath: string) => {
  const dir = path.dirname(settingsPath);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(
    dir,
    `${SETTINGS_FILENAME}.corrupt-${timestamp}.bak`
  );
  try {
    fs.renameSync(settingsPath, backupPath);
    // Retention of the quarantined file is the operator's responsibility;
    // the next save does not delete it. Restrict it best-effort (may contain
    // secrets) without failing the quarantine.
    try {
      fs.chmodSync(backupPath, 0o600);
    } catch {
      // Best-effort only (e.g. Windows may not honor POSIX modes).
    }
    console.warn(
      `[studio-settings] Corrupt settings file quarantined to ${backupPath}; returning defaults.`
    );
  } catch {
    console.warn(
      `[studio-settings] Corrupt settings file at ${settingsPath} could not be quarantined; returning defaults.`
    );
  }
};

const bestEffortFsync = (targetPath: string, flag: "r+" | "r") => {
  let fd: number | null = null;
  try {
    fd = fs.openSync(targetPath, flag);
    fs.fsyncSync(fd);
  } catch {
    // Best-effort only; fsync on the settings directory can throw on Windows.
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Best-effort close after a best-effort fsync.
      }
    }
  }
};

export const loadStudioSettings = (): StudioSettings => {
  const settingsPath = resolveStudioSettingsPath();
  if (!fs.existsSync(settingsPath)) {
    return withLocalGatewayDefaults(defaultStudioSettings());
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      quarantineCorruptSettingsFile(settingsPath);
      return withLocalGatewayDefaults(defaultStudioSettings());
    }
    throw error;
  }
  const settings = normalizeStudioSettings(parsed);
  if (!settings.gateway) {
    return withLocalGatewayDefaults(settings);
  }
  if (!settings.gateway.token) {
    const gatewayDefaults = loadLocalGatewayDefaults();
    if (gatewayDefaults) {
      // CR2-05: inject file/env fallback only when saved URL matches the
      // default/profile URL for this adapter (normalized origin+path), or
      // saved URL is empty. Remote custom URL must not get local token.
      const candidates: Array<{ url: string; token: string }> = [];
      const profile = gatewayDefaults.profiles?.[settings.gateway.adapterType];
      if (profile?.token) candidates.push(profile);
      if (
        gatewayDefaults.adapterType === settings.gateway.adapterType &&
        gatewayDefaults.token
      ) {
        candidates.push({ url: gatewayDefaults.url, token: gatewayDefaults.token });
      }
      const savedUrl = settings.gateway.url.trim();
      const fallbackToken = !savedUrl
        ? candidates[0]?.token ?? ""
        : candidates.find((candidate) =>
            gatewayUrlsMatch(savedUrl, candidate.url),
          )?.token ?? "";
      if (fallbackToken) {
        return {
          ...settings,
          gateway: { ...settings.gateway, token: fallbackToken },
        };
      }
    }
  }
  return settings;
};

export const saveStudioSettings = (next: StudioSettings) => {
  const settingsPath = resolveStudioSettingsPath();
  const dir = path.dirname(settingsPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  // Serialize before creating the temp file so a serialization error
  // leaves neither a temp file nor a touched settings file.
  const payload = JSON.stringify(next, null, 2);
  const tempPath = path.join(dir, `.settings.json.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(tempPath, payload, { encoding: "utf8", mode: 0o600 });
    bestEffortFsync(tempPath, "r+");
    fs.renameSync(tempPath, settingsPath);
    bestEffortFsync(dir, "r");
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // Best-effort cleanup; surface the original write/rename error.
    }
    throw error;
  }
};

export const applyStudioSettingsPatch = (patch: StudioSettingsPatch): StudioSettings => {
  const current = loadStudioSettings();
  const next = mergeStudioSettings(current, patch);
  saveStudioSettings(next);
  return next;
};
