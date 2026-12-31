import { vi } from "vitest";

/** How long a test waits for a screen that loads on first use. The first one in a file is slow on a busy machine. */
export const lazyScreen = { timeout: 5_000 };

// Vitest stops a whole test after 5 s, so without this a wait could never use its time, and a missing screen
// would fail as "timed out" instead of naming what wasn't found. Importing this file sets it for that test file.
vi.setConfig({ testTimeout: 15_000 });
