import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarViewer } from "./AvatarViewer";
import type { AvatarManifest } from "./avatarManifest";

vi.mock("@google/model-viewer", () => ({}));

const outfit = (id: string, label: string) => ({
  id,
  label,
  model: { relative_path: `sample/${id}.glb` },
  still: { relative_path: `sample/${id}.png` },
});
const manifest = (overrides: Partial<AvatarManifest> = {}): AvatarManifest => ({
  schema_version: "1.0.0",
  alt_text: "Sample Gem",
  default_outfit: "cardigan",
  outfits: [outfit("cardigan", "Cardigan"), outfit("athletic", "Athletic")],
  viewer: { turntable: true, auto_rotate: true },
  ...overrides,
});

function mockWebGL(available: boolean) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() =>
    available ? ({} as RenderingContext) : null) as unknown as HTMLCanvasElement["getContext"]);
}

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduce }) as unknown as typeof window.matchMedia;
}

describe("AvatarViewer", () => {
  beforeEach(() => {
    mockWebGL(true);
    mockReducedMotion(false);
  });
  afterEach(() => vi.restoreAllMocks());

  it("loads the default outfit's model with its still as the poster", () => {
    render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    const model = screen.getByTestId("avatar-model");
    expect(model.getAttribute("src")).toBe("/sample/cardigan.glb");
    expect(model.getAttribute("poster")).toBe("/sample/cardigan.png");
    expect(model.getAttribute("alt")).toBe("Your Gem, wearing Cardigan");
    expect(screen.getByRole("status")).toHaveTextContent("Loading the 3D model");
  });

  it("opens on the manifest's default outfit, not the first one", () => {
    render(<AvatarViewer label="Your Gem" manifest={manifest({ default_outfit: "athletic" })} />);
    expect(screen.getByTestId("avatar-model").getAttribute("src")).toBe("/sample/athletic.glb");
  });

  it("frames the model the way the manifest says", () => {
    const viewer = { turntable: false, auto_rotate: false, camera_target_height_m: 1.1, camera_distance_m: 3 };
    render(<AvatarViewer label="Your Gem" manifest={manifest({ viewer })} />);
    const model = screen.getByTestId("avatar-model");
    expect(model.getAttribute("camera-orbit")).toBe("0deg 80deg 3m");
    expect(model.getAttribute("camera-target")).toBe("auto 1.1m auto");
    expect(model.hasAttribute("camera-controls")).toBe(false);
    expect(model.hasAttribute("auto-rotate")).toBe(false);
  });

  it("switches outfits and marks the chosen one as pressed", () => {
    render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    fireEvent.click(screen.getByRole("button", { name: "Athletic" }));
    expect(screen.getByTestId("avatar-model").getAttribute("src")).toBe("/sample/athletic.glb");
    expect(screen.getByRole("button", { name: "Athletic" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Cardigan" })).toHaveAttribute("aria-pressed", "false");
  });

  it("turns the avatar with the turn buttons", () => {
    render(<AvatarViewer label="Your Gem" manifest={manifest()} stepDegrees={30} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    expect(screen.getByTestId("avatar-model").getAttribute("camera-orbit")).toBe("60deg 80deg auto");
    fireEvent.click(screen.getByRole("button", { name: "Turn left" }));
    expect(screen.getByTestId("avatar-model").getAttribute("camera-orbit")).toBe("30deg 80deg auto");
  });

  it("spins on its own only when reduced motion is off", () => {
    const { unmount } = render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    expect(screen.getByTestId("avatar-model").hasAttribute("auto-rotate")).toBe(true);
    unmount();
    mockReducedMotion(true);
    render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    expect(screen.getByTestId("avatar-model").hasAttribute("auto-rotate")).toBe(false);
  });

  it("shows the still image when the model fails to load", () => {
    render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    act(() => {
      screen.getByTestId("avatar-model").dispatchEvent(new Event("error"));
    });
    expect(screen.getByRole("img", { name: "Your Gem, wearing Cardigan" })).toHaveAttribute(
      "src",
      "/sample/cardigan.png",
    );
    expect(screen.getByRole("status")).toHaveTextContent("couldn't load");
    expect(screen.getByRole("button", { name: "Turn left" })).toBeDisabled();
  });

  it("shows the still image when WebGL is not available", () => {
    mockWebGL(false);
    render(<AvatarViewer label="Your Gem" manifest={manifest()} />);
    expect(screen.queryByTestId("avatar-model")).toBeNull();
    expect(screen.getByRole("img", { name: "Your Gem, wearing Cardigan" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("isn't available");
  });
});
