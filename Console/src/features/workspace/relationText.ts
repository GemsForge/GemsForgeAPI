import { isPlacesTable, placesPath } from "@gemsforge/engine/features/workspace/workspaceTargets";
/** `1 link`, `3 links`. */
export function countOf(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A linked record's name, or its ID when it has no title. A place goes by its full path (#709). */
export function linkedRecordName(record: { recordID: string; title: string | null; path?: string | null }) {
  return record.path || record.title?.trim() || record.recordID;
}

/** The page a record opens on. A place has its own. */
export function recordPath(tableName: string, recordID: string) {
  return isPlacesTable(tableName)
    ? `${placesPath}/${encodeURIComponent(recordID)}`
    : `/schema/${encodeURIComponent(tableName)}/record/${encodeURIComponent(recordID)}`;
}

/** What went wrong, in the API's own words when it gave any. */
export function relationErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
