/** `1 link`, `3 links`. */
export function countOf(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** A linked record's name, or its ID when it has no title. */
export function linkedRecordName(record: { recordID: string; title: string | null }) {
  return record.title?.trim() || record.recordID;
}

/** What went wrong, in the API's own words when it gave any. */
export function relationErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
