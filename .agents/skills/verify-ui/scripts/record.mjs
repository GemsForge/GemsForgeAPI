#!/usr/bin/env node
// Record a short demo video of a UI change for the owner to watch before anything merges.
// Usage: node record.mjs <url> <out.mp4> [--steps steps.mjs] [--crop <css selector>]
//          [--viewport 1280x800] [--scheme light|dark] [--max 45] [--allow-network] [--frames]
//
// The steps module (optional) drives the change on screen. It may export:
//   setup(context)   before the page opens: stub the network with synthetic data (context.route)
//   default(page)    after the page loads: click, type, press keys and wait so the change is visible
// Data calls (fetch, XHR, EventSource, WebSocket) that setup() doesn't stub are blocked and listed,
// so real data can't reach the video. --allow-network turns that off; use it only when the app's
// own server serves synthetic data.
// --crop measures the element once, after load, and trims the frames before that; keep it in view.
// Needs `playwright` or `playwright-core` resolvable from the current project, and ffmpeg on PATH.
// If Playwright's own video recorder is unavailable (its ffmpeg download can be blocked by a proxy),
// the script falls back to screenshots every 200 ms stitched by the system ffmpeg (--frames forces this).
// Set CHROME_PATH to use an installed Chrome instead of Playwright's own browser.
// Synthetic data only: never record real accounts, secrets, account IDs or personal data.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: node record.mjs <url> <out.mp4> [--steps steps.mjs] [--crop selector] [--viewport WxH] [--scheme light|dark] [--max 45] [--allow-network] [--frames]";
const usage = (why) => {
  if (why) console.error(why);
  console.error(USAGE);
  process.exit(2);
};
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i !== -1) args.splice(i, 1);
  return i !== -1;
};
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) usage(`--${name} needs a value.`);
  args.splice(i, 2);
  return value;
};
const allowNetwork = flag("allow-network");
const forceFrames = flag("frames");
const stepsPath = opt("steps");
const crop = opt("crop");
const viewport = opt("viewport", "1280x800");
const [vw, vh] = (/^\d+x\d+$/.test(viewport) ? viewport : usage("--viewport must look like 1280x800.")).split("x").map(Number);
const colorScheme = opt("scheme", "light");
const maxSeconds = Number(opt("max", "45"));
const [url, out] = args;
if (!url || !out || !vw || !vh || !(maxSeconds > 0)) usage();

const require = createRequire(join(process.cwd(), "noop.js"));
const loadPlaywright = () => {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next package */ }
  }
  console.error("Install playwright (or playwright-core) in this project first.");
  process.exit(2);
};
const { chromium } = loadPlaywright();
const steps = stepsPath ? await import(pathToFileURL(resolve(stepsPath)).href) : {};

mkdirSync(dirname(resolve(out)), { recursive: true });
const videoDir = mkdtempSync(join(tmpdir(), "demo-video-"));
const blocked = new Set();
let box = null;
let trimStart = 0;
let seconds = 0;
let input; // ffmpeg input arguments
try {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    const contextOptions = { viewport: { width: vw, height: vh }, colorScheme, reducedMotion: "no-preference" };
    let context;
    let frames = false; // true: no Playwright video, take screenshots instead
    try {
      if (forceFrames) throw new Error("--frames given");
      context = await browser.newContext({ ...contextOptions, recordVideo: { dir: videoDir, size: { width: vw, height: vh } } });
      await (await context.newPage()).close(); // fails here when Playwright's ffmpeg is missing
    } catch (e) {
      if (context) await context.close().catch(() => {});
      console.error(`Playwright video unavailable (${e.message.split("\n")[0]}); recording screenshots every 200 ms instead.`);
      context = await browser.newContext(contextOptions);
      frames = true;
    }
    if (!allowNetwork) {
      // Registered first, so it runs last: only requests the steps file didn't handle reach it.
      await context.route("**/*", (route) => {
        const request = route.request();
        if (["fetch", "xhr", "eventsource", "websocket"].includes(request.resourceType())) {
          blocked.add(`${request.method()} ${request.url()}`);
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      if (context.routeWebSocket) {
        await context.routeWebSocket(/.*/, (ws) => {
          blocked.add(`WS ${ws.url()}`);
          ws.close();
        });
      }
    }
    if (steps.setup) await steps.setup(context);
    const started = Date.now();
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    if (crop) {
      const el = page.locator(crop).first();
      await el.scrollIntoViewIfNeeded();
      box = await el.boundingBox();
      if (!box) throw new Error(`--crop ${crop}: element not visible`);
      trimStart = (Date.now() - started) / 1000; // drop the frames from before the scroll
    }
    let shooting = false;
    let shots = 0;
    const shooter = frames && (async () => {
      shooting = true;
      while (shooting) {
        const next = Date.now() + 200;
        await page.screenshot({ path: join(videoDir, `f${String(shots++).padStart(5, "0")}.png`) });
        await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
      }
    })();
    const shootStart = Date.now();
    try {
      await page.waitForTimeout(800); // let the first frame settle so the video opens on the real screen
      if (steps.default) await steps.default(page);
      await page.waitForTimeout(800);
    } finally {
      shooting = false;
      if (shooter) await shooter;
    }
    if (frames) {
      seconds = (Date.now() - shootStart) / 1000;
      // Frame rate from the real capture pace, so the video plays at real speed.
      input = ["-framerate", (shots / seconds).toFixed(3), "-i", join(videoDir, "f%05d.png")];
      trimStart = 0;
    } else {
      seconds = (Date.now() - started) / 1000 - trimStart;
      input = ["-i", await page.video().path()];
    }
    await context.close(); // finishes writing the video file
  } finally {
    await browser.close();
  }

  const even = (n) => Math.max(2, Math.floor(n / 2) * 2); // H.264 needs even dimensions
  const filters = [];
  if (box) {
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    filters.push(`crop=${even(Math.min(box.width, vw - x))}:${even(Math.min(box.height, vh - y))}:${x}:${y}`);
  }
  filters.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  try {
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...input, "-ss", trimStart.toFixed(2), "-t", String(maxSeconds),
      "-vf", filters.join(","), "-r", "24", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", resolve(out)],
      { stdio: "inherit" });
  } catch {
    if (box || input[0] !== "-i") {
      // An uncropped recording could show parts of the screen the crop was meant to leave out.
      console.error("ffmpeg failed or is missing, and this recording needs it; no video was saved. Install ffmpeg and run again.");
    } else {
      const fallback = resolve(out).replace(/\.mp4$/i, "") + ".webm";
      renameSync(input[1], fallback);
      console.error(`ffmpeg failed or is missing; kept the raw WebM at ${fallback}.`);
    }
    process.exitCode = 1;
  }
} finally {
  rmSync(videoDir, { recursive: true, force: true });
}

if (blocked.size) {
  console.error(`Blocked ${blocked.size} data request(s) the steps file didn't stub (stub them in setup(), or pass --allow-network only for a synthetic-data server):`);
  for (const r of blocked) console.error(`  ${r}`);
}
if (process.exitCode) process.exit(process.exitCode);
console.log(`Saved ${out} (${Math.min(seconds, maxSeconds).toFixed(1)} s${box ? `, cropped to ${crop}` : ""})`);
if (seconds > maxSeconds) console.error(`Recording ran ${seconds.toFixed(1)} s; the MP4 stops at ${maxSeconds} s. Shorten the steps.`);
if (seconds < 10) console.error(`Recording is only ${seconds.toFixed(1)} s; add pauses so the change is easy to follow.`);
