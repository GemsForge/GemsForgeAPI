#!/usr/bin/env node
// Screenshot pages at desktop and phone widths, in light and dark, and run axe.
// Usage: node capture.mjs <base-url> <out-dir> [path ...]
// Needs `playwright` and `axe-core` resolvable from the current project.
// Uses synthetic data only: stub the network in the project's own e2e setup when the API is unavailable.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const [base, out, ...paths] = process.argv.slice(2);
if (!base || !out) {
  console.error("Usage: node capture.mjs <base-url> <out-dir> [path ...]");
  process.exit(2);
}
const require = createRequire(join(process.cwd(), "noop.js"));
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const viewports = [["desktop", 1280, 800], ["phone", 390, 844]];
const schemes = ["light", "dark"];
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const report = [];
try {
  for (const path of paths.length ? paths : ["/"]) {
    for (const [name, width, height] of viewports) {
      for (const colorScheme of schemes) {
        const entry = { path, viewport: name, colorScheme, overflow: null, errors: [], violations: [] };
        report.push(entry);
        const page = await browser.newPage({ viewport: { width, height }, colorScheme });
        page.on("pageerror", (e) => entry.errors.push(e.message));
        try {
          await page.goto(new URL(path, base).href, { waitUntil: "networkidle" });
          const slug = `${path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"}-${name}-${colorScheme}`;
          await page.screenshot({ path: join(out, `${slug}.png`), fullPage: true });
          entry.overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          await page.addScriptTag({ content: axeSource });
          entry.violations = await page.evaluate(async () =>
            (await window.axe.run(document, { resultTypes: ["violations"] })).violations
              .filter((v) => ["serious", "critical"].includes(v.impact))
              .map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })));
        } catch (e) {
          // Record the failure and keep capturing the other pages.
          entry.errors.push(e.message);
        } finally {
          await page.close().catch(() => {});
        }
      }
    }
  }
} finally {
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
for (const r of report) {
  console.log(`${r.path} ${r.viewport} ${r.colorScheme}: overflow ${r.overflow ?? "?"}px, ` +
    `${r.violations.length} serious/critical axe rules, ${r.errors.length} page errors`);
}
process.exit(report.some((r) => r.violations.length || r.errors.length || r.overflow > 0) ? 1 : 0);
