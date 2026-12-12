// 2D standup board parity: OfficeScreen renders the same
// StandupImmersiveScreen the 3D office renders (RetroOffice3D) as a React
// overlay sibling of the canvas section in 2D mode -- no new board, no
// 3D-only gate. The board component root is fixed inset-0 z-50, so it
// stacks over the Phaser canvas and receives pointer events itself.
// See docs/office-builder-decision.md "2D parity".

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");
const readSource = (relativePath: string): string =>
  readFileSync(resolve(REPO_ROOT, relativePath), "utf8");

const readOfficeScreenBoardSlice = (): string => {
  const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
  const boardStart = screen.indexOf(
    "officeRenderMode === \"2d\" &&",
  );
  const boardRender = screen.indexOf("<StandupImmersiveScreen", boardStart);
  expect(boardStart).toBeGreaterThan(-1);
  expect(boardRender).toBeGreaterThan(boardStart);
  return screen.slice(boardStart, screen.indexOf("/>", boardRender));
};

describe("2D standup board (OfficeScreen overlay)", () => {
  it("renders StandupImmersiveScreen with the same props as 3D, not gated to 3D mode", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    expect(screen).toContain(
      'import { StandupImmersiveScreen } from "@/features/office/screens/StandupImmersiveScreen";',
    );
    const boardSlice = readOfficeScreenBoardSlice();
    // Same component, same props RetroOffice3D passes (meeting + onClose).
    expect(boardSlice).toContain("meeting={standupController.meeting}");
    expect(boardSlice).toContain("setStandupBoardOpen(false)");
    // Not gated to 3D: the render condition excludes only the 3D case
    // because RetroOffice3D renders its own instance there.
    expect(boardSlice).not.toContain('officeRenderMode === "3d"');
    expect(boardSlice).toContain('officeRenderMode === "2d"');
    expect(boardSlice).toContain("standupBoardOpen");
    expect(boardSlice).toContain("standupController.meeting");
  });

  it("mirrors the 3D auto-open rule (in_progress + everyone arrived + config)", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    expect(screen).toContain("const [standupBoardOpen, setStandupBoardOpen]");
    expect(screen).toContain("autoOpenedStandupIdRef");
    const effectStart = screen.indexOf("autoOpenedStandupIdRef = useRef");
    expect(effectStart).toBeGreaterThan(-1);
    const effectSlice = screen.slice(
      effectStart,
      screen.indexOf("transcribeVoicePayload", effectStart),
    );
    expect(effectSlice).toContain("standupController.openBoardByDefault");
    expect(effectSlice).toContain('meeting.phase !== "in_progress"');
    expect(effectSlice).toContain("everyoneArrived");
    expect(effectSlice).toContain("autoOpenedStandupIdRef.current === meeting.id");
    expect(effectSlice).toContain("setStandupBoardOpen(true)");
  });

  it("resets the board open state when leaving 2D mode (CR3-07)", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const resetStart = screen.indexOf("autoOpenedStandupIdRef = useRef");
    expect(resetStart).toBeGreaterThan(-1);
    const resetSlice = screen.slice(
      resetStart,
      screen.indexOf("transcribeVoicePayload", resetStart),
    );
    // Leaving 2D unmounts the overlay render; the open flag must reset
    // so returning to 2D does not resurrect a stale open board.
    expect(resetSlice).toContain('officeRenderMode !== "2d"');
    expect(resetSlice).toContain("setStandupBoardOpen(false)");
    const resetEffect = resetSlice.indexOf('officeRenderMode !== "2d"');
    expect(resetSlice.indexOf("setStandupBoardOpen(false)", resetEffect)).toBeGreaterThan(
      resetEffect,
    );
  });

  it("board overlay stacks over the canvas (fixed inset-0 z-50 sibling root)", () => {
    const board = readSource(
      "src/features/office/screens/StandupImmersiveScreen.tsx",
    );
    expect(board).toContain("meeting: StandupMeeting");
    expect(board).toContain("onClose: () => void");
    expect(board).toContain("fixed inset-0 z-50");
    // Rendered in OfficeScreen after the canvas </section>, i.e. a React
    // sibling of the section holding PixelOffice2D/RetroOffice3D -- not
    // inside the Phaser parent div, so it receives its own pointer events.
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const sectionClose = screen.indexOf("</section>");
    const boardRender = screen.indexOf("<StandupImmersiveScreen", sectionClose);
    expect(sectionClose).toBeGreaterThan(-1);
    expect(boardRender).toBeGreaterThan(sectionClose);
  });

  it("PixelOffice2D still receives standup props from OfficeScreen", () => {
    const screen = readSource("src/features/office/screens/OfficeScreen.tsx");
    const twoDStart = screen.indexOf("<PixelOffice2D");
    const threeDStart = screen.indexOf("<RetroOffice3D", twoDStart);
    expect(twoDStart).toBeGreaterThan(-1);
    expect(threeDStart).toBeGreaterThan(twoDStart);
    const twoDProps = screen.slice(twoDStart, threeDStart);
    expect(twoDProps).toContain("standupMeeting={standupController.meeting}");
    expect(twoDProps).toContain("onStandupArrivalsChange");
    expect(twoDProps).toContain("reportArrivals");
    expect(twoDProps).toContain("onStandupBoardOpen");
  });

  it("2D wrapper exposes a Standup trigger beside the arrivals wiring", () => {
    const wrapper = readSource("src/features/pixel-office/PixelOffice2D.tsx");
    expect(wrapper).toContain("onStandupBoardOpen?: () => void");
    expect(wrapper).toContain("standupMeeting && onStandupBoardOpen");
    expect(wrapper).toContain("onClick={onStandupBoardOpen}");
    // Arrivals reporting (Sprint 1.5) is untouched.
    expect(wrapper).toContain("onStandupArrivalsChange");
    expect(wrapper).toContain("bridge.callbacks.onStandupArrivalsChange");
  });

  it("3D office still renders its own board instance (unchanged)", () => {
    const retro = readSource("src/features/retro-office/RetroOffice3D.tsx");
    expect(retro).toContain("<StandupImmersiveScreen");
    expect(retro).toContain("standupBoardOpen && standupMeeting");
  });
});
