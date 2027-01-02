import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { avatarAppPlugin } from "./vite/avatarApp";
import { localAvatarPlugin } from "./vite/localAvatar";

const consoleDirectory = dirname(fileURLToPath(import.meta.url));
const apiPortFile = resolve(consoleDirectory, "../.build/gemlife-api-port");

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // 8181 is the development API. The everyday app's API, on production data, is on 8180.
  const configuredApiTarget = env.VITE_API_TARGET || "http://127.0.0.1:8181";
  const apiTargetForRequest = () => {
    try {
      const port = readFileSync(apiPortFile, "utf8").trim();
      if (/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535) {
        return `http://127.0.0.1:${port}`;
      }
    } catch {
      // Manual Console workflows can keep using VITE_API_TARGET or port 8181.
    }
    return configuredApiTarget;
  };

  return {
    base: mode === "production" ? "/app/" : "/",
    resolve: {
      // The shared engine is imported file by file, so each screen loads only what it uses (#780).
      alias: [{ find: /^@gemsforge\/engine\//, replacement: `${consoleDirectory}/packages/engine/src/` }],
    },
    build: {
      rollupOptions: {
        // Two apps, built together so they always share one version of the engine (#675).
        input: { index: `${consoleDirectory}/index.html`, avatar: `${consoleDirectory}/avatar/index.html` },
        output: {
          manualChunks: {
            "design-system": ["tamagui", "@tamagui/config/v5"],
            "data-cache": ["@tanstack/react-query"],
            routing: ["react-router-dom"],
          },
        },
      },
    },
    // The owner's own avatar stays in a local folder, outside Git and the build (#763).
    plugins: [react(), avatarAppPlugin(), localAvatarPlugin(env.GEM_LIFE_AVATAR_DIRECTORY)],
    define: {
      "process.env.NODE_ENV": JSON.stringify(mode),
      "process.env.TAMAGUI_TARGET": JSON.stringify("web"),
    },
    test: {
      environment: "jsdom",
      setupFiles: "./src/test/setup.ts",
      globals: true,
      maxWorkers: 2,
    },
    server: {
      // Use the same explicit loopback address as GemLifeHost. Resolving
      // "localhost" can select IPv6 while the native WebView tries IPv4.
      host: "127.0.0.1",
      port: 4173,
      // Create My Gem reads the survey's questions from the shared schemas, which sit beside the Console (#632).
      fs: { allow: [".", "../schemas/gem-life/profile"] },
      proxy: Object.fromEntries(
        [
          "/domains",
          "/education",
          "/employment",
          "/addresses",
          "/transactions",
          "/expense-categories",
          "/expense-subcategories",
          "/merchants",
          "/service-accounts",
          "/file-metadata",
          "/file-uploads",
          "/record-presentations",
          "/record-bodies",
          "/trash",
          "/tables",
          "/table-views",
          "/table-column-definitions",
          "/live-schema",
          "/table-import",
          "/notion-import",
          "/forgekeeper",
          "/gemhues",
          "/health",
          "/auth",
          "/local-databases",
          "/live-database",
          "/schema-builder",
          "/home-inventory",
          "/operator",
          "/gem-profile",
          "/gem-look",
          "/gem-companions",
          // Life areas and the table registry (#699).
          "/life-areas",
          // The Databases map (#673).
          "/schema-map",
          // Flexible relations and their links (#700).
          "/relations",
          // Places and what is in them (#709).
          "/places",
          // The monthly budget and its targets (#846).
          "/budget",
          // Accounts, balances and net worth (#859).
          "/financial-accounts",
          "/finances",
          // Importing a bank's file (#850).
          "/bank-imports",
          "/bank-links",
          // Chats with Claude (#862).
          "/chat",
          "/tables",
          // Spaces, pages, views and sidebar pins behind the compact shell (#668).
          "/spaces",
          "/sidebar-pins",
          "/pages",
          "/blocks",
          "/views",
          // Notebook blocks (#702).
          "/notebooks",
        ].map((path) => [
          path,
          {
            // GemLife writes the selected API port before starting Vite.
            // Resolve it into the proxy target at startup instead of relying
            // on http-proxy's router callback, which can retain the fallback
            // target for the lifetime of the dev server.
            target: apiTargetForRequest(),
            bypass: (req: import("node:http").IncomingMessage) =>
              req.method === "GET" && req.headers.accept?.includes("text/html") ? "/index.html" : undefined,
          },
        ]),
      ),
    },
  };
});
