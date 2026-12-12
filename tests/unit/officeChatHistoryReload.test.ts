// Office chat must reattach to the persisted backend session on open:
// opening the chat (page reload included) triggers a full history sync
// for the focused agent instead of rendering an empty greeting, and the
// panel Load-more control refetches with a larger limit instead of a
// no-op. The backend session itself is persisted by the gateway adapter
// (one main session per agent); this guards the UI wiring that loads it.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");
const readSource = (relativePath: string): string =>
  readFileSync(resolve(REPO_ROOT, relativePath), "utf8");

const readOfficeScreen = (): string =>
  readSource("src/features/office/screens/OfficeScreen.tsx");

describe("office chat history reload (OfficeScreen)", () => {
  it("loads persisted history when the focused chat agent opens", () => {
    const screen = readOfficeScreen();
    expect(screen).toContain(
      "resolveRuntimeSyncFocusedHistoryLoadIntent",
    );
    expect(screen).toContain("runtimeSyncHistoryLoadKey");
    const effectStart = screen.indexOf("attemptFocusedHistoryLoad");
    expect(effectStart).toBeGreaterThan(-1);
    const effectSlice = screen.slice(
      effectStart,
      screen.indexOf("focusedChatAgentId", effectStart),
    );
    expect(effectSlice).toContain('reason: "focus-open"');
    expect(effectSlice).toContain("requestAgentHistoryRefresh");
  });

  it("wires the chat panel load-more control to a real history refetch", () => {
    const screen = readOfficeScreen();
    const panelStart = screen.indexOf("<AgentChatPanel");
    expect(panelStart).toBeGreaterThan(-1);
    const panelSlice = screen.slice(
      panelStart,
      screen.indexOf("onNewSession", panelStart),
    );
    expect(panelSlice).toContain("onLoadMoreHistory=");
    expect(panelSlice).not.toContain("onLoadMoreHistory={() => {}}");
    expect(panelSlice).toContain("resolveRuntimeSyncLoadMoreHistoryLimit");
    expect(panelSlice).toContain("requestAgentHistoryRefresh");
    expect(panelSlice).toContain('reason: "focus-open"');
    expect(panelSlice).toContain("limit: nextLimit");
  });

  it("refreshes history through the sync operation, not the preview-only branch", () => {
    const screen = readOfficeScreen();
    // The focus-open path must omit sessionKey so requestAgentHistoryRefresh
    // takes the full runHistorySyncOperation branch (transcript merge)
    // rather than the preview-only transport branch.
    expect(screen).toContain("runHistorySyncOperation({");
    expect(screen).toContain("requestedLimit: params.limit");
    expect(screen).toContain('"focus-open"');
  });
});
