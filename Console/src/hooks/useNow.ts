import { useEffect, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";

/** The current time, refreshed at the start of each minute, so "today" also moves on at midnight. */
export function useNow(): Dayjs {
  const [now, setNow] = useState(() => dayjs());
  useEffect(() => {
    const timer = setTimeout(() => setNow(dayjs()), 60_000 - (Date.now() % 60_000));
    return () => clearTimeout(timer);
  }, [now]);
  return now;
}
