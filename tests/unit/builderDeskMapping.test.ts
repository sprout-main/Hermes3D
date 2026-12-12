import { describe, expect, it } from "vitest";

import {
  extractPublishedDeskAssignments,
  resolveBuilderDeskAssignments,
} from "@/lib/office/builderDeskMapping";

describe("extractPublishedDeskAssignments", () => {
  it("extracts assignments from a direct OfficeMap-like object", () => {
    const published = {
      deskAssignments: {
        main: {
          deskObjectId: "desk_a",
          seatAnchor: { x: 260, y: 375 },
          facingDegrees: 180,
        },
      },
    };
    expect(extractPublishedDeskAssignments(published)).toEqual({
      main: {
        deskObjectId: "desk_a",
        seatAnchor: { x: 260, y: 375 },
        facingDegrees: 180,
      },
    });
  });

  it("extracts assignments from a nested publishedMap object (API shape)", () => {
    const published = {
      publishedMap: {
        deskAssignments: {
          main: { deskObjectId: "desk_a" },
          alice: { deskObjectId: "desk_b", facingDegrees: 90 },
        },
      },
    };
    expect(extractPublishedDeskAssignments(published)).toEqual({
      main: { deskObjectId: "desk_a" },
      alice: { deskObjectId: "desk_b", facingDegrees: 90 },
    });
  });

  it("extracts assignments from a nested mapJson object (store version shape)", () => {
    const published = {
      mapJson: {
        deskAssignments: {
          main: { deskObjectId: "desk_a" },
        },
      },
    };
    expect(extractPublishedDeskAssignments(published)).toEqual({
      main: { deskObjectId: "desk_a" },
    });
  });

  it("returns null for null, empty, and invalid published values", () => {
    expect(extractPublishedDeskAssignments(null)).toBeNull();
    expect(extractPublishedDeskAssignments(undefined)).toBeNull();
    expect(extractPublishedDeskAssignments({})).toBeNull();
    expect(extractPublishedDeskAssignments("nope")).toBeNull();
    expect(extractPublishedDeskAssignments(42)).toBeNull();
    expect(extractPublishedDeskAssignments([])).toBeNull();
    expect(extractPublishedDeskAssignments({ deskAssignments: "nope" })).toBeNull();
    expect(extractPublishedDeskAssignments({ deskAssignments: null })).toBeNull();
    expect(extractPublishedDeskAssignments({ publishedMap: null })).toBeNull();
  });

  it("returns an empty record for a present but empty deskAssignments record", () => {
    expect(extractPublishedDeskAssignments({ deskAssignments: {} })).toEqual({});
  });

  it("skips invalid entries and keeps valid fields tolerantly", () => {
    const published = {
      deskAssignments: {
        ok: { deskObjectId: "desk_a", facingDegrees: 90 },
        bad: 42,
        empty: {},
        str: "desk_b",
        badFacing: { deskObjectId: "desk_c", facingDegrees: "180" },
        anchored: { deskObjectId: "desk_d", seatAnchor: "anchor-1" },
      },
    };
    expect(extractPublishedDeskAssignments(published)).toEqual({
      ok: { deskObjectId: "desk_a", facingDegrees: 90 },
      empty: {},
      str: { deskObjectId: "desk_b" },
      badFacing: { deskObjectId: "desk_c" },
      anchored: { deskObjectId: "desk_d", seatAnchor: "anchor-1" },
    });
  });
});

describe("resolveBuilderDeskAssignments", () => {
  it("zips deterministically by deskObjectId then agentId against sorted available desks", () => {
    expect(
      resolveBuilderDeskAssignments(
        {
          bob: { deskObjectId: "desk_b" },
          alice: { deskObjectId: "desk_a" },
        },
        ["desk-2", "desk-1"],
      ),
    ).toEqual({ alice: "desk-1", bob: "desk-2" });
  });

  it("is independent of input order for both assignments and available desks", () => {
    const first = resolveBuilderDeskAssignments(
      {
        carol: { deskObjectId: "desk_c" },
        alice: { deskObjectId: "desk_a" },
        bob: { deskObjectId: "desk_b" },
      },
      ["desk-3", "desk-1", "desk-2"],
    );
    const second = resolveBuilderDeskAssignments(
      {
        alice: { deskObjectId: "desk_a" },
        bob: { deskObjectId: "desk_b" },
        carol: { deskObjectId: "desk_c" },
      },
      ["desk-2", "desk-3", "desk-1"],
    );
    expect(first).toEqual(second);
    expect(first).toEqual({
      alice: "desk-1",
      bob: "desk-2",
      carol: "desk-3",
    });
  });

  it("supports the string-form assignment", () => {
    expect(
      resolveBuilderDeskAssignments(
        { carol: "desk_c", alice: "desk_a" },
        ["y", "x"],
      ),
    ).toEqual({ alice: "x", carol: "y" });
  });

  it("falls back to agentId as the sort key when deskObjectId is missing", () => {
    expect(
      resolveBuilderDeskAssignments(
        { zoe: {}, amy: { deskObjectId: "desk_a" } },
        ["d2", "d1"],
      ),
    ).toEqual({ amy: "d1", zoe: "d2" });
    expect(
      resolveBuilderDeskAssignments({ bob: {}, alice: {} }, ["d2", "d1"]),
    ).toEqual({ alice: "d1", bob: "d2" });
  });

  it("caps the result to the available desk count (truncation)", () => {
    const result = resolveBuilderDeskAssignments(
      {
        carol: { deskObjectId: "desk_c" },
        alice: { deskObjectId: "desk_a" },
        bob: { deskObjectId: "desk_b" },
      },
      ["only"],
    );
    expect(result).toEqual({ alice: "only" });
    expect(Object.keys(result)).toHaveLength(1);
  });

  it("returns an empty record for empty, null, or undefined assignments", () => {
    expect(resolveBuilderDeskAssignments(null, ["desk-1"])).toEqual({});
    expect(resolveBuilderDeskAssignments(undefined, ["desk-1"])).toEqual({});
    expect(resolveBuilderDeskAssignments({}, ["desk-1"])).toEqual({});
    expect(
      resolveBuilderDeskAssignments({ alice: { deskObjectId: "desk_a" } }, []),
    ).toEqual({});
  });

  it("skips empty agentId and empty available desk ids without consuming a slot", () => {
    expect(
      resolveBuilderDeskAssignments(
        {
          "": { deskObjectId: "desk_a" },
          alice: { deskObjectId: "desk_b" },
        },
        ["", "desk-1"],
      ),
    ).toEqual({ alice: "desk-1" });
  });

  it("stays collision-free when deskObjectId values are duplicated", () => {
    const result = resolveBuilderDeskAssignments(
      {
        bob: { deskObjectId: "desk_a" },
        alice: { deskObjectId: "desk_a" },
        carol: { deskObjectId: "desk_a" },
      },
      ["d2", "d1", "d3"],
    );
    expect(result).toEqual({ alice: "d1", bob: "d2", carol: "d3" });
    expect(new Set(Object.values(result)).size).toBe(Object.keys(result).length);
  });

  it("collapses duplicate available desk ids so the zip stays collision-free", () => {
    expect(
      resolveBuilderDeskAssignments(
        {
          bob: { deskObjectId: "desk_b" },
          alice: { deskObjectId: "desk_a" },
        },
        ["d1", "d1", "d2"],
      ),
    ).toEqual({ alice: "d1", bob: "d2" });
  });

  it("does not mutate the available desk id list", () => {
    const available = ["desk-2", "desk-1"];
    resolveBuilderDeskAssignments({ alice: { deskObjectId: "desk_a" } }, available);
    expect(available).toEqual(["desk-2", "desk-1"]);
  });

  it("round-trips extractPublishedDeskAssignments into resolveBuilderDeskAssignments", () => {
    const published = {
      publishedMap: {
        deskAssignments: {
          bob: { deskObjectId: "desk_b" },
          alice: { deskObjectId: "desk_a" },
        },
      },
    };
    const extracted = extractPublishedDeskAssignments(published);
    expect(
      resolveBuilderDeskAssignments(extracted, ["desk-2", "desk-1"]),
    ).toEqual({ alice: "desk-1", bob: "desk-2" });
  });
});
