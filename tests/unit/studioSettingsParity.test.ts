// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveStateDir } from "@/lib/hermes/paths";
import {
  STUDIO_GATEWAY_ADAPTER_TYPES,
  defaultStudioSettings,
  mergeStudioSettings,
  normalizeStudioSettings,
  resolveDefaultStudioGatewayProfile,
  type StudioSettings,
} from "@/lib/studio/settings";

const envOf = (value: Record<string, string | undefined>): NodeJS.ProcessEnv =>
  value as NodeJS.ProcessEnv;

const makeTempDir = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));

describe("hermes-agent profile round-trip", () => {
  it("lists all seven adapter types including hermes-agent and opencode", () => {
    expect(STUDIO_GATEWAY_ADAPTER_TYPES).toEqual([
      "hermes",
      "hermes-agent",
      "demo",
      "local",
      "hermes3d",
      "custom",
      "opencode",
    ]);
  });

  it("normalize preserves an opencode profile and defaults its URL", () => {
    const normalized = normalizeStudioSettings({
      gateway: {
        url: "ws://localhost:18789",
        token: "opencode-token",
        adapterType: "opencode",
        profiles: {
          opencode: { url: "ws://localhost:18789", token: "opencode-token" },
        },
      },
    });
    expect(normalized.gateway?.adapterType).toBe("opencode");
    expect(normalized.gateway?.profiles?.opencode).toEqual({
      url: "ws://localhost:18789",
      token: "opencode-token",
    });
    expect(resolveDefaultStudioGatewayProfile("opencode")).toEqual({
      url: "ws://localhost:18789",
      token: "",
    });
  });

  it("merge adds an opencode profile", () => {
    const current = normalizeStudioSettings({
      gateway: { url: "ws://localhost:18789", token: "", adapterType: "hermes" },
    });
    const merged = mergeStudioSettings(current, {
      gateway: {
        profiles: {
          opencode: { url: "ws://localhost:18789", token: "opencode-token" },
        },
      },
    });
    expect(merged.gateway?.profiles?.opencode).toEqual({
      url: "ws://localhost:18789",
      token: "opencode-token",
    });
  });

  it("normalize preserves a hermes-agent profile", () => {
    const normalized = normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token: "agent-token",
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
          hermes: { url: "ws://localhost:18789", token: "hermes-token" },
        },
      },
    });

    expect(normalized.gateway?.adapterType).toBe("hermes-agent");
    expect(normalized.gateway?.profiles?.["hermes-agent"]).toEqual({
      url: "http://localhost:9119",
      token: "agent-token",
    });
    expect(normalized.gateway?.profiles?.hermes).toEqual({
      url: "ws://localhost:18789",
      token: "hermes-token",
    });
  });

  it("merge adds a hermes-agent profile", () => {
    const current = normalizeStudioSettings({
      gateway: { url: "ws://localhost:18789", token: "", adapterType: "hermes" },
    });

    const merged = mergeStudioSettings(current, {
      gateway: {
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
        },
      },
    });

    expect(merged.gateway?.profiles?.["hermes-agent"]).toEqual({
      url: "http://localhost:9119",
      token: "agent-token",
    });
  });

  it("merge deletes a hermes-agent profile when patched to null", () => {
    const current = normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token: "agent-token",
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
        },
      },
    });

    const merged = mergeStudioSettings(current, {
      gateway: { profiles: { "hermes-agent": null } },
    });

    expect(merged.gateway?.profiles).toBeUndefined();
  });
});

describe("resolveStateDir (TS src/lib/hermes/paths)", () => {
  it("uses HERMES_STATE_DIR when set", () => {
    const stateDir = path.join(os.tmpdir(), "hermes3d-parity-state");
    expect(resolveStateDir(envOf({ HERMES_STATE_DIR: stateDir }))).toBe(
      path.resolve(stateDir)
    );
  });

  it("trims surrounding whitespace in HERMES_STATE_DIR", () => {
    const stateDir = path.join(os.tmpdir(), "hermes3d-parity-state");
    expect(resolveStateDir(envOf({ HERMES_STATE_DIR: `  ${stateDir}  ` }))).toBe(
      path.resolve(stateDir)
    );
  });

  it("falls back to ~/.hermes under the home dir when unset", () => {
    const home = os.tmpdir();
    expect(resolveStateDir(envOf({}), () => home)).toBe(path.join(home, ".hermes"));
  });

  it("falls back to ~/.hermes when HERMES_STATE_DIR is whitespace-only", () => {
    const home = os.tmpdir();
    expect(resolveStateDir(envOf({ HERMES_STATE_DIR: "   " }), () => home)).toBe(
      path.join(home, ".hermes")
    );
  });

  it("falls back to the OS temp dir when the home dir does not exist", () => {
    expect(
      resolveStateDir(envOf({}), () => path.join(os.tmpdir(), "hermes3d-no-such-home-xyz"))
    ).toBe(path.join(os.tmpdir(), ".hermes"));
  });

  it("expands a leading ~ in HERMES_STATE_DIR against the home dir", () => {
    const home = os.tmpdir();
    expect(resolveStateDir(envOf({ HERMES_STATE_DIR: "~/custom-state" }), () => home)).toBe(
      path.resolve(path.join(home, "custom-state"))
    );
  });
});

describe("state-dir parity between TS paths and server/studio-settings.js", () => {
  it("resolves the same state dir and settings path when HERMES_STATE_DIR is set", async () => {
    const { resolveStateDir: resolveJsStateDir, resolveStudioSettingsPath: resolveJsSettingsPath } =
      await import("../../server/studio-settings");
    const stateDir = path.join(os.tmpdir(), "hermes3d-parity-state");
    const env = envOf({ HERMES_STATE_DIR: stateDir });

    expect(resolveJsStateDir(env)).toBe(resolveStateDir(env));
    expect(resolveJsSettingsPath(env)).toBe(
      path.join(resolveStateDir(env), "hermes3d", "settings.json")
    );
  });

  it("resolves the same fallback state dir when HERMES_STATE_DIR is unset or blank", async () => {
    const { resolveStateDir: resolveJsStateDir } = await import(
      "../../server/studio-settings"
    );

    for (const env of [envOf({}), envOf({ HERMES_STATE_DIR: "   " })]) {
      expect(resolveJsStateDir(env)).toBe(resolveStateDir(env, () => os.homedir()));
    }
  });

  it("expands ~ identically against the real home dir", async () => {
    const { resolveStateDir: resolveJsStateDir } = await import(
      "../../server/studio-settings"
    );
    const env = envOf({ HERMES_STATE_DIR: "~/custom-state" });

    expect(resolveJsStateDir(env)).toBe(resolveStateDir(env, () => os.homedir()));
    expect(resolveJsStateDir(env)).toBe(
      path.resolve(path.join(os.homedir(), "custom-state"))
    );
  });
});

describe("JS resolver corrupt settings parity (server/studio-settings.js)", () => {
  let tempDir: string | null = null;

  const settingsPathIn = (dir: string) => path.join(dir, "hermes3d", "settings.json");

  afterEach(() => {
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("falls back to hermes.json defaults on corrupt settings.json without quarantining it", async () => {
    tempDir = makeTempDir("studio-settings-js-corrupt");
    const corruptContent = "{ not json secret-token-should-not-leak";
    fs.mkdirSync(path.dirname(settingsPathIn(tempDir)), { recursive: true });
    fs.writeFileSync(settingsPathIn(tempDir), corruptContent, "utf8");
    fs.writeFileSync(
      path.join(tempDir, "hermes.json"),
      JSON.stringify({ gateway: { port: 18790, auth: { token: "tok-local" } } }),
      "utf8"
    );

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { loadUpstreamGatewaySettings } = await import(
        "../../server/studio-settings"
      );

      expect(loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }))).toEqual({
        url: "ws://localhost:18790",
        token: "tok-local",
        adapterType: "hermes",
        settingsPath: settingsPathIn(tempDir),
      });
      // Read-only resolver: unlike the TS store, it must not rename/quarantine.
      expect(fs.readFileSync(settingsPathIn(tempDir), "utf8")).toBe(corruptContent);
      expect(warn).toHaveBeenCalled();
      const warned = warn.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(warned).not.toContain("secret-token-should-not-leak");
      expect(warned).not.toContain(corruptContent);
    } finally {
      warn.mockRestore();
    }
  });

  it("returns hardcoded defaults on corrupt hermes.json when settings.json is missing", async () => {
    tempDir = makeTempDir("studio-settings-js-corrupt-hermes");
    fs.writeFileSync(path.join(tempDir, "hermes.json"), "{ not json", "utf8");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { loadUpstreamGatewaySettings } = await import(
        "../../server/studio-settings"
      );

      expect(loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }))).toEqual({
        url: "ws://localhost:18789",
        token: "",
        adapterType: "hermes",
        settingsPath: settingsPathIn(tempDir),
      });
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});


describe("JS resolver gateway resolution parity CR2-06 (server/studio-settings.js)", () => {
  let tempDir: string | null = null;
  const settingsPathIn = (dir: string) => path.join(dir, "hermes3d", "settings.json");
  const writeSettings = (dir: string, gateway: unknown) => {
    fs.mkdirSync(path.dirname(settingsPathIn(dir)), { recursive: true });
    fs.writeFileSync(settingsPathIn(dir), JSON.stringify({ gateway }), "utf8");
  };
  const writeHermes = (dir: string, value: unknown) => {
    fs.writeFileSync(path.join(dir, "hermes.json"), JSON.stringify(value), "utf8");
  };
  afterEach(() => {
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("normalizes adapterType case Hermes-Agent and HERMES", async () => {
    tempDir = makeTempDir("studio-settings-js-adapter-case");
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    const env = envOf({ HERMES_STATE_DIR: tempDir });
    writeSettings(tempDir, { url: "http://localhost:9119", token: "agent-token", adapterType: "Hermes-Agent" });
    expect(loadUpstreamGatewaySettings(env)).toEqual({
      url: "http://localhost:9119",
      token: "agent-token",
      adapterType: "hermes-agent",
      settingsPath: settingsPathIn(tempDir),
    });
    writeHermes(tempDir, { gateway: { port: 18789, auth: { token: "file-token" } } });
    writeSettings(tempDir, { url: "ws://localhost:18789", token: "", adapterType: "HERMES" });
    expect(loadUpstreamGatewaySettings(env)).toEqual({
      url: "ws://localhost:18789",
      token: "file-token",
      adapterType: "hermes",
      settingsPath: settingsPathIn(tempDir),
    });
  });

  it("selects env profile token when saved URL matches the env profile URL", async () => {
    tempDir = makeTempDir("studio-settings-js-profile-token");
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    const env = envOf({
      HERMES_STATE_DIR: tempDir,
      HERMES3D_GATEWAY_URL: "ws://localhost:18888",
      HERMES3D_GATEWAY_TOKEN: "env-token",
      HERMES3D_GATEWAY_ADAPTER_TYPE: "Demo",
    });
    expect(loadUpstreamGatewaySettings(env)).toEqual({
      url: "ws://localhost:18888",
      token: "env-token",
      adapterType: "demo",
      settingsPath: settingsPathIn(tempDir),
    });
    writeSettings(tempDir, { url: "ws://localhost:18888", token: "", adapterType: "demo" });
    expect(loadUpstreamGatewaySettings(env).token).toBe("env-token");
  });

  it("selects the saved profile token when the primary URL is empty", async () => {
    tempDir = makeTempDir("studio-settings-js-saved-profile");
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    writeSettings(tempDir, {
      url: "",
      token: "",
      adapterType: "demo",
      profiles: { demo: { url: "ws://localhost:18791", token: "demo-profile-token" } },
    });
    expect(loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }))).toEqual({
      url: "ws://localhost:18791",
      token: "demo-profile-token",
      adapterType: "demo",
      settingsPath: settingsPathIn(tempDir),
    });
  });

  it("defaults port to 18789 when hermes.json port is missing", async () => {
    tempDir = makeTempDir("studio-settings-js-missing-port");
    writeHermes(tempDir, { gateway: { auth: { token: "tok-noport" } } });
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    expect(loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }))).toEqual({
      url: "ws://localhost:18789",
      token: "tok-noport",
      adapterType: "hermes",
      settingsPath: settingsPathIn(tempDir),
    });
  });

  it("uses lastKnownGood when the primary URL is invalid", async () => {
    tempDir = makeTempDir("studio-settings-js-last-known-good");
    writeSettings(tempDir, {
      url: "not a url",
      token: "bad-token",
      adapterType: "hermes",
      lastKnownGood: { url: "ws://localhost:18790", token: "good-token", adapterType: "demo" },
    });
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    expect(loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }))).toEqual({
      url: "ws://localhost:18790",
      token: "good-token",
      adapterType: "demo",
      settingsPath: settingsPathIn(tempDir),
    });
  });

  it("preserves an opencode adapterType (any case) and profile token", async () => {
    tempDir = makeTempDir("studio-settings-js-opencode");
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    const env = envOf({ HERMES_STATE_DIR: tempDir });
    writeSettings(tempDir, {
      url: "ws://localhost:18789",
      token: "opencode-token",
      adapterType: "OpenCode",
      profiles: { opencode: { url: "ws://localhost:18789", token: "opencode-token" } },
    });
    expect(loadUpstreamGatewaySettings(env)).toEqual({
      url: "ws://localhost:18789",
      token: "opencode-token",
      adapterType: "opencode",
      settingsPath: settingsPathIn(tempDir),
    });
  });

  it("does not inject the local token into a remote URL with an empty token (CR2-05)", async () => {
    tempDir = makeTempDir("studio-settings-js-remote-no-token");
    writeHermes(tempDir, { gateway: { port: 18789, auth: { token: "file-token" } } });
    writeSettings(tempDir, { url: "wss://remote.example.com/gateway", token: "", adapterType: "hermes" });
    const { loadUpstreamGatewaySettings } = await import("../../server/studio-settings");
    const resolved = loadUpstreamGatewaySettings(envOf({ HERMES_STATE_DIR: tempDir }));
    expect(resolved.url).toBe("wss://remote.example.com/gateway");
    expect(resolved.token).toBe("");
  });
});

describe("saveStudioSettings atomic write", () => {
  const priorStateDir = process.env.HERMES_STATE_DIR;
  const priorGatewayEnv = {
    HERMES3D_GATEWAY_URL: process.env.HERMES3D_GATEWAY_URL,
    HERMES3D_GATEWAY_TOKEN: process.env.HERMES3D_GATEWAY_TOKEN,
    HERMES3D_GATEWAY_ADAPTER_TYPE: process.env.HERMES3D_GATEWAY_ADAPTER_TYPE,
    HERMES_ADAPTER_PORT: process.env.HERMES_ADAPTER_PORT,
    DEMO_ADAPTER_PORT: process.env.DEMO_ADAPTER_PORT,
  };
  let tempDir: string | null = null;

  const settingsPathIn = (dir: string) => path.join(dir, "hermes3d", "settings.json");
  const settingsDirIn = (dir: string) => path.join(dir, "hermes3d");

  const restoreGatewayEnv = () => {
    for (const [key, value] of Object.entries(priorGatewayEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };

  const clearGatewayEnvDefaults = () => {
    for (const key of Object.keys(priorGatewayEnv)) {
      delete process.env[key];
    }
  };

  const writeHermesJsonDefaults = (dir: string, token: string) => {
    fs.writeFileSync(
      path.join(dir, "hermes.json"),
      JSON.stringify({ gateway: { port: 18789, auth: { token } } }),
      "utf8"
    );
  };

  afterEach(() => {
    if (priorStateDir === undefined) {
      delete process.env.HERMES_STATE_DIR;
    } else {
      process.env.HERMES_STATE_DIR = priorStateDir;
    }
    restoreGatewayEnv();
    vi.resetModules();
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  const sampleSettings = (token: string) =>
    normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token,
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token },
        },
      },
    });

  it("writes settings.json with no temp file left behind, and overwrites on a second save", async () => {
    tempDir = makeTempDir("studio-settings-atomic");
    process.env.HERMES_STATE_DIR = tempDir;
    const { saveStudioSettings } = await import("../../src/lib/studio/settings-store");

    saveStudioSettings(sampleSettings("first-token"));

    const settingsPath = settingsPathIn(tempDir);
    expect(fs.existsSync(settingsPath)).toBe(true);
    const onDisk = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as StudioSettings;
    expect(onDisk.gateway?.profiles?.["hermes-agent"]).toEqual({
      url: "http://localhost:9119",
      token: "first-token",
    });
    expect(fs.readdirSync(settingsDirIn(tempDir))).toEqual(["settings.json"]);

    saveStudioSettings(sampleSettings("second-token"));

    const overwritten = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as StudioSettings;
    expect(overwritten.gateway?.token).toBe("second-token");
    expect(fs.readdirSync(settingsDirIn(tempDir))).toEqual(["settings.json"]);
  });

  it("leaves the existing settings file untouched and leaves no temp file when serialization fails", async () => {
    tempDir = makeTempDir("studio-settings-atomic-fail");
    process.env.HERMES_STATE_DIR = tempDir;
    const { saveStudioSettings } = await import("../../src/lib/studio/settings-store");

    saveStudioSettings(sampleSettings("kept-token"));
    const settingsPath = settingsPathIn(tempDir);
    const before = fs.readFileSync(settingsPath, "utf8");

    const circular: Record<string, unknown> = { ...sampleSettings("kept-token") };
    circular.self = circular;
    expect(() =>
      saveStudioSettings(circular as unknown as StudioSettings)
    ).toThrow(TypeError);

    expect(fs.readFileSync(settingsPath, "utf8")).toBe(before);
    expect(fs.readdirSync(settingsDirIn(tempDir))).toEqual(["settings.json"]);
  });

  it("preserves a hermes-agent profile, token, and lastKnownGood through save/load", async () => {
    tempDir = makeTempDir("studio-settings-hermes-agent-roundtrip");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );

    const settings = normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token: "agent-token",
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
          hermes: { url: "ws://localhost:18789", token: "hermes-profile-token" },
        },
        lastKnownGood: {
          url: "http://localhost:9119",
          token: "agent-token",
          adapterType: "hermes-agent",
        },
      },
    });

    saveStudioSettings(settings);
    expect(loadStudioSettings().gateway).toEqual(settings.gateway);
  });

  it("preserves an opencode profile, token, and lastKnownGood through save/load", async () => {
    tempDir = makeTempDir("studio-settings-opencode-roundtrip");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );
    const settings = normalizeStudioSettings({
      gateway: {
        url: "ws://localhost:18789",
        token: "opencode-token",
        adapterType: "opencode",
        profiles: {
          opencode: { url: "ws://localhost:18789", token: "opencode-token" },
        },
        lastKnownGood: {
          url: "ws://localhost:18789",
          token: "opencode-token",
          adapterType: "opencode",
        },
      },
    });
    saveStudioSettings(settings);
    expect(loadStudioSettings().gateway).toEqual(settings.gateway);
  });

  it("does not inject the hermes default token into a hermes-agent gateway with an empty token", async () => {
    tempDir = makeTempDir("studio-settings-hermes-agent-empty-token");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );

    const settings = normalizeStudioSettings({
      gateway: {
        url: "http://localhost:9119",
        token: "",
        adapterType: "hermes-agent",
        profiles: {
          "hermes-agent": { url: "http://localhost:9119", token: "agent-profile-token" },
        },
        lastKnownGood: {
          url: "http://localhost:9119",
          token: "agent-profile-token",
          adapterType: "hermes-agent",
        },
      },
    });

    saveStudioSettings(settings);
    const loaded = loadStudioSettings();
    expect(loaded.gateway?.token).toBe("");
    expect(loaded.gateway?.profiles).toEqual(settings.gateway?.profiles);
    expect(loaded.gateway?.lastKnownGood).toEqual(settings.gateway?.lastKnownGood);
  });

  it("does not inject the hermes default token into an unrelated custom adapter", async () => {
    tempDir = makeTempDir("studio-settings-custom-empty-token");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );

    const settings = normalizeStudioSettings({
      gateway: {
        url: "ws://localhost:9999",
        token: "",
        adapterType: "custom",
        profiles: {
          custom: { url: "ws://localhost:9999", token: "" },
          "hermes-agent": { url: "http://localhost:9119", token: "agent-token" },
        },
        lastKnownGood: {
          url: "ws://localhost:9999",
          token: "custom-good-token",
          adapterType: "custom",
        },
      },
    });

    saveStudioSettings(settings);
    const loaded = loadStudioSettings();
    expect(loaded.gateway?.token).toBe("");
    expect(loaded.gateway?.profiles).toEqual(settings.gateway?.profiles);
    expect(loaded.gateway?.lastKnownGood).toEqual(settings.gateway?.lastKnownGood);
  });

  it("injects the hermes default token for a matching hermes adapter while preserving profiles", async () => {
    tempDir = makeTempDir("studio-settings-hermes-matching-token");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );

    const settings = normalizeStudioSettings({
      gateway: {
        url: "ws://localhost:18789",
        token: "",
        adapterType: "hermes",
        profiles: {
          hermes: { url: "ws://localhost:18789", token: "" },
          demo: { url: "ws://localhost:18790", token: "" },
        },
        lastKnownGood: {
          url: "ws://localhost:18789",
          token: "stored-good-token",
          adapterType: "hermes",
        },
      },
    });

    saveStudioSettings(settings);
    const loaded = loadStudioSettings();
    expect(loaded.gateway?.token).toBe("hermes-file-token");
    expect(loaded.gateway?.profiles).toEqual(settings.gateway?.profiles);
    expect(loaded.gateway?.lastKnownGood).toEqual(settings.gateway?.lastKnownGood);
  });


  it("does not inject the local hermes token into a remote custom URL with an empty token (CR2-05)", async () => {
    tempDir = makeTempDir("studio-settings-remote-no-token");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );
    const settings = normalizeStudioSettings({
      gateway: {
        url: "wss://remote.example.com/gateway",
        token: "",
        adapterType: "hermes",
        profiles: {
          hermes: { url: "wss://remote.example.com/gateway", token: "" },
        },
      },
    });
    saveStudioSettings(settings);
    expect(loadStudioSettings().gateway?.token).toBe("");
  });

  it("injects the local token on a normalized loopback origin+path match (CR2-05)", async () => {
    tempDir = makeTempDir("studio-settings-loopback-match");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    writeHermesJsonDefaults(tempDir, "hermes-file-token");
    const { loadStudioSettings, saveStudioSettings } = await import(
      "../../src/lib/studio/settings-store"
    );
    const settings = normalizeStudioSettings({
      gateway: {
        url: "ws://127.0.0.1:18789/",
        token: "",
        adapterType: "hermes",
      },
    });
    saveStudioSettings(settings);
    expect(loadStudioSettings().gateway?.token).toBe("hermes-file-token");
  });

  it.runIf(process.platform !== "win32")(
    "creates the settings dir and file with restrictive modes",
    async () => {
      tempDir = makeTempDir("studio-settings-modes");
      process.env.HERMES_STATE_DIR = tempDir;
      const { saveStudioSettings } = await import("../../src/lib/studio/settings-store");

      saveStudioSettings(sampleSettings("mode-token"));

      expect(fs.statSync(settingsDirIn(tempDir)).mode & 0o777).toBe(0o700);
      expect(fs.statSync(settingsPathIn(tempDir)).mode & 0o777).toBe(0o600);
    }
  );

  it("quarantines corrupt settings JSON on load and returns defaults", async () => {
    tempDir = makeTempDir("studio-settings-corrupt");
    process.env.HERMES_STATE_DIR = tempDir;
    clearGatewayEnvDefaults();
    fs.mkdirSync(settingsDirIn(tempDir), { recursive: true });
    fs.writeFileSync(settingsPathIn(tempDir), "{ not json", "utf8");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { loadStudioSettings, saveStudioSettings } = await import(
        "../../src/lib/studio/settings-store"
      );

      expect(loadStudioSettings()).toEqual(defaultStudioSettings());
      expect(fs.existsSync(settingsPathIn(tempDir))).toBe(false);

      const backups = fs
        .readdirSync(settingsDirIn(tempDir))
        .filter((name) => /^settings\.json\.corrupt-.+\.bak$/.test(name));
      expect(backups).toHaveLength(1);
      const backupPath = path.join(settingsDirIn(tempDir), backups[0] ?? "");
      expect(fs.readFileSync(backupPath, "utf8")).toBe("{ not json");
      expect(warn).toHaveBeenCalled();

      // Defaults are returned in memory only; the next save writes a fresh file.
      saveStudioSettings(sampleSettings("fresh-token"));
      const fresh = JSON.parse(fs.readFileSync(settingsPathIn(tempDir), "utf8")) as StudioSettings;
      expect(fresh.gateway?.token).toBe("fresh-token");
    } finally {
      warn.mockRestore();
    }
  });
});
