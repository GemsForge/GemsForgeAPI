import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import { parseHotspots, parseScene, scenePath, sceneRoutes } from "../features/gem-life/scene";
import {
  readFocus,
  readMoodlets,
  writeHud,
  type FocusWidget,
  type MoodletsWidget,
} from "../features/gem-life/hudSettings";
import { avatarManifestPath, parseAvatarManifest } from "../features/my-gem/avatarManifest";

// Gem Life Console contracts live in /schemas/gem-life at the repository root
// so the API, the Console and the Blender scripts share one copy.
const schemaRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../schemas/gem-life");
const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../public");
const blenderRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../Tools/blender");
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(schemaRoot, path), "utf8"));

const schemaFiles = [
  "common.schema.json",
  "profile/profile.schema.json",
  "hotspots.schema.json",
  "hud.schema.json",
  "scene.schema.json",
  "avatar.schema.json",
];

const ids = {
  avatar: "https://gemsforge.com/schemas/gem-life/avatar.schema.json",
  scene: "https://gemsforge.com/schemas/gem-life/scene.schema.json",
  hotspots: "https://gemsforge.com/schemas/gem-life/hotspots.schema.json",
  hud: "https://gemsforge.com/schemas/gem-life/hud.schema.json",
  profile: "https://gemsforge.com/schemas/gem-life/profile/profile.schema.json",
};

const createValidator = () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true, strictRequired: false });
  ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/);
  ajv.addFormat("date", /^\d{4}-\d{2}-\d{2}$/);
  // Each $id is the file's own path, so relative $refs such as
  // common.schema.json resolve the same way in any validator.
  for (const file of schemaFiles) ajv.addSchema(readJson(file) as object);
  return ajv;
};

const ajv = createValidator();
const isValid = (schemaId: string, data: unknown) => {
  const validate = ajv.getSchema(schemaId);
  if (!validate) throw new Error(`Schema ${schemaId} is not loaded.`);
  const ok = validate(data) as boolean;
  return { ok, errors: ajv.errorsText(validate.errors) };
};

const clone = <T>(value: T): T => structuredClone(value);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const avatar = readJson("examples/avatar.example.json") as Json;
const scenes = readdirSync(join(schemaRoot, "examples"))
  .filter((name) => name.startsWith("scene."))
  .map((name) => readJson(`examples/${name}`) as Json);
const hotspots = readJson("examples/hotspots.my-space.example.json") as Json;
const mySpace = scenes.find((scene) => scene.id === "my-space")!;
const health = scenes.find((scene) => scene.id === "health")!;

describe("Gem Life schemas", () => {
  it("compile in strict mode", () => {
    for (const id of Object.values(ids)) expect(ajv.getSchema(id)).toBeTypeOf("function");
  });

  it("accept every example", () => {
    expect(isValid(ids.avatar, avatar)).toEqual({ ok: true, errors: "No errors" });
    expect(isValid(ids.hotspots, hotspots)).toEqual({ ok: true, errors: "No errors" });
    for (const scene of scenes) expect(isValid(ids.scene, scene)).toEqual({ ok: true, errors: "No errors" });
  });

  it("require a still image for every 3D outfit", () => {
    const bad = clone(avatar);
    delete bad.outfits[0].still;
    expect(isValid(ids.avatar, bad).ok).toBe(false);
  });

  it("accept only GLB files as avatar models", () => {
    const bad = clone(avatar);
    bad.outfits[0].model = { relative_path: "gem-life/avatar/cardigan.fbx", mime_type: "model/gltf-binary" };
    expect(isValid(ids.avatar, bad).ok).toBe(false);
  });

  it("accept a transparent room picture for both layouts, and nothing less", () => {
    const pictures = avatar.outfits[0].room_pictures["my-space"];
    expect(Object.keys(pictures)).toEqual(["desktop", "phone"]);
    const noPhone = clone(avatar);
    delete noPhone.outfits[0].room_pictures["my-space"].phone;
    expect(isValid(ids.avatar, noPhone).ok).toBe(false);
    // A JPEG can't be transparent, so it would hide the room.
    const opaque = clone(avatar);
    opaque.outfits[0].room_pictures["my-space"].desktop.mime_type = "image/jpeg";
    expect(isValid(ids.avatar, opaque).ok).toBe(false);
  });

  it("reject absolute or parent paths for assets", () => {
    for (const path of ["/Users/someone/avatar.glb", "gem-life/../secret.glb", "https://example.com/a.glb"]) {
      const bad = clone(avatar);
      bad.outfits[0].model.relative_path = path;
      expect(isValid(ids.avatar, bad).ok).toBe(false);
    }
  });

  it("give every choice question options or a typed answer", () => {
    const { questions } = readJson("profile/questions.json") as Json;
    const unanswerable = questions
      .filter((item: Json) => ["single", "multi"].includes(item.type) && !item.options?.length && !item.other)
      .map((item: Json) => item.field);
    expect(unanswerable).toEqual([]);
  });

  it("accept a profile saved with supported survey versions", () => {
    const profile = (version: string) => ({
      schema_version: version,
      look: { hair_styles: ["locs", "Half-up, half-down"] },
    });
    expect(isValid(ids.profile, profile("1.0.0")).ok).toBe(true);
    expect(isValid(ids.profile, profile("1.1.0")).ok).toBe(true);
    expect(
      isValid(ids.profile, {
        ...profile("1.2.0"),
        preferences: { support: ["One suggestion"] },
        constraints: { time: ["After nine"] },
      }).ok,
    ).toBe(true);
    expect(isValid(ids.profile, { ...profile("1.2.0"), constraints: { time: ["x", "x"] } }).ok).toBe(false);
    expect(isValid(ids.profile, profile("2.0.0")).ok).toBe(false);
  });

  it("reject a look value the profile does not allow", () => {
    const bad = clone(avatar);
    bad.built_for_look.skin_depth = "grey";
    expect(isValid(ids.avatar, bad).ok).toBe(false);
  });

  it("reject a percentage that is not measured", () => {
    const bad = clone(health);
    bad.hud.panel[0] = { ...bad.hud.panel[0], unit: "%", source: "you-logged" };
    expect(isValid(ids.scene, bad).ok).toBe(false);
    const measured = clone(health);
    measured.hud.panel[0] = { ...measured.hud.panel[0], unit: "%", source: "measured" };
    expect(isValid(ids.scene, measured).ok).toBe(true);
  });

  it("reject a measure or moodlet without its source", () => {
    const measure = clone(health);
    delete measure.hud.panel[0].source;
    expect(isValid(ids.scene, measure).ok).toBe(false);
    const moodlet = clone(mySpace);
    delete moodlet.hud.panel[2].items[0].source;
    expect(isValid(ids.scene, moodlet).ok).toBe(false);
  });

  it("accept what the Focus and Moodlets blocks save, which reads back the same", () => {
    const binding = { table: "SampleTasks", view_id: "view-1" };
    const focus: FocusWidget = { type: "focus", id: "focus", title: "Focus", binding };
    const chip = { id: "chip-1", label: "Walk done", source: "you-logged", only_today: true, binding } as const;
    const moodlets: MoodletsWidget = { type: "moodlets", id: "moodlets", items: [chip] };
    const scene = clone(mySpace);
    scene.hud.panel = [focus, moodlets];
    expect(isValid(ids.scene, scene)).toEqual({ ok: true, errors: "No errors" });
    const kept = { avatar: "focus", grid: { width: 4 } };
    const saved = writeHud({ props: kept }, focus);
    expect(saved.props).toMatchObject(kept);
    expect(readFocus({ props: saved.props! })).toEqual(focus);
    expect(readMoodlets({ props: writeHud({ props: kept }, moodlets).props! })).toEqual(moodlets);
    expect(readMoodlets({ props: saved.props! })).toBeNull();
  });

  it("reject game HUD widgets such as currency or levels", () => {
    for (const type of ["currency", "level", "score"]) {
      const bad = clone(mySpace);
      bad.hud.panel.push({ type, id: type, label: "Not allowed" });
      expect(isValid(ids.scene, bad).ok).toBe(false);
    }
  });

  it("reject links that leave the app", () => {
    const bad = clone(mySpace);
    bad.objects[0].action = { kind: "route", to: "https://example.com" };
    expect(isValid(ids.scene, bad).ok).toBe(false);
  });

  it("require desktop and phone backgrounds", () => {
    const bad = clone(mySpace);
    delete bad.backgrounds.phone;
    expect(isValid(ids.scene, bad).ok).toBe(false);
  });
});

describe("Gem Life examples agree with each other", () => {
  const outfitIds = new Set(avatar.outfits.map((outfit: Json) => outfit.id));
  const sceneIds = new Set(scenes.map((scene) => scene.id));

  it("name an avatar default outfit that exists", () => {
    expect(outfitIds.has(avatar.default_outfit)).toBe(true);
  });

  it("dress each scene in an outfit that exists", () => {
    for (const scene of scenes) {
      if (scene.avatar?.outfit) expect(outfitIds.has(scene.avatar.outfit)).toBe(true);
    }
  });

  it("only move between scenes that exist", () => {
    for (const scene of scenes) {
      const actions = [
        ...scene.objects.map((object: Json) => object.action),
        ...[...scene.hud.top_bar, ...scene.hud.panel]
          .filter((w: Json) => w.type === "shortcut")
          .map((w: Json) => w.action),
      ];
      for (const action of actions) if (action.kind === "scene") expect(sceneIds.has(action.scene)).toBe(true);
    }
  });

  it("give every hotspot a scene object, so the List view covers the picture", () => {
    const objectIds = new Set(mySpace.objects.map((object: Json) => object.id));
    for (const camera of Object.values(hotspots.cameras) as Json[]) {
      for (const spot of camera.objects) expect(objectIds.has(spot.id)).toBe(true);
    }
  });
});

describe("Gem Life files shipped with the Console", () => {
  const shipped = JSON.parse(readFileSync(join(publicRoot, avatarManifestPath), "utf8")) as Json;

  it("ship an avatar manifest that follows the schema and that the Console can read", () => {
    expect(isValid(ids.avatar, shipped)).toEqual({ ok: true, errors: "No errors" });
    expect(parseAvatarManifest(shipped).default_outfit).toBe(shipped.default_outfit);
  });

  it("name only avatar files that exist, at their real size", () => {
    for (const outfit of shipped.outfits) {
      for (const file of [outfit.model, outfit.still]) {
        expect(statSync(join(publicRoot, file.relative_path)).size).toBe(file.byte_size);
      }
    }
  });

  const readPublic = (path: string) => JSON.parse(readFileSync(join(publicRoot, path), "utf8")) as Json;
  // Every folder with a scene.json is a room the Console can open, so a new room is checked without new tests.
  const rooms = readdirSync(join(publicRoot, "gem-life")).filter((name) =>
    existsSync(join(publicRoot, scenePath(name))),
  );

  it("ship My Space", () => expect(rooms).toContain("my-space"));

  /** Width and height of a PNG or a lossy WebP, read from its header. */
  const pictureSize = (bytes: Buffer) => {
    if (bytes.toString("latin1", 12, 16) === "VP8 ")
      return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    expect(bytes.toString("latin1", 12, 16)).toBe("IHDR");
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };

  describe.each(rooms)("%s", (room) => {
    const scene = readPublic(scenePath(room));
    const areas = readPublic(scene.hotspots.relative_path);
    const objectIds = scene.objects.map((object: Json) => object.id);

    it("follows the schemas and can be read by the Console", () => {
      expect(isValid(ids.scene, scene)).toEqual({ ok: true, errors: "No errors" });
      expect(isValid(ids.hotspots, areas)).toEqual({ ok: true, errors: "No errors" });
      expect(parseScene(scene).id).toBe(room);
      expect(parseHotspots(areas).scene).toBe(room);
    });

    it("places every object on the desktop picture and only known ones on the phone, at their real size", () => {
      for (const camera of ["desktop", "phone"] as const) {
        const picture = scene.backgrounds[camera];
        const bytes = readFileSync(join(publicRoot, picture.relative_path));
        expect(bytes.length).toBe(picture.byte_size);
        expect(pictureSize(bytes)).toEqual([areas.cameras[camera].width, areas.cameras[camera].height]);
        const placed = areas.cameras[camera].objects.map((area: Json) => area.id);
        expect(new Set(placed).size).toBe(placed.length);
        // The phone picture may leave an object out: its chip under the picture still opens it.
        if (camera === "desktop") expect([...placed].sort()).toEqual([...objectIds].sort());
        else expect(objectIds).toEqual(expect.arrayContaining(placed));
      }
    });

    it("wears an outfit from the avatar manifest and opens only rooms with a route", () => {
      expect(shipped.outfits.map((outfit: Json) => outfit.id)).toContain(scene.avatar.outfit);
      for (const { action } of scene.objects)
        if (action.kind === "scene") expect(sceneRoutes).toHaveProperty(action.scene);
    });
  });
});

describe("Gem Life Blender scripts", () => {
  // make_sample.py runs the real scripts in Blender and saves this file, so CI needs no Blender.
  const sample = JSON.parse(readFileSync(join(blenderRoot, "sample/hotspots.json"), "utf8")) as Json;

  it("write click areas that follow the schema and that the Console can read", () => {
    expect(isValid(ids.hotspots, sample)).toEqual({ ok: true, errors: "No errors" });
    expect(parseHotspots(sample).scene).toBe("sample-room");
    for (const camera of ["desktop", "phone"])
      expect(sample.cameras[camera].objects.map((area: Json) => area.id)).toEqual(["desk", "bookshelf"]);
    // Only the bookshelf has a place property (#709).
    expect(parseHotspots(sample).cameras.desktop?.objects.map((area) => area.place)).toEqual([
      undefined,
      "sample-bookshelf",
    ]);
  });

  it("include the exporter the avatar schema names", () => {
    const { exporter } = (readJson("avatar.schema.json") as Json).$defs.source.properties;
    expect(existsSync(join(blenderRoot, exporter.const))).toBe(true);
  });

  it("export one Blender GLB per outfit, named after the outfit id", () => {
    const shipped = JSON.parse(readFileSync(join(publicRoot, avatarManifestPath), "utf8")) as Json;
    for (const { id, model } of shipped.outfits) {
      expect(model.relative_path.split("/").at(-1)).toBe(`${id}.glb`);
      const glb = readFileSync(join(publicRoot, model.relative_path));
      expect(glb.toString("latin1", 0, 4)).toBe("glTF");
      const header = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))) as Json;
      expect(header.asset.generator).toContain("Blender");
    }
  });
});

describe("Gem Life schema README", () => {
  // Every field name in every schema, at any depth, so the README's Fields section can't go stale.
  const fieldNames = (node: unknown, found = new Set<string>()): Set<string> => {
    if (Array.isArray(node)) node.forEach((item) => fieldNames(item, found));
    else if (node && typeof node === "object") {
      const properties = (node as Json).properties;
      if (properties && typeof properties === "object") Object.keys(properties).forEach((name) => found.add(name));
      Object.values(node).forEach((value) => fieldNames(value, found));
    }
    return found;
  };

  it("names every schema field", () => {
    const readme = readFileSync(join(schemaRoot, "README.md"), "utf8");
    const names = new Set<string>();
    for (const file of schemaFiles) fieldNames(readJson(file), names);
    const missing = [...names].filter((name) => !readme.includes(`\`${name}\``)).sort();
    expect(missing).toEqual([]);
  });
});
