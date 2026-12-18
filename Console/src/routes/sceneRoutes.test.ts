import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoutesFromElements, matchRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { actionPath, parseScene } from "../features/gem-life/scene";
import { AppRoutes } from "./AppRoutes";

// AppRoutes is a plain function of its <Routes> tree, so its routes can be read without rendering a screen.
const routes = createRoutesFromElements(AppRoutes().props.children);
const opens = (path: string) => matchRoutes(routes, path)?.at(-1)?.route.path;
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
