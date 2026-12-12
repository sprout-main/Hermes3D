import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const screenSource = readFileSync(
  resolve(process.cwd(), "src/features/agents/screens/AgentsPageScreen.tsx"),
  "utf8",
);

function sliceBetween(startMarker: string, endMarker: string): string {
  const start = screenSource.indexOf(startMarker);
  expect(start, "missing start marker: " + startMarker).toBeGreaterThan(-1);
  const end = screenSource.indexOf(endMarker, start + startMarker.length);
  expect(end, "missing end marker after: " + startMarker).toBeGreaterThan(start);
  return screenSource.slice(start, end);
}

describe("AgentsPageScreen spawn lifecycle guards (CR4-17)", () => {
  it("clears pendingSpawnOrder when the create-block timeout closes the modal", () => {
    const block = sliceBetween(
      "const handleTimeout = () => {",
      "if (timeoutNow) {",
    );
    expect(
      block.includes("setPendingSpawnOrder(null)"),
      "handleTimeout must clear pendingSpawnOrder on timeout-close",
    ).toBe(true);
  });

  it("clears pendingSpawnOrder in the generic create-agent opener", () => {
    const block = sliceBetween(
      "const handleOpenCreateAgentModal",
      "const handleSpawnMemberForDepartment",
    );
    expect(
      block.includes("setPendingSpawnOrder(null)"),
      "handleOpenCreateAgentModal must clear any stale pendingSpawnOrder",
    ).toBe(true);
    expect(block).toContain("setCreateAgentModalOpen(true)");
  });

  it("rechecks canLeadSpawn for the pending packet in handleCreateAgentSubmit before applying its profile", () => {
    const block = sliceBetween(
      "const handleCreateAgentSubmit",
      "const timeoutNow",
    );
    const recheck = block.match(/canLeadSpawn\([\s\S]{0,160}?departmentId/);
    expect(
      recheck,
      "handleCreateAgentSubmit must recheck canLeadSpawn for the pending packet department",
    ).not.toBeNull();
    const profileIndex = block.indexOf(
      "profileForRole(created.id, packet.profile.role",
    );
    expect(profileIndex).toBeGreaterThan(-1);
    expect(block.indexOf("canLeadSpawn(")).toBeLessThan(profileIndex);
  });
});
