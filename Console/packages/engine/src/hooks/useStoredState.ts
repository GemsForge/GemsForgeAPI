import { useCallback, useState } from "react";

/**
 * State kept in this browser's local storage, for interface choices only (never records). `parse`
 * checks what was stored; blocked or broken storage falls back to `initial` and to memory.
 */
export function useStoredState<T>(key: string, initial: T, parse: (stored: unknown) => T | undefined) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? initial : (parse(JSON.parse(stored)) ?? initial);
    } catch {
      return initial;
    }
  });
  const update = useCallback(
    (next: (current: T) => T) =>
      setValue((current) => {
        const result = next(current);
        try {
          if (result !== current) window.localStorage.setItem(key, JSON.stringify(result));
        } catch {
          // Private browsing or blocked storage: keep the in-memory state only.
        }
        return result;
      }),
    [key],
  );
  return [value, update] as const;
}

export const parseStringList = (stored: unknown) =>
  Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : undefined;
export const parseBoolean = (stored: unknown) => (typeof stored === "boolean" ? stored : undefined);
