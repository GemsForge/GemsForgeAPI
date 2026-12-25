/** Day arithmetic on `YYYY-MM-DD` text, worked out in UTC so no time zone or clock change moves a day. */

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const read = (day: string) => new Date(`${day}T00:00:00Z`);
const write = (date: Date) => date.toISOString().slice(0, 10);

/** Whether the text is a real day; `2026-02-30` isn't one. */
export function isDay(value: string | null | undefined): value is string {
  if (!value || !dayPattern.test(value)) return false;
  const date = read(value);
  return !Number.isNaN(date.getTime()) && write(date) === value;
}

export function addDays(day: string, count: number): string {
  const date = read(day);
  date.setUTCDate(date.getUTCDate() + count);
  return write(date);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((read(to).getTime() - read(from).getTime()) / 86_400_000);
}

/** The Sunday on or before a day. */
export function startOfWeek(day: string): string {
  return addDays(day, -read(day).getUTCDay());
}

/** The first day of the month `count` months away. */
export function addMonths(day: string, count: number): string {
  const date = read(day);
  return write(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1)));
}

/** The whole weeks that cover a day's month, Sunday to Saturday. */
export function monthWeeks(day: string): string[] {
  const first = addMonths(day, 0);
  const start = startOfWeek(first);
  const end = addDays(startOfWeek(addDays(addMonths(day, 1), -1)), 6);
  return Array.from({ length: daysBetween(start, end) + 1 }, (_, index) => addDays(start, index));
}

/** Today where the person is. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function formatDay(day: string, options: Intl.DateTimeFormatOptions): string {
  return read(day).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
}
