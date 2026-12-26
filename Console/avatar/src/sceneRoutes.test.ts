import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoutesFromElements, matchRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AppRoutes } from "../../src/routes/AppRoutes";
import { AvatarRoutes } from "./AvatarRoutes";
import { actionPath, parseScene } from "./features/gem-life/scene";

// Both are plain functions of their <Routes> tree, so the routes can be read without rendering a screen.
const avatarRoutes = createRoutesFromElements(AvatarRoutes().props.children);
const consoleRoutes = createRoutesFromElements(AppRoutes().props.children);
const routeIn = (routes: typeof avatarRoutes, path: string) => matchRoutes(routes, path)?.at(-1)?.route.path;
/** The avatar app hands every address it doesn't draw to the Console (#675). */
const opens = (path: string) => {
  const route = routeIn(avatarRoutes, path);
  return route === "*" ? routeIn(consoleRoutes, path) : route;
};
const folder = join(process.cwd(), "public/gem-life");
const scenes = readdirSync(folder, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith("scene.json"))
  .map((name) => parseScene(JSON.parse(readFileSync(join(folder, name), "utf8"))));

describe("scene links", () => {
  it("fall through to Not found for an unknown path, so the check below means something", () => {
    expect(opens("/no-such-page")).toBe("*");
  });

  it.each(scenes.flatMap((scene) => scene.objects.map((object) => [scene.id, object.id, actionPath(object.action)])))(
    "%s: %s opens %s, which exists",
    (_scene, _object, path) => {
      expect(opens(path)).toBeDefined();
      expect(opens(path)).not.toBe("*");
    },
  );
});
