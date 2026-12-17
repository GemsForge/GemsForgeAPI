import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AvatarViewer } from "./AvatarViewer";

vi.mock("@google/model-viewer", () => ({}));

const outfits = [
  { id: "cardigan", label: "Cardigan" },
  { id: "athletic", label: "Athletic" },
];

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

  it("loads the first outfit's model with its still as the poster", () => {
    render(<AvatarViewer label="Your Gem" outfits={outfits} baseUrl="/a/" />);
    const model = screen.getByTestId("avatar-model");
    expect(model.getAttribute("src")).toBe("/a/cardigan.glb");
    expect(model.getAttribute("poster")).toBe("/a/cardigan.png");
    expect(model.getAttribute("alt")).toBe("Your Gem, wearing Cardigan");
    expect(screen.getByRole("status")).toHaveTextContent("Loading the 3D model");
  });

  it("switches outfits and marks the chosen one as pressed", () => {
    render(<AvatarViewer label="Your Gem" outfits={outfits} baseUrl="/a/" />);
    fireEvent.click(screen.getByRole("button", { name: "Athletic" }));
    expect(screen.getByTestId("avatar-model").getAttribute("src")).toBe("/a/athletic.glb");
    expect(screen.getByRole("button", { name: "Athletic" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Cardigan" })).toHaveAttribute("aria-pressed", "false");
  });

  it("turns the avatar with the turn buttons", () => {
    render(<AvatarViewer label="Your Gem" outfits={outfits} baseUrl="/a/" stepDegrees={30} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn right" }));
    expect(screen.getByTestId("avatar-model").getAttribute("camera-orbit")).toBe("60deg 80deg auto");
    fireEvent.click(screen.getByRole("button", { name: "Turn left" }));
    expect(screen.getByTestId("avatar-model").getAttribute("camera-orbit")).toBe("30deg 80deg auto");
  });

  it("spins on its own only when reduced motion is off", () => {
    const { unmount } = render(<AvatarViewer label="Your Gem" outfits={outfits} />);
    expect(screen.getByTestId("avatar-model").hasAttribute("auto-rotate")).toBe(true);
    unmount();
    mockReducedMotion(true);
    render(<AvatarViewer label="Your Gem" outfits={outfits} />);
    expect(screen.getByTestId("avatar-model").hasAttribute("auto-rotate")).toBe(false);
  });

  it("shows the still image when the model fails to load", () => {
    render(<AvatarViewer label="Your Gem" outfits={outfits} baseUrl="/a/" />);
    act(() => {
      screen.getByTestId("avatar-model").dispatchEvent(new Event("error"));
    });
    expect(screen.getByRole("img", { name: "Your Gem, wearing Cardigan" })).toHaveAttribute("src", "/a/cardigan.png");
    expect(screen.getByRole("status")).toHaveTextContent("couldn't load");
    expect(screen.getByRole("button", { name: "Turn left" })).toBeDisabled();
  });

  it("shows the still image when WebGL is not available", () => {
    mockWebGL(false);
    render(<AvatarViewer label="Your Gem" outfits={outfits} baseUrl="/a/" />);
    expect(screen.queryByTestId("avatar-model")).toBeNull();
    expect(screen.getByRole("img", { name: "Your Gem, wearing Cardigan" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("isn't available");
  });
});
