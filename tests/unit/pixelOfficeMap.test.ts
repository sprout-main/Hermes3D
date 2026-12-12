// Integrity checks for the Hermes HQ pixel map: bounds, walkability, and
// reachability of every desk seat and station tile from the spawn point.

import { describe, expect, it } from "vitest";

import {
  HQ_COLS,
  HQ_ROWS,
  buildHermesHqMap,
} from "@/features/pixel-office/map/hermesHqMap";
import { buildPixelNavGrid, tileCenter } from "@/features/pixel-office/map/navGrid";
import { OBJECT_FOOTPRINT } from "@/features/pixel-office/types";
import { astar2D } from "@/lib/office/pathfinding";

describe("hermes hq pixel map integrity", () => {
  const map = buildHermesHqMap();
  const grid = buildPixelNavGrid(map);
  const spawnCenter = tileCenter(map.spawn.tx, map.spawn.ty);

  const inBounds = (tx: number, ty: number): boolean =>
    tx >= 0 && ty >= 0 && tx < map.cols && ty < map.rows;

  const reachableFromSpawn = (tx: number, ty: number): boolean => {
    if (tx === map.spawn.tx && ty === map.spawn.ty) return true;
    const center = tileCenter(tx, ty);
    return astar2D(spawnCenter.x, spawnCenter.y, center.x, center.y, grid).length > 0;
  };

  it("keeps every desk tile and seat inside bounds", () => {
    for (const desk of map.desks) {
      expect(inBounds(desk.deskTx, desk.deskTy), `desk ${desk.id} tile`).toBe(true);
      expect(inBounds(desk.seatTx, desk.seatTy), `desk ${desk.id} seat`).toBe(true);
    }
  });

  it("keeps every station tile inside bounds", () => {
    for (const station of map.stations) {
      expect(inBounds(station.tx, station.ty), `station ${station.id}`).toBe(true);
    }
  });

  it("makes every desk seat walkable and reachable from spawn", () => {
    for (const desk of map.desks) {
      expect(
        grid.cells[desk.seatTy * grid.cols + desk.seatTx],
        `desk ${desk.id} seat (${desk.seatTx}, ${desk.seatTy}) blocked`,
      ).toBe(0);
      expect(
        reachableFromSpawn(desk.seatTx, desk.seatTy),
        `desk ${desk.id} seat (${desk.seatTx}, ${desk.seatTy}) unreachable`,
      ).toBe(true);
    }
  });

  it("makes every station tile walkable and reachable from spawn", () => {
    for (const station of map.stations) {
      expect(
        grid.cells[station.ty * grid.cols + station.tx],
        `station ${station.id} (${station.tx}, ${station.ty}) blocked`,
      ).toBe(0);
      expect(
        reachableFromSpawn(station.tx, station.ty),
        `station ${station.id} (${station.tx}, ${station.ty}) unreachable`,
      ).toBe(true);
    }
  });

  it("gives every desk a unique seat tile", () => {
    const seats = new Set(map.desks.map((desk) => `${desk.seatTx},${desk.seatTy}`));
    expect(seats.size).toBe(map.desks.length);
  });

  it("keeps all zones within map bounds", () => {
    for (const zone of map.zones) {
      expect(zone.tx, `zone ${zone.id} tx`).toBeGreaterThanOrEqual(0);
      expect(zone.ty, `zone ${zone.id} ty`).toBeGreaterThanOrEqual(0);
      expect(zone.tw, `zone ${zone.id} tw`).toBeGreaterThan(0);
      expect(zone.th, `zone ${zone.id} th`).toBeGreaterThan(0);
      expect(zone.tx + zone.tw, `zone ${zone.id} right edge`).toBeLessThanOrEqual(
        map.cols,
      );
      expect(zone.ty + zone.th, `zone ${zone.id} bottom edge`).toBeLessThanOrEqual(
        map.rows,
      );
    }
  });

  it("expands to 68 cols with a reachable east wing behind the x=56 wall", () => {
    expect(HQ_COLS).toBe(68);
    expect(HQ_ROWS).toBe(42);
    expect(map.cols).toBe(68);
    expect(map.rows).toBe(42);
    expect(map.ground).toHaveLength(68 * 42);
    expect(map.desks).toHaveLength(22);
    expect(map.zones).toHaveLength(15);
    const tile = (tx: number, ty: number) => map.ground[ty * map.cols + tx];
    expect(tile(56, 10)).toBe("wall");
    expect(tile(56, 17)).not.toBe("wall");
    expect(tile(56, 18)).not.toBe("wall");
    expect(tile(54, 10)).toBe("wall");
    expect(tile(60, 10)).toBe("floor_white");
    const eastDesks = map.desks.filter((desk) =>
      desk.id.startsWith("desk-east-"),
    );
    expect(eastDesks).toHaveLength(8);
    for (const desk of eastDesks) {
      expect(desk.deskTx).toBeGreaterThanOrEqual(57);
      expect(reachableFromSpawn(desk.seatTx, desk.seatTy)).toBe(true);
    }
  });

  it("gives each department its own walled room with a door gap and a lead desk", () => {
    const tile = (tx: number, ty: number) => map.ground[ty * map.cols + tx];
    const rooms = [
      { id: "room-strategy", rect: [18, 10, 10, 9], lead: "desk-a1", door: [21, 19], walls: [[20, 19], [28, 15], [20, 9]], floor: "carpet_blue" },
      { id: "room-experience", rect: [29, 10, 10, 9], lead: "desk-b1", door: [34, 19], walls: [[33, 19], [39, 15], [35, 9]], floor: "carpet_purple" },
      { id: "room-agents", rect: [57, 2, 9, 9], lead: "desk-east-agents1", door: [56, 9], walls: [[60, 11], [66, 5]], floor: "floor_white" },
      { id: "coo-office", rect: [57, 12, 9, 19], lead: "desk-coo-lead", door: [56, 17], walls: [[60, 11], [60, 31]], floor: "floor_wood" },
      { id: "room-architecture", rect: [57, 32, 9, 8], lead: "desk-east-architecture1", door: [56, 36], walls: [[60, 31], [60, 40]], floor: "floor_white" },
      { id: "qa-lab", rect: [45, 25, 9, 15], lead: "desk-verification-lead", door: [44, 30], walls: [[44, 28], [50, 24]], floor: "server_floor" },
    ];
    for (const room of rooms) {
      const [tx, ty, tw, th] = room.rect;
      const zone = map.zones.find((candidate) => candidate.id === room.id);
      expect(zone, "room zone " + room.id).toMatchObject({ tx, ty, tw, th });
      const lead = map.desks.find((desk) => desk.id === room.lead);
      expect(lead, "lead desk " + room.lead).toBeDefined();
      if (!lead) continue;
      expect(lead.deskTx).toBeGreaterThanOrEqual(tx);
      expect(lead.deskTx).toBeLessThan(tx + tw);
      expect(lead.deskTy).toBeGreaterThanOrEqual(ty);
      expect(lead.deskTy).toBeLessThan(ty + th);
      expect(tile(lead.seatTx, lead.seatTy), room.id + " floor").toBe(room.floor);
      expect(reachableFromSpawn(lead.seatTx, lead.seatTy), room.id + " lead seat reachable").toBe(true);
      const [doorX, doorY] = room.door;
      expect(tile(doorX, doorY), room.id + " door gap").not.toBe("wall");
      expect(tile(doorX, doorY), room.id + " door gap").not.toBe("wall_window");
      for (const [wallX, wallY] of room.walls) {
        expect(["wall", "wall_window"]).toContain(tile(wallX, wallY));
      }
    }
    const insideRoom = (deskId: string, roomId: string): boolean => {
      const desk = map.desks.find((candidate) => candidate.id === deskId);
      const zone = map.zones.find((candidate) => candidate.id === roomId);
      if (!desk || !zone) return false;
      return desk.deskTx >= zone.tx && desk.deskTx < zone.tx + zone.tw && desk.deskTy >= zone.ty && desk.deskTy < zone.ty + zone.th;
    };
    for (const suffix of [1, 2, 3, 4]) {
      expect(insideRoom("desk-a" + suffix, "room-strategy")).toBe(true);
      expect(insideRoom("desk-b" + suffix, "room-experience")).toBe(true);
      expect(insideRoom("desk-east-agents" + suffix, "room-agents")).toBe(true);
      expect(insideRoom("desk-east-architecture" + suffix, "room-architecture")).toBe(true);
    }
    expect(map.objects.some((object) => object.kind === "desk_monitor" && object.tx === 60 && object.ty === 14), "coo lead desk object").toBe(true);
    expect(map.objects.some((object) => object.kind === "qa_terminal" && object.tx === 47 && object.ty === 31), "qa-lab lead desk object").toBe(true);
  });

  it("keeps every object footprint off wall tiles (new room partitions clear furniture)", () => {
    for (const object of map.objects) {
      const [fw, fh] = OBJECT_FOOTPRINT[object.kind];
      for (let dy = 0; dy < fh; dy += 1) {
        for (let dx = 0; dx < fw; dx += 1) {
          const tx = object.tx + dx;
          const ty = object.ty + dy;
          const tile = map.ground[ty * map.cols + tx];
          expect(tile, object.id + " footprint on wall").not.toBe("wall");
          expect(tile, object.id + " footprint on wall").not.toBe("wall_window");
        }
      }
    }
  });

  it("encloses each department room perimeter with exactly its intended door tiles (S6-12)", () => {
    const tile = (tx: number, ty: number) => map.ground[ty * map.cols + tx];
    const rooms: Array<{
      id: string;
      rect: [number, number, number, number];
      doors: string[];
    }> = [
      { id: "room-strategy", rect: [18, 10, 10, 9], doors: ["21,19"] },
      { id: "room-experience", rect: [29, 10, 10, 9], doors: ["34,19"] },
      { id: "room-agents", rect: [57, 2, 9, 9], doors: ["56,9"] },
      { id: "coo-office", rect: [57, 12, 9, 19], doors: ["56,17", "56,18"] },
      { id: "room-architecture", rect: [57, 32, 9, 8], doors: ["56,36", "56,37"] },
      { id: "qa-lab", rect: [45, 25, 9, 15], doors: ["44,30", "44,31"] },
    ];
    for (const room of rooms) {
      const [tx, ty, tw, th] = room.rect;
      const gaps: string[] = [];
      const check = (x: number, y: number) => {
        const kind = tile(x, y);
        if (kind !== "wall" && kind !== "wall_window") gaps.push(x + "," + y);
      };
      for (let x = tx; x < tx + tw; x += 1) {
        check(x, ty - 1);
        check(x, ty + th);
      }
      for (let y = ty; y < ty + th; y += 1) {
        check(tx - 1, y);
        check(tx + tw, y);
      }
      expect(gaps.sort(), room.id + " perimeter door tiles").toEqual(
        [...room.doors].sort(),
      );
    }
  });

  it("fills x56 east-wing door tiles with room floors and keeps kitchen circulation (S6-12/S6-13)", () => {
    const tile = (tx: number, ty: number) => map.ground[ty * map.cols + tx];
    // S6-13: x56 strip floors (agents/architecture white, COO wood).
    expect(tile(56, 9), "agents door tile").toBe("floor_white");
    expect(tile(56, 17), "COO door tile north").toBe("floor_wood");
    expect(tile(56, 18), "COO door tile south").toBe("floor_wood");
    expect(tile(56, 36), "architecture door tile north").toBe("floor_white");
    expect(tile(56, 37), "architecture door tile south").toBe("floor_white");
    expect(tile(56, 10), "x56 wall tile stays wall").toBe("wall");
    // S6-12: closed north/west/east openings are wall again.
    for (const [x, y] of [[22, 9], [23, 9], [33, 9], [34, 9], [17, 17], [17, 18], [54, 36], [54, 37]] as const) {
      expect(tile(x, y), "closed opening " + x + "," + y).toBe("wall");
    }
    // Kitchen circulation now runs via its east door into CX/reading.
    expect(tile(28, 4), "kitchen east door north").not.toBe("wall");
    expect(tile(28, 5), "kitchen east door south").not.toBe("wall");
    expect(reachableFromSpawn(23, 3), "kitchen coffee station reachable").toBe(true);
  });

  it("places spawn on a non-wall walkable tile", () => {
    expect(inBounds(map.spawn.tx, map.spawn.ty)).toBe(true);
    expect(map.ground[map.spawn.ty * map.cols + map.spawn.tx]).not.toBe("wall");
    expect(grid.cells[map.spawn.ty * grid.cols + map.spawn.tx]).toBe(0);
  });
});
