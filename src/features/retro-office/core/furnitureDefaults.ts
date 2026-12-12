import {
  DOOR_LENGTH,
  DOOR_THICKNESS,
  EAST_WING_DOOR_Y,
  EAST_WING_ROOM_HEIGHT,
  EAST_WING_ROOM_TOP_Y,
  GYM_ROOM_END_X,
  GYM_ROOM_X,
  QA_LAB_END_X,
  QA_LAB_X,
  WALL_THICKNESS,
} from "@/features/retro-office/core/constants";
import { getItemBounds, nextUid } from "@/features/retro-office/core/geometry";
import {
  hasAtmMigrationApplied,
  hasDepartmentAreasMigrationApplied,
  hasDepartmentRoomsMigrationApplied,
  hasGymRoomMigrationApplied,
  hasPhoneBoothMigrationApplied,
  hasQaLabMigrationApplied,
  hasUniformRoomsMigrationApplied,
  hasSmsBoothMigrationApplied,
  hasServerRoomMigrationApplied,
} from "@/features/retro-office/core/persistence";
import type {
  FurnitureItem,
  FurnitureSeed,
} from "@/features/retro-office/core/types";
import type { DepartmentId } from "@/lib/office/departments";

export type OfficeLayoutPreset = "office" | "lobby";

const DEFAULT_PINGPONG_TABLE: FurnitureSeed = {
  type: "pingpong",
  x: 950,
  y: 600,
  w: 100,
  h: 60,
};

const DEFAULT_ATM_MACHINE: FurnitureSeed = {
  type: "atm",
  x: 430,
  y: 210,
  facing: 90,
};

const DEFAULT_PHONE_BOOTH: FurnitureSeed = {
  type: "phone_booth",
  x: 1050,
  y: 190,
  facing: 270,
};

const DEFAULT_SMS_BOOTH: FurnitureSeed = {
  type: "sms_booth",
  x: 700,
  y: 10,
  facing: 0,
};

const DEFAULT_JUKEBOX: FurnitureSeed = {
  type: "jukebox",
  x: 20,
  y: 380,
  facing: 90,
};

const DEFAULT_KANBAN_BOARD: FurnitureSeed = {
  type: "kanban_board",
  x: 460,
  y: -60,
  facing: 180,
};

const PREVIOUS_SERVER_ROOM_ITEMS_BOTTOM_RIGHT: FurnitureSeed[] = [
  { type: "wall", x: 820, y: 540, w: 280, h: WALL_THICKNESS },
  { type: "wall", x: 820, y: 540, w: WALL_THICKNESS, h: 70 },
  { type: "wall", x: 820, y: 650, w: WALL_THICKNESS, h: 70 },
  {
    type: "door",
    x: 820,
    y: 610,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  { type: "server_rack", x: 885, y: 575, facing: 180 },
  { type: "server_rack", x: 955, y: 575, facing: 180 },
  { type: "server_terminal", x: 930, y: 640, facing: 0 },
];

const PREVIOUS_SERVER_ROOM_ITEMS_TOP_RIGHT: FurnitureSeed[] = [
  { type: "wall", x: 820, y: 0, w: WALL_THICKNESS, h: 130 },
  { type: "wall", x: 820, y: 170, w: WALL_THICKNESS, h: 60 },
  {
    type: "door",
    x: 820,
    y: 130,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  { type: "wall", x: 820, y: 230, w: 280, h: WALL_THICKNESS },
  { type: "server_rack", x: 875, y: 95, facing: 180 },
  { type: "server_rack", x: 950, y: 95, facing: 180 },
  { type: "server_terminal", x: 930, y: 185, facing: 0 },
];

const DEFAULT_DINING_ITEMS: FurnitureSeed[] = [
  { type: "round_table", x: 890, y: 100, r: 50 },
  { type: "chair", x: 930, y: 100, facing: 0 },
  { type: "chair", x: 930, y: 180, facing: 180 },
  { type: "chair", x: 880, y: 130, facing: 90 },
  { type: "chair", x: 970, y: 130, facing: 270 },
];

const DEFAULT_SERVER_ROOM_ITEMS: FurnitureSeed[] = [
  { type: "wall", x: 0, y: 560, w: 230, h: WALL_THICKNESS },
  { type: "wall", x: 220, y: 560, w: WALL_THICKNESS, h: 60 },
  {
    type: "door",
    x: 210,
    y: 630,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  { type: "wall", x: 220, y: 660, w: WALL_THICKNESS, h: 60 },
  { type: "server_rack", x: 50, y: 595, facing: 0 },
  { type: "server_rack", x: 125, y: 595, facing: 0 },
  { type: "server_terminal", x: 110, y: 645, facing: 180 },
];

const LEGACY_GYM_ROOM_ITEMS: FurnitureSeed[] = [
  { type: "wall", x: 1092, y: 0, w: WALL_THICKNESS, h: 260 },
  {
    type: "door",
    x: 1092,
    y: 260,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  { type: "wall", x: 1092, y: 300, w: WALL_THICKNESS, h: 420 },
  { type: "wall", x: 1092, y: 0, w: 358, h: WALL_THICKNESS },
  { type: "wall", x: 1092, y: 712, w: 358, h: WALL_THICKNESS },
  { type: "wall", x: 1442, y: 0, w: WALL_THICKNESS, h: 260 },
  {
    type: "door",
    x: 1442,
    y: 260,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  { type: "wall", x: 1442, y: 300, w: WALL_THICKNESS, h: 420 },
  { type: "treadmill", x: 1160, y: 90, facing: 90 },
  { type: "treadmill", x: 1160, y: 210, facing: 90 },
  { type: "rowing_machine", x: 1150, y: 340, facing: 90 },
  { type: "weight_bench", x: 1240, y: 120, facing: 90 },
  { type: "weight_bench", x: 1240, y: 260, facing: 90 },
  { type: "dumbbell_rack", x: 1320, y: 90, facing: 180 },
  { type: "dumbbell_rack", x: 1320, y: 220, facing: 180 },
  { type: "kettlebell_rack", x: 1310, y: 330, facing: 180 },
  { type: "exercise_bike", x: 1180, y: 410, facing: 90 },
  { type: "exercise_bike", x: 1180, y: 540, facing: 90 },
  { type: "punching_bag", x: 1360, y: 390, facing: 0 },
  { type: "punching_bag", x: 1360, y: 560, facing: 0 },
  { type: "yoga_mat", x: 1240, y: 470, facing: 0, color: "#0f766e" },
  { type: "yoga_mat", x: 1240, y: 560, facing: 0, color: "#7c3aed" },
  { type: "plant", x: 1400, y: 40 },
  { type: "plant", x: 1400, y: 660 },
];

const LEGACY_QA_LAB_ITEMS: FurnitureSeed[] = [
  { type: "wall", x: 1442, y: 0, w: 358, h: WALL_THICKNESS },
  { type: "wall", x: 1442, y: 712, w: 358, h: WALL_THICKNESS },
  { type: "wall", x: 1792, y: 0, w: WALL_THICKNESS, h: 720 },
  { type: "qa_terminal", x: 1530, y: 95, facing: 90 },
  { type: "device_rack", x: 1650, y: 90, facing: 180 },
  { type: "device_rack", x: 1650, y: 220, facing: 180 },
  { type: "test_bench", x: 1520, y: 320, facing: 90 },
  { type: "test_bench", x: 1520, y: 470, facing: 90 },
  { type: "plant", x: 1750, y: 40 },
  { type: "plant", x: 1750, y: 660 },
];

const EAST_WING_ROOM_BOTTOM_Y = EAST_WING_ROOM_TOP_Y + EAST_WING_ROOM_HEIGHT;
const EAST_WING_ROOM_BOTTOM_WALL_Y = EAST_WING_ROOM_BOTTOM_Y - WALL_THICKNESS;
const EAST_WING_DOOR_BOTTOM_Y = EAST_WING_DOOR_Y + DOOR_LENGTH;
const EAST_WING_TOP_WALL_HEIGHT = EAST_WING_DOOR_Y - EAST_WING_ROOM_TOP_Y;
const EAST_WING_BOTTOM_WALL_HEIGHT =
  EAST_WING_ROOM_BOTTOM_Y - EAST_WING_DOOR_BOTTOM_Y;

const PREVIOUS_GYM_ROOM_ITEMS: FurnitureSeed[] = [
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_ROOM_HEIGHT,
  },
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: GYM_ROOM_END_X - GYM_ROOM_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_BOTTOM_WALL_Y,
    w: GYM_ROOM_END_X - GYM_ROOM_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: GYM_ROOM_END_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_TOP_WALL_HEIGHT,
  },
  {
    type: "door",
    x: GYM_ROOM_END_X,
    y: EAST_WING_DOOR_Y,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  {
    type: "wall",
    x: GYM_ROOM_END_X,
    y: EAST_WING_DOOR_BOTTOM_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_BOTTOM_WALL_HEIGHT,
  },
  { type: "treadmill", x: 1188, y: 88, facing: 90 },
  { type: "weight_bench", x: 1250, y: 92, facing: 90 },
  { type: "dumbbell_rack", x: 1272, y: 160, facing: 180 },
  { type: "rowing_machine", x: 1186, y: 248, facing: 90 },
  { type: "kettlebell_rack", x: 1278, y: 268, facing: 180 },
  { type: "exercise_bike", x: 1192, y: 370, facing: 90 },
  { type: "punching_bag", x: 1310, y: 394, facing: 0 },
  { type: "yoga_mat", x: 1218, y: 544, facing: 0, color: "#0f766e" },
  { type: "plant", x: 1312, y: 82 },
  { type: "plant", x: 1312, y: 622 },
];

const PREVIOUS_QA_LAB_ITEMS: FurnitureSeed[] = [
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_TOP_WALL_HEIGHT,
  },
  {
    type: "door",
    x: QA_LAB_X,
    y: EAST_WING_DOOR_Y,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_DOOR_BOTTOM_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_BOTTOM_WALL_HEIGHT,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: QA_LAB_END_X - QA_LAB_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_BOTTOM_WALL_Y,
    w: QA_LAB_END_X - QA_LAB_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: QA_LAB_END_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_ROOM_HEIGHT,
  },
  { type: "qa_terminal", x: 1496, y: 92, facing: 90 },
  { type: "device_rack", x: 1568, y: 88, facing: 180 },
  { type: "device_rack", x: 1568, y: 194, facing: 180 },
  { type: "test_bench", x: 1492, y: 300, facing: 90 },
  { type: "test_bench", x: 1492, y: 434, facing: 90 },
  { type: "plant", x: 1604, y: 82 },
  { type: "plant", x: 1604, y: 622 },
];

const DEFAULT_GYM_ITEMS: FurnitureSeed[] = [
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: EAST_WING_ROOM_HEIGHT,
  },
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: GYM_ROOM_END_X - GYM_ROOM_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: GYM_ROOM_X,
    y: EAST_WING_ROOM_BOTTOM_WALL_Y,
    w: GYM_ROOM_END_X - GYM_ROOM_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: GYM_ROOM_END_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: 200,
  },
  {
    type: "door",
    x: 1280,
    y: 280,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  {
    type: "wall",
    x: GYM_ROOM_END_X,
    y: 320,
    w: WALL_THICKNESS,
    h: 360,
  },
  { type: "treadmill", x: 1142, y: 90, facing: 90 },
  { type: "weight_bench", x: 1204, y: 92, facing: 90 },
  { type: "dumbbell_rack", x: 1220, y: 160, facing: 180 },
  { type: "rowing_machine", x: 1140, y: 222, facing: 90 },
  { type: "kettlebell_rack", x: 1224, y: 248, facing: 180 },
  { type: "exercise_bike", x: 1146, y: 366, facing: 90 },
  { type: "punching_bag", x: 1266, y: 380, facing: 0 },
  { type: "yoga_mat", x: 1168, y: 542, facing: 0, color: "#0f766e" },
  { type: "plant", x: 1268, y: 82 },
  { type: "plant", x: 1268, y: 622 },
];

// S6-09 corridor (probe on buildNavGrid(materializeDefaults("office"))):
// the gym-east/QA-west doors are widened 40->80px (gap y240-320, free
// tunnel row11 cols51-54), but that tunnel stays a sealed pocket - the
// kettlebell_rack pad blocks its west approach (cols48-52, rows9-11) and
// the test_bench pad blocks its east exit (cols55-58, rows11-15); BFS
// seen-count from ROAM_POINTS[0] is unchanged (5285). The verification
// lead seat cell (56,24) sits in the QA south pocket, reached instead
// through the new QA east-wall gap (y550-650) from the east wing (the
// ROAM south loop): an 80px gap at y575-655 frees only row24, whose west
// neighbour (59,24) is plant-pad blocked, while y550-650 frees rows23-24
// into the pocket. Measured defaults BFS: 5285 -> 5299 cells, lead seat
// cell seen. Persisted layouts already matching the current signatures
// keep their sealed walls (ensure early-returns on hasCurrent); previous/
// legacy layouts take the widened seeds via the existing replace path.
const DEFAULT_QA_LAB_ITEMS: FurnitureSeed[] = [
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: 200,
  },
  {
    type: "door",
    x: 1340,
    y: 280,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: 320,
    w: WALL_THICKNESS,
    h: 360,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: QA_LAB_END_X - QA_LAB_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: QA_LAB_X,
    y: EAST_WING_ROOM_BOTTOM_WALL_Y,
    w: QA_LAB_END_X - QA_LAB_X + WALL_THICKNESS,
    h: WALL_THICKNESS,
  },
  {
    type: "wall",
    x: QA_LAB_END_X,
    y: EAST_WING_ROOM_TOP_Y,
    w: WALL_THICKNESS,
    h: 510,
  },
  {
    type: "door",
    x: 1512,
    y: 600,
    w: DOOR_LENGTH,
    h: DOOR_THICKNESS,
    facing: 90,
  },
  {
    type: "wall",
    x: QA_LAB_END_X,
    y: 650,
    w: WALL_THICKNESS,
    h: 30,
  },
  { type: "qa_terminal", x: 1374, y: 92, facing: 90 },
  { type: "device_rack", x: 1454, y: 92, facing: 180 },
  { type: "device_rack", x: 1454, y: 204, facing: 180 },
  { type: "test_bench", x: 1372, y: 316, facing: 90 },
  { type: "test_bench", x: 1372, y: 450, facing: 90 },
  { type: "plant", x: 1496, y: 82 },
  { type: "plant", x: 1496, y: 622 },
];

const DEFAULT_ART_ROOM_ITEMS: FurnitureSeed[] = [
  { type: "wall", x: 260, y: 40, w: 8, h: 230 },
  { type: "wall", x: 260, y: 40, w: 178, h: 8 },
  { type: "wall", x: 260, y: 262, w: 178, h: 8 },
  { type: "wall", x: 430, y: 40, w: 8, h: 90 },
  { type: "door", x: 420, y: 150, w: 40, h: 8, facing: 90 },
  { type: "wall", x: 430, y: 170, w: 8, h: 100 },
  { type: "easel", x: 278, y: 84, facing: 90 },
  { type: "easel", x: 278, y: 158, facing: 90 },
  { type: "plant", x: 280, y: 60 },
  { type: "plant", x: 280, y: 240 },
];

const DEFAULT_LOBBY_FURNITURE: FurnitureSeed[] = [
  { type: "round_table", x: 120, y: 110, r: 72 },
  { type: "chair", x: 182, y: 110, facing: 0 },
  { type: "chair", x: 160, y: 168, facing: 220 },
  { type: "chair", x: 92, y: 170, facing: 140 },
  { type: "chair", x: 58, y: 112, facing: 90 },
  { type: "chair", x: 92, y: 52, facing: 40 },
  { type: "bookshelf", x: 248, y: 32, w: 78, h: 118 },
  { type: "couch", x: 332, y: 92, w: 44, h: 112, vertical: true, facing: 180 },
  { type: "couch", x: 430, y: 92, w: 44, h: 112, vertical: true, facing: 180 },
  { type: "table_rect", x: 382, y: 138, w: 72, h: 34 },
  { type: "beanbag", x: 332, y: 210, color: "#1565c0", facing: 135 },
  { type: "beanbag", x: 436, y: 216, color: "#7c3aed", facing: 225 },
  { type: "whiteboard", x: 36, y: 214, w: 10, h: 64 },
  { type: "clock", x: 566, y: 6 },
  { type: "table_rect", x: 874, y: 102, w: 124, h: 34, facing: 0 },
  { type: "chair", x: 934, y: 176, facing: 180 },
  { type: "vending", x: 788, y: 10 },
  { type: "trash", x: 826, y: 20 },
  { type: "couch", x: 982, y: 382, w: 112, h: 42, facing: 90 },
  { type: "couch", x: 392, y: 634, w: 112, h: 42 },
  { type: "table_rect", x: 980, y: 380, w: 60, h: 30, facing: 270 },
  { type: "plant", x: 40, y: 40 },
  { type: "plant", x: 662, y: 32 },
  { type: "plant", x: 340, y: 700 },
  { type: "plant", x: 1088, y: 312 },
  { type: "plant", x: 530, y: 700 },
  ...DEFAULT_SERVER_ROOM_ITEMS,
  ...DEFAULT_GYM_ITEMS,
  ...DEFAULT_QA_LAB_ITEMS,
  ...DEFAULT_ART_ROOM_ITEMS,
];

// Department desk clusters (experience): 4 desk_cubicle desks per department.
// Uniform rooms (migration v3): every department + the COO office gets the
// same 360x280 room from one shared template in a new east quarter
// (CANVAS_W 3600, LOCAL height 720). Origins (60px corridors between rooms):
// north row y40: strategy x1820, experience x2240, agents x2660; south row
// y400: architecture x1820, COO (Orchestrator) x2240, verification x2660.
// Probe (temporary test, deleted): defaults at x>=1800 were only the
// Sprint 5 agents/architecture desks; the proposed rects overlapped no
// other default furniture. Member desk offsets are identical per room by
// construction below. Desk-2/4 x offset is +166 (not +164): the +2px puts a
// free nav cell in the inter-desk aisle for every room origin (see the
// door note at buildUniformRoomItems). Ids/_uids are unchanged, so
// seating and builder-universe exclusion keep working.
export const OFFICE_DEPARTMENT_DESK_ID_PREFIX = "dept-";

const departmentDesk = (
  departmentId: DepartmentId,
  index: number,
  x: number,
  y: number,
): FurnitureItem => {
  const stableId =
    OFFICE_DEPARTMENT_DESK_ID_PREFIX +
    departmentId +
    "-desk-" +
    String(index);
  return { _uid: stableId, id: stableId, type: "desk_cubicle", x, y };
};

export const OFFICE_DEPARTMENT_DESK_IDS: Record<DepartmentId, readonly string[]> = {
  strategy: [
    "dept-strategy-desk-1",
    "dept-strategy-desk-2",
    "dept-strategy-desk-3",
    "dept-strategy-desk-4",
  ],
  architecture: [
    "dept-architecture-desk-1",
    "dept-architecture-desk-2",
    "dept-architecture-desk-3",
    "dept-architecture-desk-4",
  ],
  agents: [
    "dept-agents-desk-1",
    "dept-agents-desk-2",
    "dept-agents-desk-3",
    "dept-agents-desk-4",
  ],
  experience: [
    "dept-experience-desk-1",
    "dept-experience-desk-2",
    "dept-experience-desk-3",
    "dept-experience-desk-4",
  ],
  verification: [
    "dept-verification-desk-1",
    "dept-verification-desk-2",
    "dept-verification-desk-3",
    "dept-verification-desk-4",
  ],
};

export const OFFICE_DEPARTMENT_DESK_ID_LIST: readonly string[] = [
  ...OFFICE_DEPARTMENT_DESK_IDS.strategy,
  ...OFFICE_DEPARTMENT_DESK_IDS.architecture,
  ...OFFICE_DEPARTMENT_DESK_IDS.agents,
  ...OFFICE_DEPARTMENT_DESK_IDS.experience,
  ...OFFICE_DEPARTMENT_DESK_IDS.verification,
];

/**
 * Every desk uid department seating may assign (S6-11): the 20 cluster
 * desks plus each department lead desk and the COO office desk. OfficeScreen
 * checks lead/COO preference uids against its known desk universe (defaults
 * desks union this list) and falls back to a free cluster desk when a
 * preferred uid is absent (e.g. a persisted custom layout where the room
 * ensure skipped an occupied spot).
 */
export const OFFICE_DEPARTMENT_SEATING_DESK_IDS: readonly string[] = [
  ...OFFICE_DEPARTMENT_DESK_ID_LIST,
  ...(Object.keys(OFFICE_DEPARTMENT_DESK_IDS) as DepartmentId[]).map(
    (departmentId) =>
      OFFICE_DEPARTMENT_DESK_ID_PREFIX + departmentId + "-lead-desk",
  ),
  "coo-office-desk",
];

export const UNIFORM_ROOM_W = 360;
export const UNIFORM_ROOM_H = 280;

export const UNIFORM_DEPARTMENT_ROOM_ORIGINS: Record<
  DepartmentId,
  { x: number; y: number }
> = {
  strategy: { x: 1820, y: 40 },
  experience: { x: 2240, y: 40 },
  agents: { x: 2660, y: 40 },
  architecture: { x: 1820, y: 400 },
  verification: { x: 2660, y: 400 },
};

export const UNIFORM_COO_OFFICE_ROOM_ORIGIN = { x: 2240, y: 400 };

// Shared template offsets (room origin -> desk origin). Lead +24,+20;
// members 2x2 below. Desk-2/4 at +166 (see door note).
const UNIFORM_LEAD_DESK_OFFSET = { x: 24, y: 20 } as const;
const UNIFORM_MEMBER_DESK_OFFSETS: readonly { x: number; y: number }[] = [
  { x: 24, y: 110 },
  { x: 166, y: 110 },
  { x: 24, y: 190 },
  { x: 166, y: 190 },
];

const uniformMemberDesk = (
  departmentId: DepartmentId,
  index: number,
): FurnitureItem => {
  const origin = UNIFORM_DEPARTMENT_ROOM_ORIGINS[departmentId];
  const offset = UNIFORM_MEMBER_DESK_OFFSETS[index - 1];
  return departmentDesk(
    departmentId,
    index,
    origin.x + offset.x,
    origin.y + offset.y,
  );
};

const DEPARTMENT_DESK_ITEMS: FurnitureItem[] = [
  uniformMemberDesk("strategy", 1),
  uniformMemberDesk("strategy", 2),
  uniformMemberDesk("strategy", 3),
  uniformMemberDesk("strategy", 4),
  uniformMemberDesk("architecture", 1),
  uniformMemberDesk("architecture", 2),
  uniformMemberDesk("architecture", 3),
  uniformMemberDesk("architecture", 4),
  uniformMemberDesk("agents", 1),
  uniformMemberDesk("agents", 2),
  uniformMemberDesk("agents", 3),
  uniformMemberDesk("agents", 4),
  uniformMemberDesk("experience", 1),
  uniformMemberDesk("experience", 2),
  uniformMemberDesk("experience", 3),
  uniformMemberDesk("experience", 4),
  uniformMemberDesk("verification", 1),
  uniformMemberDesk("verification", 2),
  uniformMemberDesk("verification", 3),
  uniformMemberDesk("verification", 4),
];

// Known previous default coords per member desk (uid -> every coord a
// desk may still sit at in a persisted layout): Sprint 4 originals
// (strategy/experience/verification west coords; agents/architecture v1
// coords from CR5-02) plus Sprint 5 east-wing coords. A persisted desk
// EXACTLY at a known previous coord is an untouched default and is
// relocated to its uniform template coord (phone-booth pattern); any
// other coords were user-moved and stay put. CR5-02 / migration v3.
const PREVIOUS_DEPARTMENT_DESK_COORDS_BY_UID = new Map<
  string,
  { x: number; y: number }[]
>([
  [
    "dept-strategy-desk-1",
    [{ x: 225, y: 185 }],
  ],
  [
    "dept-strategy-desk-2",
    [{ x: 340, y: 185 }],
  ],
  [
    "dept-strategy-desk-3",
    [{ x: 225, y: 245 }],
  ],
  [
    "dept-strategy-desk-4",
    [{ x: 340, y: 245 }],
  ],
  [
    "dept-architecture-desk-1",
    [
      { x: 600, y: 620 },
      { x: 1950, y: 590 },
    ],
  ],
  [
    "dept-architecture-desk-2",
    [
      { x: 720, y: 620 },
      { x: 2070, y: 590 },
    ],
  ],
  [
    "dept-architecture-desk-3",
    [
      { x: 600, y: 690 },
      { x: 1950, y: 655 },
    ],
  ],
  [
    "dept-architecture-desk-4",
    [
      { x: 720, y: 690 },
      { x: 2070, y: 655 },
    ],
  ],
  [
    "dept-agents-desk-1",
    [
      { x: 560, y: 165 },
      { x: 1950, y: 165 },
    ],
  ],
  [
    "dept-agents-desk-2",
    [
      { x: 670, y: 165 },
      { x: 2060, y: 165 },
    ],
  ],
  [
    "dept-agents-desk-3",
    [
      { x: 560, y: 240 },
      { x: 1950, y: 240 },
    ],
  ],
  [
    "dept-agents-desk-4",
    [
      { x: 670, y: 240 },
      { x: 2060, y: 240 },
    ],
  ],
  [
    "dept-experience-desk-1",
    [{ x: 110, y: 425 }],
  ],
  [
    "dept-experience-desk-2",
    [{ x: 230, y: 425 }],
  ],
  [
    "dept-experience-desk-3",
    [{ x: 350, y: 425 }],
  ],
  [
    "dept-experience-desk-4",
    [{ x: 470, y: 425 }],
  ],
  [
    "dept-verification-desk-1",
    [{ x: 1420, y: 150 }],
  ],
  [
    "dept-verification-desk-2",
    [{ x: 1420, y: 250 }],
  ],
  [
    "dept-verification-desk-3",
    [{ x: 1420, y: 370 }],
  ],
  [
    "dept-verification-desk-4",
    [{ x: 1420, y: 500 }],
  ],
]);

const CURRENT_DEPARTMENT_DESK_BY_UID = new Map(
  DEPARTMENT_DESK_ITEMS.map((desk) => [desk._uid, desk]),
);

interface DeskRelocationTarget {
  x: number;
  y: number;
  w?: number;
  h?: number;
}

const relocateDesksByPreviousCoords = (
  items: FurnitureItem[],
  targetsByUid: Map<string, DeskRelocationTarget>,
  previousByUid: Map<string, { x: number; y: number }[]>,
): FurnitureItem[] => {
  let didRelocate = false;
  const relocatedItems = items.map((item) => {
    const stableId =
      item._uid ??
      (typeof item.id === "string" && item.id.length > 0 ? item.id : undefined);
    if (!stableId) return item;
    const target = targetsByUid.get(stableId);
    const previousCoords = previousByUid.get(stableId);
    if (
      target &&
      previousCoords &&
      (item.x !== target.x || item.y !== target.y) &&
      previousCoords.some((coord) => item.x === coord.x && item.y === coord.y)
    ) {
      didRelocate = true;
      return {
        ...item,
        x: target.x,
        y: target.y,
        ...(target.w !== undefined ? { w: target.w } : {}),
        ...(target.h !== undefined ? { h: target.h } : {}),
      };
    }
    return item;
  });
  return didRelocate ? relocatedItems : items;
};

const boundsOverlap = (
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const deskOverlapsExisting = (desk: FurnitureItem, items: FurnitureItem[]) => {
  const deskBounds = getItemBounds(desk);
  return items.some((item) => boundsOverlap(deskBounds, getItemBounds(item)));
};

/** All department cluster desks (CR4-02 bounds guard reads this list). */
export const OFFICE_DEPARTMENT_DESKS: readonly FurnitureItem[] =
  DEPARTMENT_DESK_ITEMS;

const DEFAULT_FURNITURE: FurnitureSeed[] = [
  { type: "round_table", x: 50, y: 50, r: 90 },
  { type: "chair", x: 130, y: 50, facing: 0 },
  { type: "chair", x: 200, y: 90, facing: 325 },
  { type: "chair", x: 180, y: 170, facing: 240 },
  { type: "chair", x: 120, y: 470, facing: 180 },
  { type: "chair", x: 50, y: 150, facing: 105 },
  { type: "chair", x: 60, y: 80, facing: 60 },
  { type: "chair", x: 550, y: 50, facing: 0 },
  { type: "bookshelf", x: 600, y: 30, w: 80, h: 120 },
  { type: "couch", x: 270, y: 90, w: 40, h: 80, vertical: true, facing: 180 },
  { type: "fridge", x: 1050, y: 20, w: 40, h: 80 },
  { type: "stove", x: 920, y: 20 },
  { type: "cabinet", x: 980, y: 30, w: 40, h: 40 },
  { type: "microwave", x: 1030, y: 10, facing: 0 },
  { type: "sink", x: 970, y: 20 },
  { type: "dishwasher", x: 950, y: 20, w: 40, h: 40 },
  { type: "cabinet", x: 840, y: 30, w: 80, h: 40, elevation: 0 },
  { type: "coffee_machine", x: 880, y: 30, elevation: 0.56 },
  { type: "wall_cabinet", x: 960, y: 10, w: 80, h: 20, elevation: 0.9 },
  { type: "wall_cabinet", x: 880, y: 10, w: 80, h: 20, elevation: 0.9 },
  { type: "round_table", x: 890, y: 100, r: 50 },
  { type: "chair", x: 930, y: 100, facing: 0 },
  { type: "chair", x: 930, y: 180, facing: 180 },
  { type: "chair", x: 880, y: 130, facing: 90 },
  { type: "chair", x: 970, y: 130, facing: 270 },
  { type: "vending", x: 790, y: 10 },
  { type: "trash", x: 210, y: 20 },
  { type: "desk_cubicle", x: 100, y: 300, id: "desk_0" },
  { type: "chair", x: 120, y: 290, facing: 180 },
  { type: "computer", x: 120, y: 287 },
  { type: "keyboard", x: 130, y: 295 },
  { type: "mouse", x: 152, y: 295 },
  { type: "trash", x: 170, y: 290 },
  { type: "desk_cubicle", x: 300, y: 300, id: "desk_1" },
  { type: "chair", x: 320, y: 290, facing: 180 },
  { type: "computer", x: 320, y: 287 },
  { type: "keyboard", x: 330, y: 295 },
  { type: "mouse", x: 352, y: 295 },
  { type: "trash", x: 370, y: 290 },
  { type: "desk_cubicle", x: 500, y: 300, id: "desk_2" },
  { type: "chair", x: 520, y: 290, facing: 180 },
  { type: "computer", x: 520, y: 287 },
  { type: "keyboard", x: 530, y: 295 },
  { type: "mouse", x: 552, y: 295 },
  { type: "trash", x: 570, y: 290 },
  { type: "desk_cubicle", x: 700, y: 300, id: "desk_3" },
  { type: "chair", x: 720, y: 290, facing: 180 },
  { type: "computer", x: 720, y: 287 },
  { type: "keyboard", x: 730, y: 295 },
  { type: "mouse", x: 752, y: 295 },
  { type: "trash", x: 770, y: 290 },
  { type: "desk_cubicle", x: 100, y: 500, id: "desk_4" },
  { type: "computer", x: 120, y: 487 },
  { type: "keyboard", x: 130, y: 490 },
  { type: "mouse", x: 152, y: 495 },
  { type: "trash", x: 170, y: 490 },
  { type: "desk_cubicle", x: 300, y: 500, id: "desk_5" },
  { type: "chair", x: 310, y: 490, facing: 180 },
  { type: "computer", x: 320, y: 487 },
  { type: "keyboard", x: 330, y: 495 },
  { type: "mouse", x: 352, y: 495 },
  { type: "trash", x: 370, y: 500 },
  { type: "desk_cubicle", x: 500, y: 500, id: "desk_6" },
  { type: "chair", x: 520, y: 490, facing: 180 },
  { type: "computer", x: 520, y: 487 },
  { type: "keyboard", x: 530, y: 495 },
  { type: "mouse", x: 552, y: 495 },
  { type: "trash", x: 570, y: 490 },
  { type: "desk_cubicle", x: 700, y: 500, id: "desk_7" },
  { type: "chair", x: 720, y: 490, facing: 180 },
  { type: "computer", x: 720, y: 487 },
  { type: "keyboard", x: 730, y: 495 },
  { type: "mouse", x: 752, y: 495 },
  { type: "trash", x: 770, y: 490 },
  { type: "couch", x: 1000, y: 380, w: 100, h: 40, facing: 90 },
  { type: "couch", x: 390, y: 630, w: 100, h: 40 },
  { type: "table_rect", x: 980, y: 380, w: 60, h: 30, facing: 270 },
  { type: "pingpong", x: 950, y: 600, w: 100, h: 60 },
  { type: "beanbag", x: 1000, y: 330, color: "#e65100", facing: 90 },
  { type: "beanbag", x: 1000, y: 410, color: "#1565c0", facing: 90 },
  DEFAULT_ATM_MACHINE,
  DEFAULT_PHONE_BOOTH,
  DEFAULT_KANBAN_BOARD,
  { type: "whiteboard", x: 40, y: 200, w: 10, h: 60 },
  { type: "clock", x: 550, y: 5 },
  { type: "lamp", x: 430, y: 100 },
  { type: "lamp", x: 980, y: 390 },
  { type: "trash", x: 830, y: 20 },
  { type: "plant", x: 40, y: 40 },
  { type: "plant", x: 660, y: 30 },
  { type: "plant", x: 340, y: 690 },
  { type: "plant", x: 450, y: 450 },
  { type: "plant", x: 1090, y: 310 },
  { type: "plant", x: 1100, y: 490 },
  { type: "plant", x: 530, y: 690 },
  ...DEFAULT_SERVER_ROOM_ITEMS,
  ...DEFAULT_GYM_ITEMS,
  ...DEFAULT_QA_LAB_ITEMS,
  ...DEFAULT_ART_ROOM_ITEMS,
  DEFAULT_SMS_BOOTH,
  { type: "chair", x: 100, y: 200, facing: 180 },
  // Appended last so existing materializeDefaults indices (office_<index>
  // _uids) are unchanged; department desks carry their stable _uid.
  ...DEPARTMENT_DESK_ITEMS,
];

export const materializeDefaults = (
  preset: OfficeLayoutPreset = "office",
): FurnitureItem[] =>
  (preset === "lobby" ? DEFAULT_LOBBY_FURNITURE : DEFAULT_FURNITURE).map((item, index) => {
    // Department desk seeds carry a stable _uid (dept-<dept>-desk-<n>) that
    // deskAssignmentByDeskUid keys must match; preserve it when present.
    const explicitUid = (item as Partial<FurnitureItem>)._uid;
    return {
      ...item,
      _uid: explicitUid ?? `${preset}_${index}`,
    };
  });

export const isRetiredPingPongLamp = (item: FurnitureItem) =>
  item.type === "lamp" &&
  ((item.x === 870 && item.y === 470) || (item.x === 900 && item.y === 580));

const createFurnitureSignature = (item: FurnitureSeed | FurnitureItem) =>
  [
    item.type,
    item.x,
    item.y,
    item.w ?? "",
    item.h ?? "",
    item.r ?? "",
    item.facing ?? "",
    item.vertical ? 1 : 0,
    item.elevation ?? "",
  ].join(":");

const PREVIOUS_SERVER_ROOM_SIGNATURES = new Set(
  [
    ...PREVIOUS_SERVER_ROOM_ITEMS_BOTTOM_RIGHT,
    ...PREVIOUS_SERVER_ROOM_ITEMS_TOP_RIGHT,
  ].map(createFurnitureSignature),
);

const SERVER_ROOM_SIGNATURES = new Set(
  DEFAULT_SERVER_ROOM_ITEMS.map(createFurnitureSignature),
);

const LEGACY_GYM_ROOM_SIGNATURES = new Set(
  LEGACY_GYM_ROOM_ITEMS.map(createFurnitureSignature),
);
const PREVIOUS_GYM_ROOM_SIGNATURES = new Set(
  PREVIOUS_GYM_ROOM_ITEMS.map(createFurnitureSignature),
);
const GYM_ROOM_SIGNATURES = new Set(
  DEFAULT_GYM_ITEMS.map(createFurnitureSignature),
);
const LEGACY_QA_LAB_SIGNATURES = new Set(
  LEGACY_QA_LAB_ITEMS.map(createFurnitureSignature),
);
const PREVIOUS_QA_LAB_SIGNATURES = new Set(
  PREVIOUS_QA_LAB_ITEMS.map(createFurnitureSignature),
);
const QA_LAB_SIGNATURES = new Set(
  DEFAULT_QA_LAB_ITEMS.map(createFurnitureSignature),
);

const hasSignature = (items: FurnitureItem[], signatures: Set<string>) =>
  items.some((item) => signatures.has(createFurnitureSignature(item)));

const hasAllSignatures = (items: FurnitureItem[], signatures: Set<string>) => {
  const itemSignatures = new Set(items.map(createFurnitureSignature));
  return [...signatures].every((signature) => itemSignatures.has(signature));
};

const replaceBySignatureSet = (
  items: FurnitureItem[],
  signatures: Set<string>,
) => items.filter((item) => !signatures.has(createFurnitureSignature(item)));

export const ensureOfficePingPongTable = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  if (items.some((item) => item.type === "pingpong")) return items;
  return [...items, { ...DEFAULT_PINGPONG_TABLE, _uid: nextUid() }];
};

export const ensureOfficeAtm = (items: FurnitureItem[]): FurnitureItem[] => {
  if (items.some((item) => item.type === "atm")) return items;
  if (hasAtmMigrationApplied()) return items;
  return [...items, { ...DEFAULT_ATM_MACHINE, _uid: nextUid() }];
};

export const ensureOfficeJukebox = (items: FurnitureItem[]): FurnitureItem[] => {
  if (items.some((item) => item.type === "jukebox")) return items;
  return [...items, { ...DEFAULT_JUKEBOX, _uid: nextUid() }];
};

export const ensureOfficeKanbanBoard = (items: FurnitureItem[]): FurnitureItem[] => {
  if (items.some((item) => item.type === "kanban_board")) return items;
  return [...items, { ...DEFAULT_KANBAN_BOARD, _uid: nextUid() }];
};

export const ensureOfficePhoneBooth = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  let found = false;
  const nextItems = items.map((item) => {
    if (item.type === "phone_booth") {
      found = true;
      if (item.x === 980 && item.y === 560) {
        return { ...item, x: 1050, y: 190 };
      }
    }
    return item;
  });

  if (found) return nextItems;
  if (hasPhoneBoothMigrationApplied()) return nextItems;
  return [...nextItems, { ...DEFAULT_PHONE_BOOTH, _uid: nextUid() }];
};

export const ensureOfficeSmsBooth = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  if (items.some((item) => item.type === "sms_booth")) return items;
  if (hasSmsBoothMigrationApplied()) return items;
  return [...items, { ...DEFAULT_SMS_BOOTH, _uid: nextUid() }];
};

export const ensureOfficeServerRoom = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  const hasCurrentServerRoom = items.some((item) =>
    SERVER_ROOM_SIGNATURES.has(createFurnitureSignature(item)),
  );
  if (hasCurrentServerRoom) return items;

  const hasPreviousServerRoom = items.some((item) =>
    PREVIOUS_SERVER_ROOM_SIGNATURES.has(createFurnitureSignature(item)),
  );

  if (hasPreviousServerRoom) {
    const withoutPreviousServerRoom = items.filter(
      (item) =>
        !PREVIOUS_SERVER_ROOM_SIGNATURES.has(createFurnitureSignature(item)) &&
        item.type !== "server_rack" &&
        item.type !== "server_terminal",
    );
    const nextItems = [...withoutPreviousServerRoom];
    for (const diningItem of DEFAULT_DINING_ITEMS) {
      const hasDiningItem = nextItems.some(
        (item) =>
          createFurnitureSignature(item) ===
          createFurnitureSignature(diningItem),
      );
      if (!hasDiningItem) {
        nextItems.push({ ...diningItem, _uid: nextUid() });
      }
    }
    return [
      ...nextItems,
      ...DEFAULT_SERVER_ROOM_ITEMS.map((item) => ({
        ...item,
        _uid: nextUid(),
      })),
    ];
  }

  if (items.some((item) => item.type === "server_terminal")) return items;
  if (hasServerRoomMigrationApplied()) return items;
  return [
    ...items,
    ...DEFAULT_SERVER_ROOM_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
  ];
};

export const ensureOfficeGymRoom = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  const hasCurrentGymRoom = hasSignature(items, GYM_ROOM_SIGNATURES);
  if (hasCurrentGymRoom) return items;

  const hasPreviousGymRoom = hasAllSignatures(
    items,
    PREVIOUS_GYM_ROOM_SIGNATURES,
  );
  if (hasPreviousGymRoom) {
    return [
      ...replaceBySignatureSet(items, PREVIOUS_GYM_ROOM_SIGNATURES),
      ...DEFAULT_GYM_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
    ];
  }

  const hasLegacyGymRoom = hasAllSignatures(items, LEGACY_GYM_ROOM_SIGNATURES);
  if (hasLegacyGymRoom) {
    return [
      ...replaceBySignatureSet(items, LEGACY_GYM_ROOM_SIGNATURES),
      ...DEFAULT_GYM_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
    ];
  }

  const hasGymEquipment = items.some((item) =>
    [
      "treadmill",
      "weight_bench",
      "dumbbell_rack",
      "exercise_bike",
      "punching_bag",
      "rowing_machine",
      "kettlebell_rack",
      "yoga_mat",
    ].includes(item.type),
  );
  if (hasGymEquipment) return items;
  if (hasGymRoomMigrationApplied()) return items;
  return [
    ...items,
    ...DEFAULT_GYM_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
  ];
};

export const ensureOfficeQaLab = (items: FurnitureItem[]): FurnitureItem[] => {
  const hasCurrentQaLab = hasSignature(items, QA_LAB_SIGNATURES);
  if (hasCurrentQaLab) return items;

  const hasPreviousQaLab = hasAllSignatures(items, PREVIOUS_QA_LAB_SIGNATURES);
  if (hasPreviousQaLab) {
    return [
      ...replaceBySignatureSet(items, PREVIOUS_QA_LAB_SIGNATURES),
      ...DEFAULT_QA_LAB_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
    ];
  }

  const hasLegacyQaLab = hasAllSignatures(items, LEGACY_QA_LAB_SIGNATURES);
  if (hasLegacyQaLab) {
    return [
      ...replaceBySignatureSet(items, LEGACY_QA_LAB_SIGNATURES),
      ...DEFAULT_QA_LAB_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
    ];
  }

  const hasQaFurniture = items.some((item) =>
    ["qa_terminal", "device_rack", "test_bench"].includes(item.type),
  );
  if (hasQaFurniture) return items;
  if (hasQaLabMigrationApplied()) return items;

  return [
    ...items,
    ...DEFAULT_QA_LAB_ITEMS.map((item) => ({ ...item, _uid: nextUid() })),
  ];
};

/**
 * Relocates untouched previous-default department desks and adds any
 * missing department cluster desks (stable _uid/id) to a layout.
 *
 * Relocation (CR5-02, migration v2; coords extended for migration v3):
 * following the phone-booth pattern in ensureOfficePhoneBooth, a desk
 * whose stable id matches and whose coords EXACTLY equal a known
 * previous default coord (Sprint 4 originals / v1, Sprint 5 east) is
 * moved to its uniform template coord; the migration flag does not gate
 * relocation. A desk at any other coords was user-moved and is
 * untouched. Idempotent per desk: desks already present by _uid or id
 * are never duplicated.
 *
 * Fill: missing desks are added unless the v2 migration flag is marked
 * (on mount, as with atm/gym/qa), so deliberate deletions stay deleted.
 * Before adding, each missing desk's bounds are checked against the
 * existing layout (getItemBounds AABB); an occupied target is skipped
 * silently. Fresh default layouts already include the clusters via
 * materializeDefaults; this covers persisted layouts that predate them.
 * Same materialization path as the other ensure* helpers: callers chain
 * it with them (e.g. RetroOffice3D buildInitialFurnitureLayout).
 */
export const ensureOfficeDepartmentAreas = (
  items: FurnitureItem[],
): FurnitureItem[] => {
  const baseItems = relocateDesksByPreviousCoords(
    items,
    CURRENT_DEPARTMENT_DESK_BY_UID,
    PREVIOUS_DEPARTMENT_DESK_COORDS_BY_UID,
  );

  const presentUids = new Set(baseItems.map((item) => item._uid));
  const presentIds = new Set(
    baseItems
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0),
  );
  const missing = DEPARTMENT_DESK_ITEMS.filter(
    (desk) =>
      !presentUids.has(desk._uid) &&
      !(typeof desk.id === "string" && presentIds.has(desk.id)),
  );
  if (missing.length === 0) return baseItems;
  if (hasDepartmentAreasMigrationApplied()) return baseItems;
  const fillable = missing.filter(
    (desk) => !deskOverlapsExisting(desk, baseItems),
  );
  if (fillable.length === 0) return baseItems;
  return [...baseItems, ...fillable.map((desk) => ({ ...desk }))];
};
/**
 * Uniform department rooms (experience, migration v3): every department
 * and the COO (Orchestrator) office share one 360x280 template in the
 * east quarter (see UNIFORM_DEPARTMENT_ROOM_ORIGINS above), built by the
 * single buildUniformRoomItems helper so equality is by construction:
 * perimeter walls with an 80px south door gap, rug inside, lead desk NW
 * (+24,+20) with chair south and monitor, member desks 2x2 at
 * (+24,+110),(+166,+110),(+24,+190),(+166,+190) with chairs/monitors,
 * bookshelf on the east wall, plant NE corner, lamp SW corner. The COO
 * room uses the same shell with a wider 130x55 executive cubicle at the
 * NW spot (id coo-office-desk, south chair-side seat in navigation.ts)
 * and 2 visitor chairs on the east side instead of member desks.
 *
 * Door placement deviation (measured, strict-BFS): a room-centered door
 * (gap +140..+220) puts its single free nav tunnel column inside the
 * desk-4 column for every origin, sealing the interior (desk pads plus
 * south-wall pads leave no free cell row between desk row 2 and the
 * wall). The door gap is therefore at +114..+194 (center +154), aligned
 * with the inter-desk aisle (+124..+166): its free tunnel column is the
 * aisle column for origins x1820/2240/2660 alike, and desk-2/4 sit at
 * +166 (not +164) so that aisle column is free at every origin. All
 * seats are strict-BFS reachable only with this alignment (departments
 * tests); the room-centered/+164 geometry is pocket-sealed.
 * Door gaps are 80 units (not the 40-unit door slab): buildNavGrid pads
 * walls by 15 per side, so a 40 gap seals in the 25px nav grid.
 *
 * Migration v3 (ensureOfficeUniformRooms): (a) signature-relocates
 * member/lead/COO desks sitting EXACTLY at known previous default coords
 * (Sprint 4 originals, Sprint 5 east coords, Sprint 6 lead coords) to
 * their uniform template coords; user-moved desks are untouched.
 * (b) signature-removes Sprint 6 room walls/accessories (room- and
 * coo-office- prefixed ids at exact Sprint 6 seed signatures, regenerated below
 * from the previous rects/specs) regardless of the old v1 rooms flag.
 * (c) flag-gated add of the uniform rooms: when the v3 flag is marked
 * the ensure skips all changes, so deliberate deletions stay deleted.
 * The QA lab in the west remains a lab facility (its items are
 * untouched); verification's department room is the new uniform east
 * room (room-verification in departments.ts).
 */
export interface DepartmentRoomRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const uniformRectFromOrigin = (origin: { x: number; y: number }): DepartmentRoomRect => ({
  x: origin.x,
  y: origin.y,
  w: UNIFORM_ROOM_W,
  h: UNIFORM_ROOM_H,
});

export const DEPARTMENT_ROOM_RECTS: Record<DepartmentId, DepartmentRoomRect> =
  {
    strategy: uniformRectFromOrigin(UNIFORM_DEPARTMENT_ROOM_ORIGINS.strategy),
    architecture: uniformRectFromOrigin(
      UNIFORM_DEPARTMENT_ROOM_ORIGINS.architecture,
    ),
    agents: uniformRectFromOrigin(UNIFORM_DEPARTMENT_ROOM_ORIGINS.agents),
    experience: uniformRectFromOrigin(
      UNIFORM_DEPARTMENT_ROOM_ORIGINS.experience,
    ),
    verification: uniformRectFromOrigin(
      UNIFORM_DEPARTMENT_ROOM_ORIGINS.verification,
    ),
  };

export const COO_OFFICE_ROOM_RECT: DepartmentRoomRect = uniformRectFromOrigin(
  UNIFORM_COO_OFFICE_ROOM_ORIGIN,
);

// Sprint 6 room rects (pre-uniform): kept only to regenerate the exact
// Sprint 6 wall/rug/accessory seed signatures for migration-v3 removal.
const PREVIOUS_DEPARTMENT_ROOM_RECTS: Record<DepartmentId, DepartmentRoomRect> =
  {
    strategy: { x: 185, y: 100, w: 295, h: 240 },
    architecture: { x: 1910, y: 495, w: 290, h: 225 },
    agents: { x: 1910, y: 125, w: 290, h: 250 },
    experience: { x: 70, y: 360, w: 650, h: 145 },
    verification: {
      x: QA_LAB_X,
      y: EAST_WING_ROOM_TOP_Y,
      w: QA_LAB_END_X - QA_LAB_X + WALL_THICKNESS,
      h: EAST_WING_ROOM_HEIGHT,
    },
  };

const PREVIOUS_COO_OFFICE_ROOM_RECT: DepartmentRoomRect = {
  x: 875,
  y: 205,
  w: 170,
  h: 125,
};

type RoomDoorSide = "north" | "south" | "east" | "west";

const ROOM_DOOR_GAP = 80;

const roomItem = (
  stableId: string,
  item: Omit<FurnitureItem, "_uid" | "id">,
): FurnitureItem => ({ ...item, _uid: stableId, id: stableId });

const buildRoomWalls = (
  prefix: string,
  rect: DepartmentRoomRect,
  doorSide: RoomDoorSide,
  doorAt: number,
): FurnitureItem[] => {
  const items: FurnitureItem[] = [];
  let wallCount = 0;
  const wall = (x: number, y: number, w: number, h: number) => {
    if (w <= 0 || h <= 0) return;
    wallCount += 1;
    items.push(
      roomItem(prefix + "-wall-" + String(wallCount), {
        type: "wall",
        x,
        y,
        w,
        h,
      }),
    );
  };
  const horizontalWall = (y: number, hasDoor: boolean) => {
    if (hasDoor) {
      wall(rect.x, y, doorAt - rect.x, WALL_THICKNESS);
      wall(
        doorAt + ROOM_DOOR_GAP,
        y,
        rect.x + rect.w - (doorAt + ROOM_DOOR_GAP),
        WALL_THICKNESS,
      );
    } else {
      wall(rect.x, y, rect.w, WALL_THICKNESS);
    }
  };
  const verticalWall = (x: number, hasDoor: boolean) => {
    if (hasDoor) {
      wall(x, rect.y, WALL_THICKNESS, doorAt - rect.y);
      wall(
        x,
        doorAt + ROOM_DOOR_GAP,
        WALL_THICKNESS,
        rect.y + rect.h - (doorAt + ROOM_DOOR_GAP),
      );
    } else {
      wall(x, rect.y, WALL_THICKNESS, rect.h);
    }
  };
  horizontalWall(rect.y, doorSide === "north");
  horizontalWall(rect.y + rect.h - WALL_THICKNESS, doorSide === "south");
  verticalWall(rect.x, doorSide === "west");
  verticalWall(rect.x + rect.w - WALL_THICKNESS, doorSide === "east");
  const doorId = prefix + "-door";
  if (doorSide === "north" || doorSide === "south") {
    items.push(
      roomItem(doorId, {
        type: "door",
        x: doorAt + ROOM_DOOR_GAP / 2 - DOOR_LENGTH / 2,
        y: doorSide === "north" ? rect.y : rect.y + rect.h - DOOR_THICKNESS,
        w: DOOR_LENGTH,
        h: DOOR_THICKNESS,
        facing: 0,
      }),
    );
  } else {
    const wallX =
      doorSide === "west" ? rect.x : rect.x + rect.w - WALL_THICKNESS;
    items.push(
      roomItem(doorId, {
        type: "door",
        x: wallX + WALL_THICKNESS / 2 - DOOR_LENGTH / 2,
        y: doorAt + ROOM_DOOR_GAP / 2 - DOOR_THICKNESS / 2,
        w: DOOR_LENGTH,
        h: DOOR_THICKNESS,
        facing: 90,
      }),
    );
  }
  return items;
};

const buildRoomRug = (
  prefix: string,
  rect: DepartmentRoomRect,
): FurnitureItem =>
  roomItem(prefix + "-rug", {
    type: "rug",
    x: rect.x + 20,
    y: rect.y + 20,
    w: rect.w - 40,
    h: rect.h - 40,
  });

interface RoomAccessorySeed {
  kind: "chair" | "monitor" | "plant" | "lamp" | "shelf";
  x: number;
  y: number;
  w?: number;
  h?: number;
  facing?: number;
}

const ACCESSORY_TYPE: Record<RoomAccessorySeed["kind"], string> = {
  chair: "chair",
  monitor: "computer",
  plant: "plant",
  lamp: "lamp",
  shelf: "bookshelf",
};

const buildAccessories = (
  prefix: string,
  accessories: RoomAccessorySeed[],
): FurnitureItem[] =>
  accessories.map((accessory) => {
    const item: Omit<FurnitureItem, "_uid" | "id"> = {
      type: ACCESSORY_TYPE[accessory.kind],
      x: accessory.x,
      y: accessory.y,
    };
    if (accessory.w !== undefined) item.w = accessory.w;
    if (accessory.h !== undefined) item.h = accessory.h;
    if (accessory.facing !== undefined) item.facing = accessory.facing;
    else if (accessory.kind === "chair") item.facing = 180;
    return roomItem(prefix + "-" + accessory.kind, item);
  });

const ensureRoomCandidates = (
  items: FurnitureItem[],
  candidates: FurnitureItem[],
  namespace = "default",
  hasMigration: (namespace: string) => boolean = hasDepartmentRoomsMigrationApplied,
): FurnitureItem[] => {
  if (hasMigration(namespace)) return items;
  const presentIds = new Set<string>();
  for (const item of items) {
    presentIds.add(item._uid);
    if (typeof item.id === "string" && item.id.length > 0) {
      presentIds.add(item.id);
    }
  }
  const missing = candidates.filter(
    (candidate) => !presentIds.has(candidate._uid),
  );
  if (missing.length === 0) return items;
  // Walls, desks, accessories and door slabs are skipped when their
  // spot is occupied by a non-room item (areas occupancy pattern;
  // S7-04 wall guard, S7-09 door guard). A door is also skipped when
  // an adjacent wall segment was skipped in this pass. Rugs never
  // block, and already-present room/department items do not block
  // re-adding a deleted room item.
  const blockers = items.filter(
    (item) =>
      item.type !== "rug" &&
      !item._uid.startsWith("room-") &&
      !item._uid.startsWith("coo-office-") &&
      !item._uid.startsWith("dept-"),
  );
  const isBlocked = (candidate: FurnitureItem): boolean =>
    deskOverlapsExisting(candidate, blockers);
  const skippedWalls = missing.filter(
    (candidate) => candidate.type === "wall" && isBlocked(candidate),
  );
  // Adjacent = collinear with the door (shared x or y range) within
  // the 40px door/gap margin (south gap leaves 20px each side of the
  // slab). Non-adjacent walls of the same room do not skip the door.
  const isAdjacentToSkippedWall = (door: FurnitureItem): boolean => {
    const doorBounds = getItemBounds(door);
    return skippedWalls.some((wall) => {
      const wallBounds = getItemBounds(wall);
      const dx = Math.max(
        0,
        Math.max(
          wallBounds.x - (doorBounds.x + doorBounds.w),
          doorBounds.x - (wallBounds.x + wallBounds.w),
        ),
      );
      const dy = Math.max(
        0,
        Math.max(
          wallBounds.y - (doorBounds.y + doorBounds.h),
          doorBounds.y - (wallBounds.y + wallBounds.h),
        ),
      );
      return (dx === 0 && dy <= 40) || (dy === 0 && dx <= 40);
    });
  };
  const fillable = missing.filter((candidate) => {
    if (candidate.type === "rug") return true;
    if (candidate.type === "door") {
      return !isBlocked(candidate) && !isAdjacentToSkippedWall(candidate);
    }
    return !isBlocked(candidate);
  });
  if (fillable.length === 0) return items;
  return [...items, ...fillable];
};

// South door gap +114..+194 (center +154), aligned with the inter-desk
// aisle: see the deviation note on DEPARTMENT_ROOM_RECTS above.
const UNIFORM_DOOR_START_OFFSET = 114;
const UNIFORM_COO_DESK_W = 130;

interface UniformRoomParams {
  prefix: string;
  rect: DepartmentRoomRect;
  leadDeskId: string;
  leadDeskW?: number;
  memberDeskIds?: readonly string[];
  visitorChairs?: boolean;
}

// One shared template for every department room and the COO office, so
// relative coords are identical by construction. Desk triples copy the
// existing desk pattern (chair + monitor per desk): chair south of the
// desk facing it (facing 0), monitor on the desk at +35,+15.
const buildUniformRoomItems = (params: UniformRoomParams): FurnitureItem[] => {
  const { prefix, rect } = params;
  const deskTriple = (
    label: string,
    deskId: string,
    x: number,
    y: number,
    w?: number,
  ): FurnitureItem[] => [
    roomItem(deskId, {
      type: "desk_cubicle",
      x,
      y,
      ...(w !== undefined ? { w, h: 55 } : {}),
    }),
    roomItem(prefix + "-chair-" + label, {
      type: "chair",
      x: x + 38,
      y: y + 56,
      facing: 0,
    }),
    roomItem(prefix + "-monitor-" + label, {
      type: "computer",
      x: x + 35,
      y: y + 15,
    }),
  ];
  const leadX = rect.x + UNIFORM_LEAD_DESK_OFFSET.x;
  const leadY = rect.y + UNIFORM_LEAD_DESK_OFFSET.y;
  const memberDeskIds = params.memberDeskIds ?? [];
  return [
    ...buildRoomWalls(prefix, rect, "south", rect.x + UNIFORM_DOOR_START_OFFSET),
    buildRoomRug(prefix, rect),
    ...deskTriple("lead", params.leadDeskId, leadX, leadY, params.leadDeskW),
    ...memberDeskIds.flatMap((deskId, index) => {
      const offset = UNIFORM_MEMBER_DESK_OFFSETS[index];
      return deskTriple(
        String(index + 1),
        deskId,
        rect.x + offset.x,
        rect.y + offset.y,
      );
    }),
    roomItem(prefix + "-shelf", {
      type: "bookshelf",
      x: rect.x + 302,
      y: rect.y + 110,
      w: 50,
      h: 60,
    }),
    roomItem(prefix + "-plant", {
      type: "plant",
      x: rect.x + 320,
      y: rect.y + 20,
    }),
    roomItem(prefix + "-lamp", {
      type: "lamp",
      x: rect.x + 20,
      y: rect.y + 238,
    }),
    ...(params.visitorChairs
      ? [
          roomItem(prefix + "-visitor-chair-1", {
            type: "chair",
            x: rect.x + 274,
            y: rect.y + 110,
            facing: 270,
          }),
          roomItem(prefix + "-visitor-chair-2", {
            type: "chair",
            x: rect.x + 274,
            y: rect.y + 160,
            facing: 270,
          }),
        ]
      : []),
  ];
};

const buildAllUniformRoomItems = (): FurnitureItem[] => [
  ...(Object.keys(DEPARTMENT_ROOM_RECTS) as DepartmentId[]).flatMap(
    (departmentId) =>
      buildUniformRoomItems({
        prefix: "room-" + departmentId,
        rect: DEPARTMENT_ROOM_RECTS[departmentId],
        leadDeskId: "dept-" + departmentId + "-lead-desk",
        memberDeskIds: OFFICE_DEPARTMENT_DESK_IDS[departmentId],
      }),
  ),
  ...buildUniformRoomItems({
    prefix: "coo-office",
    rect: COO_OFFICE_ROOM_RECT,
    leadDeskId: "coo-office-desk",
    leadDeskW: UNIFORM_COO_DESK_W,
    visitorChairs: true,
  }),
];

// Sprint 6 lead/COO desk coords (exact seed signatures from the
// pre-uniform ensures) -> uniform template coords (+24,+20 per room).
const PREVIOUS_LEAD_DESK_COORDS_BY_UID = new Map<string, { x: number; y: number }[]>([
  ["dept-strategy-lead-desk", [{ x: 330, y: 118 }]],
  ["dept-architecture-lead-desk", [{ x: 2088, y: 503 }]],
  ["dept-agents-lead-desk", [{ x: 2088, y: 308 }]],
  ["dept-experience-lead-desk", [{ x: 590, y: 425 }]],
  ["dept-verification-lead-desk", [{ x: 1366, y: 613 }]],
  ["coo-office-desk", [{ x: 883, y: 213 }]],
]);

const uniformLeadDeskTarget = (
  rect: DepartmentRoomRect,
  w?: number,
): DeskRelocationTarget => ({
  x: rect.x + UNIFORM_LEAD_DESK_OFFSET.x,
  y: rect.y + UNIFORM_LEAD_DESK_OFFSET.y,
  ...(w !== undefined ? { w, h: 55 } : {}),
});

const UNIFORM_DESK_TARGETS_BY_UID = new Map<string, DeskRelocationTarget>([
  ...CURRENT_DEPARTMENT_DESK_BY_UID.entries(),
  ...(Object.keys(DEPARTMENT_ROOM_RECTS) as DepartmentId[]).map(
    (departmentId) =>
      [
        "dept-" + departmentId + "-lead-desk",
        uniformLeadDeskTarget(DEPARTMENT_ROOM_RECTS[departmentId]),
      ] as const,
  ),
  [
    "coo-office-desk",
    uniformLeadDeskTarget(COO_OFFICE_ROOM_RECT, UNIFORM_COO_DESK_W),
  ] as const,
]);

const PREVIOUS_UNIFORM_DESK_COORDS_BY_UID = new Map(
  PREVIOUS_DEPARTMENT_DESK_COORDS_BY_UID,
);
for (const [uid, coords] of PREVIOUS_LEAD_DESK_COORDS_BY_UID) {
  PREVIOUS_UNIFORM_DESK_COORDS_BY_UID.set(uid, coords);
}

// Regenerate the exact Sprint 6 room items (walls, door, rug and
// accessories only; lead/COO desks are relocated, not removed) from
// the previous rects/specs above, and collect their signatures.
const buildPreviousSprint6RoomItems = (): FurnitureItem[] => {
  const room = (
    prefix: string,
    rect: DepartmentRoomRect,
    doorSide: RoomDoorSide,
    doorAt: number,
    accessories: RoomAccessorySeed[],
  ): FurnitureItem[] => [
    ...buildRoomWalls(prefix, rect, doorSide, doorAt),
    buildRoomRug(prefix, rect),
    ...buildAccessories(prefix, accessories),
  ];
  return [
    ...room("room-strategy", PREVIOUS_DEPARTMENT_ROOM_RECTS.strategy, "east", 220, [
      { kind: "monitor", x: 365, y: 133 },
      { kind: "chair", x: 435, y: 143, facing: 270 },
      { kind: "plant", x: 448, y: 258 },
      { kind: "lamp", x: 442, y: 176 },
    ]),
    ...room(
      "room-architecture",
      PREVIOUS_DEPARTMENT_ROOM_RECTS.architecture,
      "north",
      1950,
      [
        { kind: "monitor", x: 2123, y: 518 },
        { kind: "chair", x: 2126, y: 563, facing: 0 },
        { kind: "plant", x: 1918, y: 688 },
        { kind: "lamp", x: 1918, y: 590 },
      ],
    ),
    ...room("room-agents", PREVIOUS_DEPARTMENT_ROOM_RECTS.agents, "south", 1950, [
      { kind: "monitor", x: 2123, y: 323 },
      { kind: "chair", x: 2059, y: 323, facing: 90 },
      { kind: "plant", x: 2168, y: 133 },
      { kind: "lamp", x: 1918, y: 133 },
    ]),
    ...room(
      "room-experience",
      PREVIOUS_DEPARTMENT_ROOM_RECTS.experience,
      "east",
      375,
      [
        { kind: "monitor", x: 625, y: 440 },
        { kind: "chair", x: 628, y: 396 },
        { kind: "plant", x: 78, y: 376 },
        { kind: "lamp", x: 78, y: 467 },
      ],
    ),
    ...buildAccessories("room-verification", [
      { kind: "chair", x: 1404, y: 584 },
      { kind: "monitor", x: 1401, y: 628 },
      { kind: "shelf", x: 1476, y: 125, w: 50, h: 60 },
      { kind: "plant", x: 1366, y: 558 },
      { kind: "lamp", x: 1366, y: 500 },
    ]),
    ...room("coo-office", PREVIOUS_COO_OFFICE_ROOM_RECT, "south", 900, [
      { kind: "chair", x: 931, y: 273, facing: 0 },
      { kind: "monitor", x: 933, y: 228 },
      { kind: "plant", x: 1013, y: 213 },
      { kind: "lamp", x: 1007, y: 282 },
    ]),
  ];
};

const PREVIOUS_SPRINT6_ROOM_SIGNATURES = new Set(
  buildPreviousSprint6RoomItems().map(createFurnitureSignature),
);

const isPreviousSprint6RoomItem = (item: FurnitureItem): boolean =>
  (item._uid.startsWith("room-") ||
    (item._uid.startsWith("coo-office-") &&
      item._uid !== "coo-office-desk")) &&
  PREVIOUS_SPRINT6_ROOM_SIGNATURES.has(createFurnitureSignature(item));

/**
 * Migration v3: replaces the Sprint 6 room layout with the uniform
 * east-quarter rooms. When the v3 flag is marked, skips all changes
 * (deliberate deletions stay deleted). Otherwise: removes Sprint 6
 * room walls/accessories by exact signature (regardless of the old v1
 * rooms flag), signature-relocates member/lead/COO desks sitting at
 * known previous default coords to their uniform template coords
 * (user-moved desks untouched), then adds any missing uniform room
 * items (occupied non-room spots are skipped silently).
 * Idempotent by stable id; same reference returned when unchanged.
 * Sprint 6 ensures delegate here, keeping their exported names.
 */
export const ensureOfficeUniformRooms = (
  items: FurnitureItem[],
  namespace = "default",
): FurnitureItem[] => {
  if (hasUniformRoomsMigrationApplied(namespace)) return items;
  const withoutPreviousRooms = items.filter(
    (item) => !isPreviousSprint6RoomItem(item),
  );
  const relocated = relocateDesksByPreviousCoords(
    withoutPreviousRooms.length === items.length ? items : withoutPreviousRooms,
    UNIFORM_DESK_TARGETS_BY_UID,
    PREVIOUS_UNIFORM_DESK_COORDS_BY_UID,
  );
  return ensureRoomCandidates(
    relocated,
    buildAllUniformRoomItems(),
    namespace,
    hasUniformRoomsMigrationApplied,
  );
};

export const ensureOfficeDepartmentRooms = (
  items: FurnitureItem[],
  namespace = "default",
): FurnitureItem[] => ensureOfficeUniformRooms(items, namespace);

export const ensureOfficeVerificationLeadDesk = (
  items: FurnitureItem[],
  namespace = "default",
): FurnitureItem[] => ensureOfficeUniformRooms(items, namespace);

export const ensureOfficeCooOffice = (
  items: FurnitureItem[],
  namespace = "default",
): FurnitureItem[] => ensureOfficeUniformRooms(items, namespace);
