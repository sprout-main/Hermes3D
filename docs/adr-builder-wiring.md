# ADR: Builder Desk Wiring (Sprint 3 Slice)

Status: Accepted — Sprint 3 consumer wiring LANDED. The pure mapping helper
(`src/lib/office/builderDeskMapping.ts` + `tests/unit/builderDeskMapping.test.ts`)
is consumed by `src/features/office/screens/OfficeScreen.tsx`: it fetches
`GET /api/office?workspaceId=default`, runs `extractPublishedDeskAssignments`
+ `resolveBuilderDeskAssignments`, merges builder-wins over settings into
`effectiveDeskAssignmentByDeskUid`, and passes that to `RetroOffice3D` as
`deskAssignmentByDeskUid`. The former disconnect tripwire
(`tests/unit/officeBuilderDisconnect.test.ts`) has been flipped to
consumption assertions. Full furniture/layout port remains deferred (see
Follow-ups).
Scope: architecture department. This amendment is docs-only; it does not
edit renderer, settings, or gateway code.

## Context

### Three layout stacks

1. **Builder map (authoring).** `src/lib/office/schema.ts` defines
   `OfficeMap`: a 1600x900-style pixel canvas (objects, zones, collisions,
   spawn points, lights) plus `deskAssignments: Record<agentId, { deskObjectId,
   seatAnchor, facingDegrees }>` (seed: `main -> desk_a`). It is authored and
   published by the office builder. `src/lib/office/store.ts` exports
   `getPublishedOfficeMap(workspaceId): OfficeMap | null`, which reads the
   server-side store, finds the published record for the workspace, and
   normalizes that version's `mapJson` against an empty-map fallback.
   `GET /api/office` (`src/app/api/office/route.ts`) returns it as the
   `publishedMap` JSON field.
2. **Live settings assignments.** Studio settings hold the live desk index in
   the inverted direction: `Record<deskUid, agentId>` per gateway. The live
   `/office` screen writes it back through settings
   (`onDeskAssignmentChange(deskUid, agentId | null)` in the 3D renderer),
   so settings state is the fallback/source that the builder-wins effective
   map (below) overlays to seat agents in the 3D renderer today.
3. **Renderer layouts (hardcoded).** The 3D renderer derives layout from the
   live places/desk config; the 2D renderer derives it from
   `buildHermesHqMap()` (fixed tile map in
   `src/features/pixel-office/map/hermesHqMap.ts`). Neither accepts an
   `OfficeMap`. No adapter exists from builder pixel coordinates to 3D world
   units or 2D tiles, and no `assetId -> renderer object` mapping exists.

The two desk representations also disagree on direction and key: builder is
`agentId -> deskObjectId` (geometry), live settings are `deskUid -> agentId`
(index). Builder `deskObjectId` values (`desk_a`, ...) are not known to
correspond to live `deskUid` values, and builder geometry
(`seatAnchor` / `facingDegrees`) has no live consumer today.

### Builder disconnected proof (historical; consumer wiring now landed)

- Before Sprint 3 consumer wiring, only the builder page consumed the
  published map server-side: `src/app/office/builder/page.tsx` runs
  `normalizeOfficeMap(getPublishedOfficeMap(WORKSPACE_ID), starterFallback)`
  and feeds `OfficeBuilderPanel initialMap`; no client code read the
  `publishedMap` API field, so publishing had no visible effect at `/office`.
- Landed now: `src/features/office/screens/OfficeScreen.tsx` consumes the
  map client-side — one-shot `fetchJson("/api/office?workspaceId=default",
  { cache: "no-store" })`, then `extractPublishedDeskAssignments(payload)`
  and `resolveBuilderDeskAssignments(...)` imported from
  `@/lib/office/builderDeskMapping` — still without importing the server
  office store or `getPublishedOfficeMap`. The tripwire test
  `tests/unit/officeBuilderDisconnect.test.ts` ("office builder wiring
  (published map consumed by /office)") has been flipped to assert exactly
  that consumption (fetch string, `publishedMap`, helper import/calls,
  `Object.keys(deskAssignmentByDeskUid)`, `effectiveDeskAssignmentByDeskUid`
  passed as `deskAssignmentByDeskUid={effectiveDeskAssignmentByDeskUid}`,
  builder-wins/fallback merge strings) while still asserting no
  `office/store` import in any form. See also
  `docs/office-builder-decision.md` (Recommendation: "B now, A as a staged
  Sprint-2 increment behind an ADR").
- Consequence of landing: publishing in the builder now affects 3D seating
  choice at `/office` (subject to the desk-universe and occupancy
  limitations below); it still does not affect the 2D renderer or any
  furniture/geometry.

## Decision

Sprint 3 slice (original slice: this ADR + helper + tests only; consumer
wiring in `OfficeScreen` landed subsequently — see Status):

- **`/office` will consume published desk assignments via the deterministic
  mapping helper** `resolveBuilderDeskAssignments` in
  `src/lib/office/builderDeskMapping.ts`, with
  `extractPublishedDeskAssignments` tolerantly parsing the published
  `OfficeMap`-like object (direct `deskAssignments`, the API
  `publishedMap` wrapper, or a store `mapJson` wrapper; `null` when
  absent/invalid). The helper is pure: no React, no IO.
- **Builder wins over settings for mapped agents.** When the published map
  yields assignments and the helper returns a mapping for an agent, that
  builder-derived seat takes precedence over the settings assignment for the
  same agent at consumption time. Landed in `OfficeScreen`: mapped agents'
  settings entries are dropped from the effective map and builder entries
  written over it; the settings state itself is never mutated.
- **Fallback to settings.** When there is no published map (extractor returns
  `null`), the published assignments are empty/invalid, or an agent is not
  in the helper result (including truncation, below), that agent keeps its
  existing settings assignment. The live office must never fall back to an
  empty layout because a builder map is missing or mismatched.
- **Full furniture/layout port deferred.** Objects, zones, collisions, spawn
  points, lights, and `seatAnchor`/`facingDegrees` geometry from the builder
  canvas are not ported in this slice. Renderer layouts stay as they are;
  only the choice of which live desk each mapped agent sits at is influenced.

The former tripwire test has been rewritten as planned: it now asserts
consumption (API fetch + helper import/calls + effective-map prop) instead
of disconnect, and still asserts `OfficeScreen` does not import the server
office store directly. It is a source-text assertion over `OfficeScreen.tsx`,
not a runtime fetch/render test.

## Mapping policy

`resolveBuilderDeskAssignments(assignments, availableDeskIds)` maps
`agentId -> availableDeskId` deterministically:

1. **Entries sorted** by `(deskObjectId stringified, fallback agentId, then
   agentId)`. A string-form assignment (`agentId: "desk_a"`) sorts by that
   string. A missing/empty/non-string-primitive `deskObjectId` falls back to
   the `agentId` as its sort key. Comparison is plain lexicographic
   (code-unit) ordering — no locale dependence — so the result does not depend
   on object insertion order, JSON producer order, or runtime locale.
2. **Available desks sorted as a copy.** `availableDeskIds` is copied, empty
   ids are dropped, the copy is sorted lexicographically, and duplicates are
   collapsed. The caller's array is never mutated.
3. **Sorted zip, capped.** Entries and available desks are zipped in order
   `1:1`, capped to the available length. Entries past the cap are
   unmapped (and therefore fall back to settings per the Decision). Surplus
   available desks are simply unused.
4. **Empty ids skipped.** Empty/whitespace `agentId` entries and empty
   available desk ids do not consume a zip slot.

Properties:

- **Collision-free by construction.** The zip assigns each available desk id
  at most once, regardless of duplicate `deskObjectId` values in the builder
  map (ties are broken by `agentId`, then zipped onto unique sorted desks).
  Two agents can never be mapped to the same desk by this helper. (This is a
  property of the zip over a unique available list; callers must supply the
  live desk ids.)
- **Count-mismatch truncation (documented).** If the builder map assigns more
  agents than there are live desks, the tail of the sorted entry list is
  truncated and those agents keep their settings assignment. If the builder
  map assigns fewer agents than desks, extra desks stay for settings-assigned
  agents. Truncation is silent by design in this slice: the helper is pure
  and returns only the mapping; surfacing a mismatch warning is a consumer
  concern (see Follow-ups).
- **Identity is a sort key, not a lookup, in this slice.** There is no
  `deskObjectId <-> deskUid` correspondence table yet, so a builder
  `deskObjectId` that matches nothing live still participates in ordering.
  The helper decides *relative order*, the consumer supplies the live desk
  set. A true id-correspondence mapping is deferred (see Follow-ups).

### Desk universe (CR3-05 evidence note)

As read for this amendment, `OfficeScreen` supplies no explicit live desk
list: the code states 3D desk uids are renderer-internal (in
`RetroOffice3D.tsx` assignments are indexed by renderer desk item `_uid`),
so the available universe passed to `resolveBuilderDeskAssignments` is
`Object.keys(deskAssignmentByDeskUid)` — the deskUids that already have a
settings assignment. Limitations of a settings-keys universe: (a) empty,
unassigned live desks are invisible, so a builder seat can never land on an
empty desk; (b) the zip is capped by the number of *occupied* desks, not
the true desk count — if settings assignments are empty, the builder
mapping is `{}` and the published map has no effect; (c) desks occupied by
agents absent from the builder map are included in the universe (see the
occupancy hazard under Consequences); (d) any stale settings key with no
renderer counterpart would enter the zip. If the experience occupancy fix
lands, re-read the universe argument in `OfficeScreen` and amend this
paragraph — it describes the code as read, not post-fix code.

## Consequences

- Seating is **reproducible** for the 3D renderer: the same published map +
  same desk universe yields the same mapping independent of input order
  (helper property). The original "same mapping on both renderers" claim
  does **not** hold yet — see the 2D parity bullet below.
- Builder publishing now matters for `/office` **3D** seating choice:
  `OfficeScreen` fetches the published map once on mount, resolves it, and
  merges builder-wins into `effectiveDeskAssignmentByDeskUid`, passed to
  `RetroOffice3D` as `deskAssignmentByDeskUid`. Settings state is never
  mutated by the merge, so user desk edits keep writing through the
  existing settings path. No furniture, coordinates, or assets are touched
  — the smallest slice closing the expectation gap without the silent
  layout regressions risked by full Option A
  (`docs/office-builder-decision.md`).
- **Occupancy hazard (fix in progress, experience dept):** as read for this
  amendment the zip is *not* occupancy-safe. The universe is every settings
  desk key, including desks occupied by agents absent from the builder map,
  and the merge then writes `next[deskUid] = agentId` for each builder
  entry unconditionally. A builder agent zipped onto an unmapped agent's
  desk therefore overwrites (evicts) that occupant in the effective map —
  the occupant keeps their settings assignment but loses their seat in
  `RetroOffice3D`. It is safe only when the target occupant is itself
  builder-mapped (its settings entry is dropped first). An
  occupancy-safe zip must exclude unmapped-occupied desks from the
  universe (or equivalently guard the merge); that fix was not present in
  the `OfficeScreen` merge code at read time.
- No refetch: the published map is fetched in a mount-only effect (empty
  dependency list). The existing focus/visibility handlers in
  `OfficeScreen` reload agents/settings only (`loadAgents`), so publishing
  a new builder map after mount is not picked up until remount/reload (the
  retry case). A failed first fetch is tolerated (settings assignments
  stand) but never retried.
- **2D parity gap:** the effective map is passed only to `RetroOffice3D`.
  The `PixelOffice2D` branch in `OfficeScreen` receives no
  `deskAssignmentByDeskUid` prop (`PixelOffice2DProps` has no such field),
  so 2D seating is unchanged by builder publishing.
- `seatAnchor` and `facingDegrees` are parsed tolerantly by the extractor
  but dropped by the resolver (no live consumer in either renderer).
  Authored geometry is preserved in the published map; it is not lost,
  just unused until the follow-up lands.
- Settings remain the fallback and the live index of record for unmapped
  agents: no builder mapping returns `deskAssignmentByDeskUid` unchanged,
  and a missing/invalid published map or failed fetch degrades to today's
  behavior instead of emptying the office.
- The former disconnect tripwire has been flipped to consumption
  assertions (`officeBuilderDisconnect.test.ts`; verified passing with
  `builderDeskMapping.test.ts`: 2 files, 23 tests, at amendment time). It
  pins source strings in `OfficeScreen.tsx` (fetch, helper calls,
  `Object.keys(deskAssignmentByDeskUid)`, effective-map prop, merge/fallback
  markers, no `office/store` import) — it does not execute the fetch, zip,
  or renderer.

## Rejected alternatives

- **Full layout port now (builder canvas -> both renderers).** Rejected for
  this slice, per `docs/office-builder-decision.md` Option A: it needs a new
  adapter per renderer (coordinate transforms builder px -> 3D world and
  builder px -> 2D tiles, `assetId` mapping, unpublished-map fallback to
  today's layouts, parity tests for both renderers). Cost and silent-layout-
  regression risk are disproportionate before the desk-assignment seam exists.
  Deferred, not abandoned — see Follow-ups.
- **Index-order zip without sorting.** Rejected: zipping raw
  `Object.entries`/`availableDeskIds` order makes seating depend on JSON
  insertion/authoring order and on each producer's iteration order. The same
  logical map could seat agents differently across loads or renderers, and
  failures would be irreproducible. Sorting both sides first is the minimum
  determinism requirement.
- **Direct `deskObjectId` lookup against live desks (builder-only seating).**
  Rejected for this slice: no `deskObjectId <-> deskUid` correspondence exists,
  so direct lookup would map nothing (or force builders to author live ids).
  The sorted zip works today over the settings-keys desk set `OfficeScreen`
  supplies (see Desk universe); a correspondence table can
  replace/augment it later without changing the fallback rule.

## Follow-ups (remaining)

Consumer wiring + tripwire flip have landed (see Status). Remaining before
full wiring (Options A/C completion), each to be covered by tests:

1. **Occupancy-safe zip — in progress (experience dept):** exclude desks
   occupied by agents absent from the builder map from the resolver
   universe (or guard the merge equivalently) so a builder assignment can
   never evict an unmapped settings occupant in the effective map (see
   Consequences). Decide surfacing for truncated/displaced agents (silent
   fallback vs. visible warning) at the same time. This fix was not present
   in the `OfficeScreen` merge code as read for this amendment.
2. **True desk universe:** an explicit live desk-id list / correspondence
   table — `deskObjectId <-> deskUid`, including policy for builder desks
   with no live counterpart and live desks with no builder counterpart.
   Today 3D desk uids are renderer-internal and `OfficeScreen`'s universe
   is the settings keys (see Desk universe).
3. **Refetch on focus/retry:** re-fetch `/api/office?workspaceId=default`
   on focus/visibility return and/or explicit retry (today: mount-only;
   the focus handlers reload agents/settings only), with the same
   tolerate-failure fallback to settings.
4. **PixelOffice2D seating parity:** pass the effective assignment (or the
   resolved mapping) to `PixelOffice2D`, seat 2D agents from the same
   builder-wins/settings-fallback rule, and pin 3D/2D agreement for the
   same published map + settings fixture.
5. **Geometry consumer:** `seatAnchor`/`facingDegrees` applied (or
   explicitly discarded) by both renderers, with tests. Today the extractor
   parses them and the resolver drops them.
6. **Full furniture/layout port:** coordinate transforms per renderer
   (builder px -> 3D world units and builder px -> 2D pixel tiles, with
   round-trip/parity tests), `assetId -> renderer object` mapping, and
   objects/zones/collisions/spawn points/lights — with unpublished-map
   fallback proof (today's hardcoded layouts and settings assignments in
   both renderers, never an empty office).


## Update 2026-12-12 (Sprint 3 CR3 closure — supersedes occupancy/refetch paragraphs above)

Landed after the paragraphs above were written: (1) Occupancy-safe merge in OfficeScreen — builder resolution universe excludes desks held in settings by agents not in the published builder mapping, so unmapped settings holders are never dropped/evicted; settings state is never mutated (consumption-time effective map only). (2) Desk universe = materializeDefaults('office') desk_cubicle uids (renderer fallback universe, read-only import) union settings-assigned keys; limitation remains that custom-layout desks with no settings holder are invisible to builder resolution and deleted default desks remain assignable but render nowhere — true live-layout desk list is still follow-up 2. (3) Published-map fetch refetches on window focus and retries after failure (fetchPublishedDeskAssignments + publishedDeskFetchFailed flag), mount+focus lifecycle with cleanup. Remaining follow-ups unchanged: PixelOffice2D seating parity, seatAnchor/facingDegrees geometry, full furniture/layout port.
