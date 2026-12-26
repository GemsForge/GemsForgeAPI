import { describe, expect, it } from "vitest";
import { opensAvatarApp } from "./avatarApp";

const page = "text/html,application/xhtml+xml";

describe("the avatar app's address in the dev server", () => {
  it("opens its page at any address under /avatar", () => {
    for (const url of ["/avatar", "/avatar/", "/avatar/my-space", "/avatar/my-gem?section=look", "/avatar?x=1"])
      expect(opensAvatarApp(url, page), url).toBe(true);
  });

  it("leaves its files and the Console's addresses alone", () => {
    expect(opensAvatarApp("/avatar/src/main.tsx", "*/*")).toBe(false);
    expect(opensAvatarApp("/avatars", page)).toBe(false);
    expect(opensAvatarApp("/p/avatar/", page)).toBe(false);
    expect(opensAvatarApp(undefined, page)).toBe(false);
  });
});
