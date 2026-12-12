type PublishedDeskAssignment = {
  deskObjectId?: string;
  seatAnchor?: unknown;
  facingDegrees?: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

const stringifyDeskObjectId = (value: unknown): string => {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    const text = String(value).trim();
    return text;
  }
  return "";
};

const findDeskAssignmentsRecord = (
  published: unknown,
): Record<string, unknown> | null => {
  if (!isRecord(published)) {
    return null;
  }
  const publishedMap = published.publishedMap;
  const holders: unknown[] = [
    published,
    publishedMap,
    published.mapJson,
    published.map,
    isRecord(publishedMap) ? publishedMap.mapJson : undefined,
  ];
  for (const holder of holders) {
    if (isRecord(holder) && isRecord(holder.deskAssignments)) {
      return holder.deskAssignments;
    }
  }
  return null;
};

export const extractPublishedDeskAssignments = (
  published: unknown,
): Record<string, PublishedDeskAssignment> | null => {
  const rawAssignments = findDeskAssignmentsRecord(published);
  if (!rawAssignments) {
    return null;
  }
  const assignments: Record<string, PublishedDeskAssignment> = {};
  for (const [agentId, raw] of Object.entries(rawAssignments)) {
    if (!agentId.trim()) {
      continue;
    }
    if (typeof raw === "string") {
      const deskObjectId = raw.trim();
      if (deskObjectId) {
        assignments[agentId] = { deskObjectId };
      }
      continue;
    }
    if (!isRecord(raw)) {
      continue;
    }
    const assignment: PublishedDeskAssignment = {};
    const deskObjectId = stringifyDeskObjectId(raw.deskObjectId);
    if (deskObjectId) {
      assignment.deskObjectId = deskObjectId;
    }
    if ("seatAnchor" in raw && raw.seatAnchor !== undefined) {
      assignment.seatAnchor = raw.seatAnchor;
    }
    if (typeof raw.facingDegrees === "number" && Number.isFinite(raw.facingDegrees)) {
      assignment.facingDegrees = raw.facingDegrees;
    }
    assignments[agentId] = assignment;
  }
  return assignments;
};

const assignmentSortKey = (agentId: string, value: unknown): string => {
  if (typeof value === "string") {
    return value.trim() ? value.trim() : agentId;
  }
  if (isRecord(value)) {
    const deskObjectId = stringifyDeskObjectId(value.deskObjectId);
    return deskObjectId ? deskObjectId : agentId;
  }
  return agentId;
};

export const resolveBuilderDeskAssignments = (
  assignments: Record<string, { deskObjectId?: string } | string> | null | undefined,
  availableDeskIds: string[],
): Record<string, string> => {
  if (!isRecord(assignments)) {
    return {};
  }
  const available = [
    ...new Set(
      (Array.isArray(availableDeskIds) ? availableDeskIds : [])
        .filter((deskId) => typeof deskId === "string" && deskId.trim() !== "")
        .sort(),
    ),
  ];
  const entries = Object.entries(assignments)
    .filter(([agentId]) => agentId.trim() !== "")
    .map(([agentId, value]) => ({
      agentId,
      sortKey: assignmentSortKey(agentId, value),
    }))
    .sort((left, right) => {
      if (left.sortKey < right.sortKey) return -1;
      if (left.sortKey > right.sortKey) return 1;
      if (left.agentId < right.agentId) return -1;
      if (left.agentId > right.agentId) return 1;
      return 0;
    });
  const result: Record<string, string> = {};
  const count = Math.min(entries.length, available.length);
  for (let index = 0; index < count; index += 1) {
    const entry = entries[index];
    const deskId = available[index];
    if (entry && deskId) {
      result[entry.agentId] = deskId;
    }
  }
  return result;
};
