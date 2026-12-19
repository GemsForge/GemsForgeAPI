import { render, screen } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { describe, expect, it } from "vitest";
import { GemButton } from "./GemButton";
import { tamaguiConfig } from "../../design-system";

describe("GemButton", () => {
  it("renders an accessible action button", () => {
    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <GemButton>Save record</GemButton>
      </TamaguiProvider>,
    );

    expect(screen.getByRole("button", { name: "Save record" })).toBeInTheDocument();
  });

  it.each(["secondary", "wireframe"] as const)("outlines %s buttons with the theme control border", (tone) => {
    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="knowledge">
        <GemButton tone={tone}>Edit list</GemButton>
      </TamaguiProvider>,
    );

    const button = screen.getByRole("button", { name: "Edit list" });
    const borderRules = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && button.matches(rule.selectorText))
      .map((rule) => rule.style.borderTopColor || rule.style.borderColor)
      .filter(Boolean);
    expect(borderRules).toContain("var(--controlBorder)");
  });

  it.each([
    ["compact", true],
    ["standard", false],
  ] as const)("sizes %s buttons from the compact control token only when asked", (density, usesCompactHeight) => {
    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="knowledge">
        <GemButton density={density}>Filter</GemButton>
      </TamaguiProvider>,
    );

    const button = screen.getByRole("button", { name: "Filter" });
    const heights = [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && button.matches(rule.selectorText))
      .map((rule) => rule.style.height)
      .filter(Boolean);
    expect(heights.includes("var(--c-size-gemCompactControl)")).toBe(usesCompactHeight);
  });

  it("marks compact buttons for the touch-size rule and keeps the caller's class", () => {
    render(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="knowledge">
        <GemButton density="compact" className="toolbar-action">
          Sort
        </GemButton>
        <GemButton>Share</GemButton>
      </TamaguiProvider>,
    );

    expect(screen.getByRole("button", { name: "Sort" })).toHaveClass("gem-button--compact", "toolbar-action");
    expect(screen.getByRole("button", { name: "Share" })).not.toHaveClass("gem-button--compact");
  });
});
