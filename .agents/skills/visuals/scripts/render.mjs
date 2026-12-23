#!/usr/bin/env node
// Render a Mermaid file to a GemsForge-styled PNG (and optionally SVG), then report what to check.
// Usage: node render.mjs <diagram.mmd> <out.png> [--svg] [--with-title] [--width 1200] [--scale 2]
//        node render.mjs --print-init      print the one-line %%{init}%% directive for GitHub and Notion
//
// The theme comes from ../theme/gemsforge-mermaid.json. A %%{init}%% line in the file is allowed
// (it carries the same theme into GitHub and Notion) and wins where it differs.
// `%% title:` and `%% caption:` comment lines are read for --with-title, which draws the title
// (Georgia bold) above and the caption (Comfortaa, grey) below for a standalone image. In a Google Doc
// the title and caption are Doc text around the image, so leave --with-title off there.
//
// Needs `mermaid` and `playwright` or `playwright-core` resolvable from the current folder
// (in a scratch folder: npm i mermaid playwright-core). Set CHROME_PATH to use an installed Chrome.
// Fonts: Comfortaa and Gelasio (Georgia's metric twin) load from Google Fonts when Georgia or
// Comfortaa aren't installed; if neither loads, the script says which fallback was used.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const themePath = join(here, "..", "theme", "gemsforge-mermaid.json");
const { $description, ...config } = JSON.parse(readFileSync(themePath, "utf8"));

export function initDirective() {
  return `%%{init: ${JSON.stringify(config)}}%%`;
}

const args = process.argv.slice(2);
if (args.includes("--print-init")) {
  console.log(initDirective());
  process.exit(0);
}
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i !== -1) args.splice(i, 1);
  return i !== -1;
};
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const wantSvg = flag("svg");
const withTitle = flag("with-title");
const width = Number(opt("width", "1200"));
const scale = Number(opt("scale", "2"));
const [input, output] = args;
if (!input || !output) {
  console.error("Usage: node render.mjs <diagram.mmd> <out.png> [--svg] [--with-title] [--width 1200] [--scale 2]");
  process.exit(2);
}

const source = readFileSync(resolve(input), "utf8");
const meta = (key) => (source.match(new RegExp(`^\\s*%%\\s*${key}:\\s*(.+)$`, "mi")) || [])[1]?.trim() || "";
const title = meta("title");
const caption = meta("caption");

const require = createRequire(join(process.cwd(), "noop.js"));
const load = (names) => {
  for (const n of names) {
    try {
      return require(n);
    } catch {}
  }
  return null;
};
const pw = load(["playwright", "playwright-core"]);
let mermaidJs;
try {
  mermaidJs = require.resolve("mermaid/dist/mermaid.min.js");
} catch {}
if (!pw || !mermaidJs) {
  console.error("Needs mermaid and playwright-core resolvable from this folder: run `npm i mermaid playwright-core` in a scratch folder and run from there.");
  process.exit(2);
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Comfortaa:wght@400;700&family=Gelasio:wght@400;700&display=block">
<style>
  body { margin: 0; background: #ffffff; }
  #frame { display: inline-block; padding: 24px 28px; background: #ffffff; max-width: ${width}px; }
  #title { font: 700 22px Georgia, Gelasio, serif; color: #1f2a22; margin: 0 0 4px; padding-bottom: 6px; border-bottom: 1px solid #365e3c; }
  #caption { font: 13px Comfortaa, Verdana, sans-serif; color: #5f6b66; margin: 12px 0 0; }
  #diagram svg { max-width: ${width - 56}px; height: auto; }
</style></head><body><div id="frame">
${withTitle && title ? `<p id="title">${escapeHtml(title)}</p>` : ""}
<div id="diagram"></div>
${withTitle && caption ? `<p id="caption">${escapeHtml(caption)}</p>` : ""}
</div></body></html>`;

const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  const page = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: width + 200, height: 800 } });
  await page.setContent(html, { waitUntil: "networkidle" }).catch(() => {});
  await page.addScriptTag({ path: mermaidJs });
  const fonts = await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load("15px Comfortaa"),
      document.fonts.load("bold 15px Gelasio"),
    ]).catch(() => {});
    await document.fonts.ready;
    return {
      comfortaa: document.fonts.check("15px Comfortaa"),
      georgia: document.fonts.check("15px Georgia") || document.fonts.check("15px Gelasio"),
    };
  });
  // Headings use Georgia, or Gelasio where Georgia isn't installed.
  const cfg = JSON.parse(JSON.stringify(config));
  cfg.themeCSS = cfg.themeCSS.replaceAll("Georgia,", "Georgia, Gelasio,");
  const result = await page.evaluate(
    async ({ src, cfg }) => {
      const m = window.mermaid;
      m.initialize({ startOnLoad: false, securityLevel: "strict", ...cfg });
      try {
        const { svg } = await m.render("gemsforge-diagram", src);
        document.getElementById("diagram").innerHTML = svg;
        return { svg };
      } catch (e) {
        return { error: String(e?.message || e) };
      }
    },
    { src: source, cfg },
  );
  if (result.error) {
    console.error(`Mermaid could not parse ${input}:\n${result.error}`);
    process.exit(1);
  }
  mkdirSync(dirname(resolve(output)), { recursive: true });
  const frame = await page.$("#frame");
  await frame.screenshot({ path: resolve(output), omitBackground: false });
  const box = await frame.boundingBox();
  if (wantSvg) writeFileSync(resolve(output).replace(/\.png$/i, "") + ".svg", result.svg);
  console.log(`Wrote ${output} (${Math.round(box.width * scale)}x${Math.round(box.height * scale)} px at ${scale}x)${wantSvg ? " and the SVG" : ""}.`);
  // A Google Doc image is 482 pt (643 CSS px) wide; text in a wider diagram shrinks with it.
  const docPx = 643;
  if (box.width > docPx) {
    const shown = Math.round((15 * docPx) / box.width);
    if (shown < 13) console.log(`Note: at 482 pt in a Google Doc this ${Math.round(box.width)} px wide diagram shows 15 px text at about ${shown} px (13 px minimum). For Docs, draw it top to bottom or split it.`);
  }
  if (!fonts.comfortaa) console.log("Warning: Comfortaa did not load; body text fell back to Verdana or sans-serif.");
  if (!fonts.georgia) console.log("Warning: Georgia/Gelasio did not load; headings fell back to serif.");
  console.log("Now open the PNG and check: every box readable, nothing cut off, colours only from the palette, one lead box.");
} finally {
  await browser.close();
}
