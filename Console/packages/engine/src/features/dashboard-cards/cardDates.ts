import { isDay } from "../../table-kit/calendarDays";

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (value: number) => String(value).padStart(2, "0");

export interface Moment {
  /** The day where the person is, `YYYY-MM-DD`. */
  day: string;
  /** Null for a day without a time. */
  time: Date | null;
}

/** Reads a stored date. A date without a time is that day here, not midnight UTC. Null when it isn't one. */
export function readMoment(raw: string | null | undefined): Moment | null {
  const text = raw?.trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isDay(text) ? { day: text, time: null } : null;
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) return null;
  return { day: `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`, time };
}

/** Day first, whatever the browser's language: `18 Dec 2026`. */
export function dayText(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${months[month - 1]} ${year}`;
}

/** `9:05 AM`, whatever the browser's language. */
export function timeText(time: Date): string {
  const hours = time.getHours();
  return `${hours % 12 || 12}:${pad(time.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

export const momentText = ({ day, time }: Moment) => (time ? `${dayText(day)}, ${timeText(time)}` : dayText(day));
