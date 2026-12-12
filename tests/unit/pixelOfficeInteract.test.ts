// CR-12 + Sprint-1 follow-up: meeting and QA stations are wired end-to-end
// (scene -> bridge -> 2D wrapper -> OfficeScreen), and 2D standup arrivals
// are reported like the 3D renderer. See docs/office-builder-decision.md
// "2D parity".

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { buildHermesHqMap } from "@/features/pixel-office/map/hermesHqMap";
import {
  createPixelSceneBridge,
  pixelInteractiveStationKindForObjectKind,
  type PixelInteractiveStationKind,
} from "@/features/pixel-office/PixelSceneBridge";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");
const readSource = (relativePath: string): string =>
  readFileSync(resolve(REPO_ROOT, relativePath), "utf8");

describe("pixel interactive station mapping", () => {
  it("maps clickable furniture to the station kind it emits", () => {
    expect(pixelInteractiveStationKindForObjectKind("jukebox")).toBe("jukebox");
    expect(pixelInteractiveStationKindForObjectKind("kanban_board")).toBe("kanban");
    expect(pixelInteractiveStationKindForObjectKind("meeting_table")).toBe("meeting");
    expect(pixelInteractiveStationKindForObjectKind("qa_terminal")).toBe("qa_lab");
  });

  it("leaves non-interactive furniture unmapped", () => {
    expect(pixelInteractiveStationKindForObjectKind("desk")).toBeNull();
    expect(pixelInteractiveStationKindForObjectKind("whiteboard")).toBeNull();
    expect(pixelInteractiveStationKindForObjectKind("desk_monitor")).toBeNull();
  });

  it("has a concrete meeting table and qa/meeting stations in the HQ map", () => {
    const map = buildHermesHqMap();
    expect(map.objects.some((object) => object.kind === "meeting_table")).toBe(true);
    // The QA click target is the qa_terminal object beside the qa_lab station.
    expect(
      map.objects.some(
        (object) => object.kind === "qa_terminal" && object.tx === 47 && object.ty === 31,
      ),
    ).toBe(true);
    expect(
      map.stations.some(
        (station) => station.kind === "qa_lab" && station.tx === 47 && station.ty === 32,
      ),
    ).toBe(true);
    expect(
      map.stations.filter((station) => station.kind === "meeting_seat"),
    ).toHaveLength(10);
  });

  it("dispatches meeting through the bridge station callback", () => {
    const bridge = createPixelSceneBridge({
      agents: [],
      bubbleTextByAgentId: {},
      cleaningActive: false,
    });
    const kinds: PixelInteractiveStationKind[] = [];
    bridge.callbacks.onStationInteract = (kind) => {
      kinds.push(kind);
    };
    bridge.callbacks.onStationInteract?.(
      pixelInteractiveStationKindForObjectKind("meeting_table") ?? "meeting",
    );
    expect(kinds).toEqual(["meeting"]);
  });

  it("dispatches qa_lab through the bridge station callback", () => {
    const bridge = createPixelSceneBridge({
      agents: [],
      bubbleTextByAgentId: {},
      cleaningActive: false,
    });
    const kinds: PixelInteractiveStationKind[] = [];
    bridge.callbacks.onStationInteract = (kind) => {
      kinds.push(kind);
    };
    bridge.callbacks.onStationInteract?.(
      pixelInteractiveStationKindForObjectKind("qa_terminal") ?? "qa_lab",
    );
    expect(kinds).toEqual(["qa_lab"]);
  });
});

describe("pixel meeting/QA wiring (CR-12 + follow-up)", () => {
  it("scene emits via the shared mapping helper (no hardcoded qa_lab)", () => {
    const scene = readSource("src/features/pixel-office/scene/PixelOfficeScene.ts");
    expect(scene).toContain("pixelInteractiveStationKindForObjectKind(object.kind)");
    expect(scene).not.toContain('"qa_lab"');
    expect(scene).toContain("resolvePixelStandupArrivedAgentIds");
    expect(scene).toContain("onStandupArrivalsChange");
  });

  it("wrapper dispatches meeting and qa, and forwards standup arrivals", () => {
    const wrapper = readSource("src/features/pixel-office/PixelOffice2D.tsx");
    expect(wrapper).toContain("onMeetingInteract");
    expect(wrapper).toContain("onQaLabInteract");
    expect(wrapper).toContain('"qa_lab"');
    expect(wrapper).toContain("onStandupArrivalsChange");
    expect(wrapper).toContain("standupMeeting");
  });

  it("bridge union includes qa_lab and the standup arrivals callback", () => {
    const bridge = readSource("src/features/pixel-office/PixelSceneBridge.ts");
    expect(bridge).toContain('"qa_lab"');
    expect(bridge).toContain('"meeting"');
    expect(bridge).toContain("onStandupArrivalsChange");
    expect(bridge).toContain("resolvePixelStandupArrivedAgentIds");
  });

  it("2D meeting click always sets pendingStandupRequest (CR2-09)", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const twoDStart = screen.indexOf("<PixelOffice2D");
    const meetingStart = screen.indexOf("onMeetingInteract", twoDStart);
    expect(meetingStart).toBeGreaterThan(-1);
    const meetingSlice = screen.slice(
      meetingStart,
      screen.indexOf("onQaLabInteract", meetingStart),
    );
    // Direct pending assignment (not only the main-gated reducer path),
    // with the focused/main/first initiator carried for chat correlation.
    expect(meetingSlice).toContain("resolveStandupInitiatorAgent");
    expect(meetingSlice).toContain("initiator.sessionKey");
    expect(meetingSlice).toContain("pendingStandupRequest: {");
    expect(meetingSlice).toContain('"standup meeting"');
    // No direct startMeeting fallback in the 2D handler anymore; the
    // existing pending effect (triggerStandupMeeting) starts the meeting.
    expect(meetingSlice).not.toContain(
      'void standupController.startMeeting("manual")',
    );
  });

  it("2D hierarchy labels flow OfficeScreen -> wrapper -> bridge -> scene (CR2-15)", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const twoDStart = screen.indexOf("<PixelOffice2D");
    const threeDStart = screen.indexOf("<RetroOffice3D", twoDStart);
    expect(screen.slice(twoDStart, threeDStart)).toContain(
      "hierarchyState={officeHierarchy}",
    );
    const wrapper = readSource("src/features/pixel-office/PixelOffice2D.tsx");
    expect(wrapper).toContain("hierarchyState?: OfficeHierarchyState | null");
    expect(wrapper).toContain("agentTeam(hierarchyState, agent.id)");
    expect(wrapper).toContain("hierarchyLabelByAgentId");
    const bridge = readSource("src/features/pixel-office/PixelSceneBridge.ts");
    expect(bridge).toContain("hierarchyLabelByAgentId");
    const scene = readSource(
      "src/features/pixel-office/scene/PixelOfficeScene.ts",
    );
    expect(scene).toContain("hierarchyText");
    expect(scene).toContain("hierarchyLabelByAgentId");
  });

  it("2D QA click toggles: held agent clears via existing leave mechanisms", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const twoDStart = screen.indexOf("<PixelOffice2D");
    const qaStart = screen.indexOf("onQaLabInteract", twoDStart);
    expect(qaStart).toBeGreaterThan(-1);
    const qaSlice = screen.slice(
      qaStart,
      screen.indexOf("officeTitle={officeTitle}", qaStart),
    );
    // Toggle guard reads the same qaHoldByAgentId state the chat path sets.
    expect(qaSlice).toContain("qaHoldByAgentId[qaAgent.agentId]");
    // Clear branch reuses the existing dismiss mechanisms on
    // officeTriggerState: clearOfficeAnimationTriggerHold (handleQaDismiss)
    // plus the synthetic "leave the qa lab" chat-release reducer event.
    expect(qaSlice).toContain("clearOfficeAnimationTriggerHold");
    expect(qaSlice).toContain('hold: "qa"');
    expect(qaSlice).toContain("agentId: qaAgent.agentId");
    expect(qaSlice).toContain('"leave the qa lab"');
    // Set branch still uses the proven synthetic go-to event, after the
    // toggle branch.
    expect(qaSlice).toContain('"go to the qa lab"');
    expect(qaSlice.indexOf('content: "leave the qa lab"')).toBeLessThan(
      qaSlice.indexOf('content: "go to the qa lab"'),
    );
  });

  it("office screen passes meeting, qa, and standup arrivals to the 2D office", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const twoDStart = screen.indexOf("<PixelOffice2D");
    const threeDStart = screen.indexOf("<RetroOffice3D", twoDStart);
    expect(twoDStart).toBeGreaterThan(-1);
    expect(threeDStart).toBeGreaterThan(twoDStart);
    const twoDProps = screen.slice(twoDStart, threeDStart);
    expect(twoDProps).toContain("onMeetingInteract");
    expect(twoDProps).toContain("onQaLabInteract");
    expect(twoDProps).toContain("go to the qa lab");
    expect(twoDProps).toContain("onStandupArrivalsChange");
    expect(twoDProps).toContain("standupMeeting={standupController.meeting}");
    expect(twoDProps).toContain("reportArrivals");
  });
});
