// Pub/sub bridge between the React wrapper and the Phaser pixel scene,
// mirroring the pattern used by the office builder's OfficeSceneBridge.

import {
  PIXEL_TILE_SIZE,
  type PixelAgentActivity,
  type PixelAgentInput,
  type PixelObjectKind,
  type PixelStation,
} from "@/features/pixel-office/types";

export type PixelInteractiveStationKind =
  | "jukebox"
  | "kanban"
  | "meeting"
  | "qa_lab";

/** Furniture object kinds the scene makes clickable, mapped to the station kind they emit. */
const INTERACTIVE_STATION_KIND_BY_OBJECT_KIND: Partial<
  Record<PixelObjectKind, PixelInteractiveStationKind>
> = {
  jukebox: "jukebox",
  kanban_board: "kanban",
  meeting_table: "meeting",
  qa_terminal: "qa_lab",
};

export const pixelInteractiveStationKindForObjectKind = (
  kind: PixelObjectKind,
): PixelInteractiveStationKind | null =>
  INTERACTIVE_STATION_KIND_BY_OBJECT_KIND[kind] ?? null;

/** Minimal sim pose the standup-arrival helper needs (PixelAgentPose satisfies it). */
export type PixelStandupArrivalPose = {
  id: string;
  x: number;
  y: number;
  activity?: PixelAgentActivity;
  stationId?: string | null;
};

/**
 * Arrived standup participants for the 2D sim: agents whose pose sits at
 * their assigned meeting seat (within half a tile of the seat center, the
 * 2D analogue of the 3D near-target check). Returns [] when no standup is
 * active. When participantOrder is given, only those agents count, in
 * participant order; otherwise poses are considered in pose order.
 */
export const resolvePixelStandupArrivedAgentIds = (params: {
  poses: readonly PixelStandupArrivalPose[];
  stations: readonly PixelStation[];
  standupActive: boolean;
  participantOrder?: readonly string[] | null;
}): string[] => {
  if (!params.standupActive) return [];
  const seats = params.stations.filter((station) => station.kind === "meeting_seat");
  if (seats.length === 0) return [];
  const seatById = new Map(seats.map((seat) => [seat.id, seat]));
  const poseById = new Map(params.poses.map((pose) => [pose.id, pose]));
  const tolerancePx = PIXEL_TILE_SIZE / 2;
  const candidateIds =
    params.participantOrder && params.participantOrder.length > 0
      ? params.participantOrder
      : params.poses.map((pose) => pose.id);
  const arrived: string[] = [];
  for (const agentId of new Set(candidateIds)) {
    const pose = poseById.get(agentId);
    if (!pose) continue;
    const designatedSeat = pose.stationId ? seatById.get(pose.stationId) : undefined;
    // A pose headed to a non-meeting station never counts as arrived.
    if (pose.stationId && !designatedSeat) continue;
    const targets = designatedSeat ? [designatedSeat] : seats;
    const isAtSeat = targets.some((seat) => {
      const centerX = seat.tx * PIXEL_TILE_SIZE + PIXEL_TILE_SIZE / 2;
      const centerY = seat.ty * PIXEL_TILE_SIZE + PIXEL_TILE_SIZE / 2;
      return Math.hypot(pose.x - centerX, pose.y - centerY) <= tolerancePx;
    });
    if (isAtSeat) arrived.push(agentId);
  }
  return arrived;
};

export type PixelBridgeState = {
  agents: PixelAgentInput[];
  /** True while a standup meeting is gathering/in progress (arrivals reported). */
  standupActive?: boolean;
  /** Standup participant ids to restrict arrival reporting to. */
  standupParticipantOrder?: readonly string[];
  /** Streaming text tails shown as speech bubbles, keyed by agent id. */
  bubbleTextByAgentId: Record<string, string>;
  /** True while cleaning cues are active (spawns the janitor NPC). */
  cleaningActive: boolean;
  /** CR2-15: "role · team" second-line labels, keyed by agent id. */
  hierarchyLabelByAgentId?: Record<string, string>;
};

export type PixelBridgeCallbacks = {
  onAgentClick?: (agentId: string) => void;
  onAgentContextMenu?: (agentId: string, clientX: number, clientY: number) => void;
  onStationInteract?: (kind: PixelInteractiveStationKind) => void;
  onStandupArrivalsChange?: (arrivedAgentIds: string[]) => void;
};

export type PixelSceneBridge = {
  getState: () => PixelBridgeState;
  setState: (next: Partial<PixelBridgeState>) => void;
  subscribe: (listener: () => void) => () => void;
  /** Mutable callback slot so React can swap handlers without scene rebuilds. */
  callbacks: PixelBridgeCallbacks;
};

export const createPixelSceneBridge = (
  initialState: PixelBridgeState,
): PixelSceneBridge => {
  let state = initialState;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    setState: (next) => {
      state = { ...state, ...next };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    callbacks: {},
  };
};
