import { describe, expect, it } from "vitest";
import { CANVAS_W } from "@/features/retro-office/core/constants";
import { normalizeOfficeLayoutSnapshot } from "@/lib/office/layoutSnapshot";

const baseSnapshot = {
  gatewayUrl: "ws://localhost:18789",
  timestamp: "2026-12-12T00:00:00.000Z",
  height: 720,
  furniture: [],
};

describe("normalizeOfficeLayoutSnapshot width fallback", () => {
  it("defaults to CANVAS_W when width is missing", () => {
    const snapshot = normalizeOfficeLayoutSnapshot({ ...baseSnapshot });
    expect(snapshot?.width).toBe(CANVAS_W);
  });

  it("defaults to CANVAS_W when width is invalid", () => {
    const snapshot = normalizeOfficeLayoutSnapshot({ ...baseSnapshot, width: 0 });
    expect(snapshot?.width).toBe(CANVAS_W);
  });

  it("preserves an explicit width", () => {
    const snapshot = normalizeOfficeLayoutSnapshot({ ...baseSnapshot, width: 2400 });
    expect(snapshot?.width).toBe(2400);
  });
});
