// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localAvatarFile } from "./localAvatar";

let parent: string;
let folder: string;

beforeAll(() => {
  parent = realpathSync(mkdtempSync(join(tmpdir(), "local-avatar-")));
  folder = join(parent, "avatar");
  mkdirSync(join(folder, "nested.png"), { recursive: true });
  for (const name of ["avatar.json", "sample.glb", "notes.txt", ".hidden.json"]) {
    writeFileSync(join(folder, name), "sample");
  }
  writeFileSync(join(parent, "outside.json"), "outside");
  symlinkSync(join(parent, "outside.json"), join(folder, "escape.json"));
  symlinkSync(join(folder, ".hidden.json"), join(folder, "hidden-alias.json"));
  symlinkSync(join(folder, "notes.txt"), join(folder, "typed-alias.json"));
  symlinkSync(join(folder, "avatar.json"), join(folder, "typed-alias.txt"));
});

afterAll(() => rmSync(parent, { recursive: true, force: true }));

describe("localAvatarFile", () => {
  it("finds the manifest and models in the folder", () => {
    expect(localAvatarFile("avatar.json", folder)).toBe(join(folder, "avatar.json"));
    expect(localAvatarFile("sample.glb", folder)).toBe(join(folder, "sample.glb"));
  });

  it("falls back when no folder is set, or the folder or file is missing", () => {
    expect(localAvatarFile("avatar.json", undefined)).toBeUndefined();
    expect(localAvatarFile("avatar.json", " ")).toBeUndefined();
    expect(localAvatarFile("avatar.json", join(parent, "missing"))).toBeUndefined();
    expect(localAvatarFile("missing.glb", folder)).toBeUndefined();
  });

  it.each([
    "../outside.json",
    "escape.json",
    "notes.txt",
    ".hidden.json",
    "nested.png",
    "",
    "a\\b.json",
    "a\0.json",
    "hidden-alias.json",
    "typed-alias.json",
    "typed-alias.txt",
  ])("never serves %j", (name) => expect(localAvatarFile(name, folder)).toBeUndefined());
});
