import { createReadStream, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import type { Plugin } from "vite";

/** File types an avatar folder may serve. Keep in step with `localAvatarFile` in GemLifeAssetRoutes.swift. */
const contentTypes: Record<string, string> = {
  ".json": "application/json; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

/**
 * Finds an avatar file (`avatar.json`, a GLB or a still) directly inside the owner's local folder (#763).
 * Returns undefined for anything else, so the caller falls back to the bundled placeholder.
 */
export function localAvatarFile(name: string, directory: string | undefined): string | undefined {
  if (!directory?.trim()) return undefined;
  if (!name || name.startsWith(".") || /[/\\\0]/.test(name) || !(extname(name).toLowerCase() in contentTypes)) {
    return undefined;
  }
  try {
    const root = realpathSync(directory.trim().replace(/^~(?=\/|$)/, homedir()));
    const file = realpathSync(join(root, name));
    // A visible alias must not expose a hidden file or a different file type.
    return dirname(file) === root &&
      !basename(file).startsWith(".") &&
      extname(file).toLowerCase() === extname(name).toLowerCase() &&
      statSync(file).isFile()
      ? file
      : undefined;
  } catch {
    return undefined;
  }
}

/** Serves the local avatar folder over `gem-life/avatar/` in the dev server, as the API does for the packaged app. */
export function localAvatarPlugin(directory: string | undefined): Plugin {
  return {
    name: "gem-life-local-avatar",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/gem-life/avatar", (request, response, next) => {
        let name: string;
        try {
          name = decodeURIComponent((request.url ?? "").split("?")[0].slice(1));
        } catch {
          return next();
        }
        const file = localAvatarFile(name, directory);
        if (!file || (request.method !== "GET" && request.method !== "HEAD")) return next();
        response.setHeader("Content-Type", contentTypes[extname(name).toLowerCase()]);
        response.setHeader("Cache-Control", "no-cache");
        if (request.method === "HEAD") return response.end();
        createReadStream(file)
          .on("error", (error) => response.destroy(error))
          .pipe(response);
      });
    },
  };
}
