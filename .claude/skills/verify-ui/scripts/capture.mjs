#!/usr/bin/env node
// Screenshot pages at desktop and phone widths, in light and dark, and run axe.
// Usage: node capture.mjs <base-url> <out-dir> [path ...] [--steps steps.mjs] [--allow-network] [--allow-scroll] [--allow-plain-code]
// --steps: the same steps module as record.mjs; its setup(context) stubs the network with synthetic data
// (its default export is not run here). Data calls nothing stubs (fetch, XHR, EventSource, WebSocket) are
// blocked and listed, so real data can't reach a screenshot; --allow-network turns that off.
// A page on @gemsforge/tokens at its default size also fails when the page itself scrolls at the desktop size
// (platform #347). data-size="large" on <html> turns that off, and so does --allow-scroll for a long page.
// A page also fails when a code block (<pre><code>) is drawn in one color (platform #355). --allow-plain-code turns
// that off for blocks that are plain on purpose, such as sample output.
// Needs `playwright` (or `playwright-core`) and `axe-core` resolvable from the current project.
// Set CHROME_PATH to use an installed Chrome instead of Playwright's own browser.
// Uses synthetic data only: stub the network in the project's own e2e setup when the API is unavailable.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: node capture.mjs <base-url> <out-dir> [path ...] [--steps steps.mjs] [--allow-network] [--allow-scroll] [--allow-plain-code]";
const args = process.argv.slice(2);
const allowNetwork = args.includes("--allow-network");
if (allowNetwork) args.splice(args.indexOf("--allow-network"), 1);
const allowScroll = args.includes("--allow-scroll");
if (allowScroll) args.splice(args.indexOf("--allow-scroll"), 1);
const allowPlainCode = args.includes("--allow-plain-code");
if (allowPlainCode) args.splice(args.indexOf("--allow-plain-code"), 1);
let stepsPath;
const si = args.indexOf("--steps");
if (si !== -1) {
  stepsPath = args[si + 1];
  if (!stepsPath || stepsPath.startsWith("--")) {
    console.error(`--steps needs a value.\n${USAGE}`);
    process.exit(2);
  }
  args.splice(si, 2);
}
const [base, out, ...paths] = args;
if (!base || !out) {
  console.error(USAGE);
  process.exit(2);
}
const steps = stepsPath ? await import(pathToFileURL(resolve(stepsPath)).href) : {};
const blocked = new Set();
/** Blocks data calls that no stub handled. Registered before setup(), so the stubs run first. */
async function guard(context) {
  if (allowNetwork) return;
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
const require = createRequire(join(process.cwd(), "noop.js"));
const loadPlaywright = () => {
  for (const name of ["playwright", "playwright-core"]) {
    try { return require(name); } catch { /* try the next package */ }
  }
  console.error("Install playwright (or playwright-core) and axe-core in this project first.");
  process.exit(2);
};
const { chromium } = loadPlaywright();
// axe-core must resolve from the folder the script runs in; say what to install instead of a raw stack.
let axeSource;
try {
  axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
} catch {
  console.error("Install axe-core in this project (or the scratch folder you run from) first.");
  process.exit(2);
}
/** Runs in the page: how each visible code block that is drawn in one color starts. */
const plainCode = () => [...document.querySelectorAll("pre code")]
  .filter((block) => block.textContent.trim() && block.getClientRects().length)
  .filter((block) => {
    const colors = new Set();
    for (const element of [block, ...block.querySelectorAll("*")]) {
      // Only text counts: a wrapper's own color may never show.
      if ([...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) colors.add(getComputedStyle(element).color);
    }
    return colors.size < 2;
  })
  .map((block) => block.textContent.trim().split("\n")[0].slice(0, 60));
const viewports = [["desktop", 1280, 800], ["phone", 390, 844]];
const schemes = ["light", "dark"];
mkdirSync(out, { recursive: true });

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const report = [];
try {
  for (const path of paths.length ? paths : ["/"]) {
    for (const [name, width, height] of viewports) {
      for (const colorScheme of schemes) {
        const entry = { path, viewport: name, colorScheme, overflow: null, pageScroll: null, plainCode: [], errors: [], violations: null }; // null: axe did not run
        report.push(entry);
        const context = await browser.newContext({ viewport: { width, height }, colorScheme });
        await guard(context);
        if (steps.setup) await steps.setup(context);
        const page = await context.newPage();
        page.on("pageerror", (e) => entry.errors.push(e.message));
        try {
          await page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
          const slug = `${path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"}-${name}-${colorScheme}`;
          await page.screenshot({ path: join(out, `${slug}.png`), fullPage: true });
          entry.overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          // Only an app page on a desktop has to fit its window; null means the rule doesn't apply. --target-touch came
          // with the smaller default sizes, so an app on an earlier version isn't held to them.
          if (name === "desktop" && !allowScroll) {
            entry.pageScroll = await page.evaluate(() => document.documentElement.dataset.size !== "large" && getComputedStyle(document.documentElement).getPropertyValue("--target-touch")
              ? Math.max(0, document.documentElement.scrollHeight - window.innerHeight) : null);
          }
          if (!allowPlainCode) entry.plainCode = await page.evaluate(plainCode);
          // Not addScriptTag: a strict Content-Security-Policy refuses inline scripts, and it should stay on here.
          await page.evaluate(axeSource);
          entry.violations = await page.evaluate(async () =>
            (await window.axe.run(document, { resultTypes: ["violations"] })).violations
              .filter((v) => ["serious", "critical"].includes(v.impact))
              .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })));
        } catch (e) {
          // Record the failure and keep capturing the other pages.
          entry.errors.push(e.message);
        } finally {
          await context.close().catch(() => {});
        }
      }
    }
  }
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
if (blocked.size) {
  console.error(`Blocked ${blocked.size} data request(s) nothing stubbed (stub them in the steps file's setup(), or pass --allow-network only for a synthetic-data server):`);
  for (const r of blocked) console.error(`  ${r}`);
}
for (const r of report) {
  console.log(`${r.path} ${r.viewport} ${r.colorScheme}: overflow ${r.overflow ?? "?"}px, ` +
    (r.pageScroll === null ? "" : `page scrolls ${r.pageScroll}px, `) +
    `${r.violations ? `${r.violations.length} serious/critical axe rules` : "axe did not run"}, ${r.errors.length} page errors`);
  for (const start of r.plainCode) console.log(`  code block in one color: ${start}`);
}
process.exit(report.some((r) => !r.violations || r.violations.length || r.errors.length || r.overflow > 0 || r.pageScroll > 0 || r.plainCode.length) ? 1 : 0);
