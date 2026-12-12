import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { COO_OFFICE, OFFICE_DEPARTMENTS } from "@/lib/office/departments";
import {
  COO_OFFICE_ROOM_RECT,
  DEPARTMENT_ROOM_RECTS,
  OFFICE_DEPARTMENT_DESK_IDS,
  ensureOfficeCooOffice,
  ensureOfficeDepartmentRooms,
  ensureOfficeVerificationLeadDesk,
  materializeDefaults,
} from "@/features/retro-office/core/furnitureDefaults";
import type { FurnitureItem } from "@/features/retro-office/core/types";
import {
  astar,
  buildNavGrid,
  getDeskLocations,
  ROAM_POINTS,
} from "@/features/retro-office/core/navigation";
import { CANVAS_H, CANVAS_W } from "@/features/retro-office/core/constants";

// Strict room reachability (S6-10 remainder). Seat points come from
// getDeskLocations (deskSeatForItem alignment over desk_cubicle items,
// as in departments.test, including the COO south chair-side seat).
// The exact seat-point cell is nav-pad blocked for most desks, so the
// asserted cell is the seat's first free cell: the same spiral snap
// astar applies to blocked endpoints (findFree in navigation.ts).
// Traversal itself is a strict 4-direction flood fill (no snapping,
// no diagonals) over buildNavGrid cells.

const CELL = 25;
const COLS = Math.ceil(CANVAS_W / CELL);
const ROWS = Math.ceil(CANVAS_H / CELL);

const buildRoomLayout = (): FurnitureItem[] => {
  let layout = ensureOfficeDepartmentRooms(materializeDefaults("office"));
  layout = ensureOfficeVerificationLeadDesk(layout);
  layout = ensureOfficeCooOffice(layout);
  return layout;
};

type Cell = { c: number; r: number };

const cellOfPoint = (x: number, y: number): Cell => ({
  c: Math.floor(x / CELL),
  r: Math.floor(y / CELL),
});

const cellIndex = (cell: Cell): number => cell.r * COLS + cell.c;

// Mirrors astar's findFree endpoint snap in navigation.ts.
const firstFreeCell = (
  grid: Uint8Array,
  cell: Cell,
): (Cell & { dist: number }) | null => {
  if (!grid[cellIndex(cell)]) return { ...cell, dist: 0 };
  for (let distance = 1; distance < 10; distance += 1) {
    for (let rowOffset = -distance; rowOffset <= distance; rowOffset += 1) {
      for (
        let columnOffset = -distance;
        columnOffset <= distance;
        columnOffset += 1
      ) {
        if (
          Math.abs(rowOffset) !== distance &&
          Math.abs(columnOffset) !== distance
        ) {
          continue;
        }
        const nextRow = cell.r + rowOffset;
        const nextColumn = cell.c + columnOffset;
        if (
          nextRow < 0 ||
          nextRow >= ROWS ||
          nextColumn < 0 ||
          nextColumn >= COLS
        ) {
          continue;
        }
        if (!grid[nextRow * COLS + nextColumn]) {
          return { c: nextColumn, r: nextRow, dist: distance };
        }
      }
    }
  }
  return null;
};

// Strict 4-direction flood fill (pattern from departments.test).
const bfsSeen = (grid: Uint8Array, origin: Cell): Uint8Array => {
  const seen = new Uint8Array(COLS * ROWS);
  const stack: Array<[number, number]> = [[origin.c, origin.r]];
  while (stack.length > 0) {
    const [c, r] = stack.pop() as [number, number];
    const idx = r * COLS + c;
    if (seen[idx] || grid[idx]) continue;
    seen[idx] = 1;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc >= 0 && nr >= 0 && nc < COLS && nr < ROWS && !seen[nr * COLS + nc]) {
        stack.push([nc, nr]);
      }
    }
  }
  return seen;
};

const freeCellsInRect = (
  grid: Uint8Array,
  rect: { x: number; y: number; w: number; h: number },
): Cell[] => {
  const cells: Cell[] = [];
  for (let r = Math.floor(rect.y / CELL); r < Math.ceil((rect.y + rect.h) / CELL); r += 1) {
    for (let c = Math.floor(rect.x / CELL); c < Math.ceil((rect.x + rect.w) / CELL); c += 1) {
      if (!grid[r * COLS + c]) cells.push({ c, r });
    }
  }
  return cells;
};

describe("department room strict reachability (BFS, first-free seat cells)", () => {
  const layout = buildRoomLayout();
  const grid = buildNavGrid(layout);
  const deskItems = layout.filter((item) => item.type === "desk_cubicle");
  const deskSeats = getDeskLocations(layout);
  const seatInfoByUid = new Map<
    string,
    {
      seat: { x: number; y: number };
      exactCell: Cell;
      exactBlocked: number;
      firstFree: (Cell & { dist: number }) | null;
    }
  >(
    deskItems.map((item, index) => {
      const seat = deskSeats[index] as { x: number; y: number };
      const exactCell = cellOfPoint(seat.x, seat.y);
      return [
        item._uid,
        {
          seat,
          exactCell,
          exactBlocked: grid[cellIndex(exactCell)],
          firstFree: firstFreeCell(grid, exactCell),
        },
      ];
    }),
  );
  const mustSeatInfo = (uid: string) => {
    const info = seatInfoByUid.get(uid);
    if (!info || !info.firstFree) throw new Error("missing seat info " + uid);
    return info;
  };
  const roomUids = (deptId: "architecture" | "agents" | "experience" | "strategy" | "verification") => [
    OFFICE_DEPARTMENTS.find((dept) => dept.id === deptId)?.leadDeskId as string,
    ...OFFICE_DEPARTMENT_DESK_IDS[deptId],
  ];
  const expectBfsReached = (seen: Uint8Array, uid: string) => {
    const info = mustSeatInfo(uid);
    expect(
      seen[cellIndex(info.firstFree as Cell & { dist: number })],
      uid + " first-free seat cell (" + info.firstFree?.c + "," + info.firstFree?.r + ")",
    ).toBe(1);
  };
  const roamOrigin = cellOfPoint(ROAM_POINTS[0].x, ROAM_POINTS[0].y);
  const roamSeen = bfsSeen(grid, roamOrigin);

  it("architecture, agents, experience (lead + every member) and COO seats are strict-BFS-reached from ROAM_POINTS[0]", () => {
    expect(grid[cellIndex(roamOrigin)], "ROAM_POINTS[0] origin cell free").toBe(0);
    expect(roamSeen[cellIndex(roamOrigin)]).toBe(1);

    for (const deptId of ["architecture", "agents", "experience"] as const) {
      for (const uid of roomUids(deptId)) {
        expectBfsReached(roamSeen, uid);
        const info = mustSeatInfo(uid);
        expect(
          astar(ROAM_POINTS[0].x, ROAM_POINTS[0].y, info.seat.x, info.seat.y, grid)
            .length,
          uid + " astar cross-check",
        ).toBeGreaterThan(0);
      }
    }
    // Experience seats are exact-cell free (snap distance 0).
    for (const uid of roomUids("experience")) {
      expect(mustSeatInfo(uid).firstFree?.dist, uid + " snap dist").toBe(0);
      expect(mustSeatInfo(uid).exactBlocked, uid + " exact seat cell").toBe(0);
    }

    // COO: south chair-side seat from getDeskLocations, exact cell free
    // and inside the COO office room rect.
    const cooInfo = mustSeatInfo(COO_OFFICE.deskId);
    expect(cooInfo.firstFree?.dist, COO_OFFICE.deskId + " snap dist").toBe(0);
    expectBfsReached(roamSeen, COO_OFFICE.deskId);
    expect(
      astar(ROAM_POINTS[0].x, ROAM_POINTS[0].y, cooInfo.seat.x, cooInfo.seat.y, grid)
        .length,
      COO_OFFICE.deskId + " astar cross-check",
    ).toBeGreaterThan(0);
    const cooCell = cooInfo.exactCell;
    expect(cooCell.c).toBeGreaterThanOrEqual(Math.floor(COO_OFFICE_ROOM_RECT.x / CELL));
    expect(cooCell.c).toBeLessThan(
      Math.ceil((COO_OFFICE_ROOM_RECT.x + COO_OFFICE_ROOM_RECT.w) / CELL),
    );
    expect(cooCell.r).toBeGreaterThanOrEqual(Math.floor(COO_OFFICE_ROOM_RECT.y / CELL));
    expect(cooCell.r).toBeLessThan(
      Math.ceil((COO_OFFICE_ROOM_RECT.y + COO_OFFICE_ROOM_RECT.h) / CELL),
    );
  });

  it("strategy: ROAM strict-BFS reaches lead + desk-2 + desk-4 (lead+2 members); desk-1/desk-3 share a sealed first-free pocket cell unreachable from ROAM", () => {
    // ROAM-origin exemption (documented): the pre-existing meeting
    // round_table nav pad (plus desk/wall pads) seals the first-free
    // cells of desk-1 and desk-3 in a pocket component west of the
    // room; astar therefore also returns no path for those two seats
    // (departments.test asserts only desk-2 for strategy members).
    for (const uid of [
      "dept-strategy-lead-desk",
      "dept-strategy-desk-2",
      "dept-strategy-desk-4",
    ]) {
      expectBfsReached(roamSeen, uid);
      const info = mustSeatInfo(uid);
      expect(
        astar(ROAM_POINTS[0].x, ROAM_POINTS[0].y, info.seat.x, info.seat.y, grid)
          .length,
        uid + " astar cross-check",
      ).toBeGreaterThan(0);
    }
    const desk1 = mustSeatInfo("dept-strategy-desk-1");
    const desk3 = mustSeatInfo("dept-strategy-desk-3");
    // Both seats snap to the same pocket cell (5,10) at probe time.
    expect(desk1.firstFree?.c, "desk-1/desk-3 pocket cell (c)").toBe(
      desk3.firstFree?.c,
    );
    expect(desk1.firstFree?.r, "desk-1/desk-3 pocket cell (r)").toBe(
      desk3.firstFree?.r,
    );
    expect(
      roamSeen[cellIndex(desk1.firstFree as Cell & { dist: number })],
      "desk-1/desk-3 pocket cell not ROAM-reached (sealed)",
    ).toBe(0);
  });

  it("strategy: no single interior origin reaches all seats — rect has zero free cells; pocket origin covers desk-1/desk-3, ROAM+pocket together cover all five", () => {
    // Runtime probe (definitive): the strategy rect contains zero
    // free nav cells in current defaults, so a single interior-origin
    // BFS reaching all five seats is impossible; seat first-free
    // cells split between the ROAM component (lead/desk-2/desk-4)
    // and the sealed pocket component (desk-1/desk-3).
    expect(
      freeCellsInRect(grid, DEPARTMENT_ROOM_RECTS.strategy),
      "strategy rect free cells",
    ).toEqual([]);

    const pocketCell = mustSeatInfo("dept-strategy-desk-1")
      .firstFree as Cell & { dist: number };
    // Pocket snap cell lies west of the strategy rect (x185 -> col 7).
    expect(pocketCell.c).toBeLessThan(
      Math.floor(DEPARTMENT_ROOM_RECTS.strategy.x / CELL),
    );
    const pocketSeen = bfsSeen(grid, pocketCell);
    for (const uid of ["dept-strategy-desk-1", "dept-strategy-desk-3"]) {
      expect(pocketSeen[cellIndex(mustSeatInfo(uid).firstFree as Cell)], uid + " pocket BFS").toBe(1);
    }
    // Union coverage: every strategy seat reached from ROAM or pocket.
    for (const uid of roomUids("strategy")) {
      const info = mustSeatInfo(uid);
      const idx = cellIndex(info.firstFree as Cell & { dist: number });
      expect(
        Math.max(roamSeen[idx], pocketSeen[idx]),
        uid + " ROAM-or-pocket coverage",
      ).toBe(1);
    }
  });

  it("verification: lead seat ROAM-reached via the QA east-wall corridor (S6-09); desk-1..4 seats stay in sealed interior pockets", () => {
    // S6-09 flipped verdict (probe on this full layout): the widened
    // QA west-door tunnel frees corridor cell (54,11) (row10 stays
    // pad-blocked) but remains a sealed pocket (not ROAM-seen) behind
    // the kettlebell/test_bench pads; the lead seat first-free cell
    // (57,23) is ROAM-reached through the QA east-wall gap (tunnel
    // row23 cols58-62, shelf moved clear), while desk-1..4 pockets
    // stay sealed. Defaults-grid BFS: 5285 -> 5299 cells.
    const qaRect = DEPARTMENT_ROOM_RECTS.verification;
    const corridorCol = Math.floor(qaRect.x / CELL);
    expect(grid[10 * COLS + corridorCol], "QA corridor cell (54,10) blocked").toBe(1);
    expect(grid[11 * COLS + corridorCol], "QA corridor cell (54,11) free (widened tunnel)").toBe(0);
    expect(roamSeen[11 * COLS + corridorCol], "QA west tunnel (54,11) not ROAM-seen (sealed pocket)").toBe(0);
    for (const uid of roomUids("verification")) {
      const info = mustSeatInfo(uid);
      expect(
        roamSeen[cellIndex(info.firstFree as Cell & { dist: number })],
        uid + " ROAM-reached",
      ).toBe(uid.endsWith("lead-desk") ? 1 : 0);
    }

    // Interior QA pockets: exactly ten free cells lie inside the QA
    // rect. Four are the distinct seat first-free cells, grouped as
    // lead | desk-1+desk-2 | desk-3 | desk-4; the rest are the second
    // cell of the desk-4 pocket, the widened west-tunnel cell (54,11),
    // and the east-door tunnel row23 cells (58..61,23).
    const seatFirstFreeCells = roomUids("verification").map(
      (uid) => mustSeatInfo(uid).firstFree as Cell & { dist: number },
    );
    const distinctSeatCells = [
      ...new Map(
        seatFirstFreeCells.map((cell) => [cell.c + "," + cell.r, cell]),
      ).values(),
    ];
    const rectFreeCells = freeCellsInRect(grid, qaRect);
    expect(rectFreeCells, "QA rect free cell count").toHaveLength(10);
    expect(distinctSeatCells, "distinct seat first-free cells").toHaveLength(4);
    for (const cell of distinctSeatCells) {
      expect(
        rectFreeCells.some((free) => free.c === cell.c && free.r === cell.r),
        "seat first-free cell " + cell.c + "," + cell.r + " free in QA rect",
      ).toBe(true);
    }
    const extraFreeCells = rectFreeCells.filter(
      (free) =>
        !distinctSeatCells.some(
          (cell) => cell.c === free.c && cell.r === free.r,
        ),
    );
    expect(extraFreeCells, "QA rect non-seat free cells").toHaveLength(6);
    const desk4Origin = mustSeatInfo("dept-verification-desk-4")
      .firstFree as Cell & { dist: number };
    const desk4Seen = bfsSeen(grid, desk4Origin);
    expect(
      extraFreeCells.filter((cell) => desk4Seen[cellIndex(cell)] === 1),
      "desk-4 pocket second free cell BFS (exactly one extra)",
    ).toHaveLength(1);
    expect(
      mustSeatInfo("dept-verification-desk-1").firstFree?.c,
      "desk-1/desk-2 share QA pocket cell (c)",
    ).toBe(mustSeatInfo("dept-verification-desk-2").firstFree?.c);
    expect(
      mustSeatInfo("dept-verification-desk-1").firstFree?.r,
      "desk-1/desk-2 share QA pocket cell (r)",
    ).toBe(mustSeatInfo("dept-verification-desk-2").firstFree?.r);

    // BFS from each pocket origin reaches its own seat group.
    const pocketOrigins = [
      "dept-verification-lead-desk",
      "dept-verification-desk-1",
      "dept-verification-desk-3",
      "dept-verification-desk-4",
    ];
    for (const originUid of pocketOrigins) {
      const origin = mustSeatInfo(originUid).firstFree as Cell & { dist: number };
      const seen = bfsSeen(grid, origin);
      expect(seen[cellIndex(origin)], originUid + " pocket origin seen").toBe(1);
      for (const uid of roomUids("verification")) {
        const info = mustSeatInfo(uid);
        if (
          info.firstFree?.c === origin.c &&
          info.firstFree?.r === origin.r
        ) {
          expect(seen[cellIndex(info.firstFree)], uid + " QA pocket BFS").toBe(1);
        }
      }
    }

    // Interior astar cross-check (mirrors departments.test QA origin).
    const leadInfo = mustSeatInfo("dept-verification-lead-desk");
    expect(
      astar(1420, 590, leadInfo.seat.x, leadInfo.seat.y, grid).length,
      "verification lead interior astar",
    ).toBeGreaterThan(0);
  });

  it("OfficeScreen seating uses hierarchyWithDemoLeads for departmentForAgent and desk-exists fallbacks before lead/COO desks (S6-07/S6-11 source guards)", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/features/office/screens/OfficeScreen.tsx"),
      "utf8",
    );
    // S6-07: demo-lead synthesis must feed department resolution in the
    // seating loop (currently departmentForAgent(officeHierarchy, ...)).
    expect(source).toContain(
      "departmentForAgent(hierarchyWithDemoLeads, agent.agentId)",
    );
    // S6-11: lead/COO desk preference must fall back when the desk is
    // absent from the default desk universe (deleted persisted desk).
    expect(source).toContain("DEFAULT_OFFICE_DESK_UIDS.includes(leadDeskUid)");
    expect(source).toContain(
      "DEFAULT_OFFICE_DESK_UIDS.includes(COO_OFFICE.deskId)",
    );
  });
});
