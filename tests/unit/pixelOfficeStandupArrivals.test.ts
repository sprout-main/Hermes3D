// Standup arrivals for the 2D pixel office: the pure helper in
// PixelSceneBridge decides which sim poses have arrived at meeting seats,
// mirroring the 3D renderer's near-target check in RetroOffice3D.

import { describe, expect, it } from "vitest";

import {
  resolvePixelStandupArrivedAgentIds,
  type PixelStandupArrivalPose,
} from "@/features/pixel-office/PixelSceneBridge";
import {
  PIXEL_TILE_SIZE,
  type PixelStation,
} from "@/features/pixel-office/types";

const seatA: PixelStation = {
  id: "seat-a",
  kind: "meeting_seat",
  tx: 10,
  ty: 5,
  facing: "down",
};
const seatB: PixelStation = {
  id: "seat-b",
  kind: "meeting_seat",
  tx: 11,
  ty: 5,
  facing: "down",
};
const stations = [seatA, seatB];

const seatCenter = (seat: PixelStation) => ({
  x: seat.tx * PIXEL_TILE_SIZE + PIXEL_TILE_SIZE / 2,
  y: seat.ty * PIXEL_TILE_SIZE + PIXEL_TILE_SIZE / 2,
});

const poseAtSeat = (
  id: string,
  seat: PixelStation,
  activity: PixelStandupArrivalPose["activity"] = "meeting",
): PixelStandupArrivalPose => ({
  id,
  ...seatCenter(seat),
  activity,
  stationId: seat.id,
});

describe("resolvePixelStandupArrivedAgentIds", () => {
  it("reports every participant once all have arrived at their seats", () => {
    const poses = [poseAtSeat("agent-a", seatA), poseAtSeat("agent-b", seatB)];
    expect(
      resolvePixelStandupArrivedAgentIds({
        poses,
        stations,
        standupActive: true,
        participantOrder: ["agent-a", "agent-b"],
      }),
    ).toEqual(["agent-a", "agent-b"]);
  });

  it("reports only the agents that have arrived so far", () => {
    const walking = poseAtSeat("agent-b", seatB, "walking");
    // Still walking toward seat B: far from its center, so not arrived.
    const poses: PixelStandupArrivalPose[] = [
      poseAtSeat("agent-a", seatA),
      { ...walking, x: walking.x + PIXEL_TILE_SIZE * 6 },
    ];
    expect(
      resolvePixelStandupArrivedAgentIds({
        poses,
        stations,
        standupActive: true,
        participantOrder: ["agent-a", "agent-b"],
      }),
    ).toEqual(["agent-a"]);
  });

  it("reports nobody when no participant has reached a seat", () => {
    const poses: PixelStandupArrivalPose[] = [
      { id: "agent-a", x: 0, y: 0, activity: "walking", stationId: seatA.id },
      { id: "agent-b", x: 32, y: 32, activity: "walking", stationId: seatB.id },
    ];
    expect(
      resolvePixelStandupArrivedAgentIds({
        poses,
        stations,
        standupActive: true,
        participantOrder: ["agent-a", "agent-b"],
      }),
    ).toEqual([]);
  });

  it("reports nobody when standup is not active, even at the seats", () => {
    const poses = [poseAtSeat("agent-a", seatA), poseAtSeat("agent-b", seatB)];
    expect(
      resolvePixelStandupArrivedAgentIds({
        poses,
        stations,
        standupActive: false,
        participantOrder: ["agent-a", "agent-b"],
      }),
    ).toEqual([]);
  });

  it("ignores non-participants seated at a meeting seat", () => {
    const poses = [
      poseAtSeat("agent-a", seatA),
      poseAtSeat("agent-b", seatB),
      poseAtSeat("janitor", seatB),
    ];
    expect(
      resolvePixelStandupArrivedAgentIds({
        poses,
        stations,
        standupActive: true,
        participantOrder: ["agent-a", "agent-b"],
      }),
    ).toEqual(["agent-a", "agent-b"]);
  });
});
