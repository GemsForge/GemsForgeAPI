import { useEffect, useState } from "react";

/** The value once it has stopped changing for `delay` milliseconds, so typing doesn't send a request per key. */
export function useDebouncedValue<Value>(value: Value, delay: number): Value {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [delay, value]);
  return settled;
}
