import type { ComponentProps } from "react";
import { Button } from "tamagui";

export interface GemButtonProps extends ComponentProps<typeof Button> {
  tone?: "primary" | "secondary" | "wireframe";
  /** `compact` is 32 px tall on a pointer device and 44 px on touch; leave it out for standard size. */
  density?: "standard" | "compact";
}

/** Shared Tamagui button that preserves native variants while applying Gem Life's semantic tones. */
export function GemButton({
  tone = "primary",
  density = "standard",
  variant = "outlined",
  size = "sm",
  asChild,
  className,
  children,
  ...props
}: GemButtonProps) {
  const isQuiet = variant === "quiet";
  const isWireframe = tone === "wireframe";
  // Outlined secondary controls use the theme's 3:1 control border, not the decorative hairline.
  const borderColor = isQuiet ? "transparent" : tone === "secondary" || isWireframe ? "$controlBorder" : "$action";
  // Tamagui's Button still renders a native <button> around an asChild child, which nests the child's
  // link/control inside a button: two tab stops, and Enter on the outer one does nothing. Render the
  // styled wrapper as a non-interactive element so the child is the only control.
  const wrapperProps = asChild
    ? ({ render: "div", role: "none", tabIndex: -1, focusable: false, type: undefined } as const)
    : ({ type: "button" } as const);
  const densityProps =
    density === "compact"
      ? ({
          height: "$gemCompactControl",
          minHeight: "$gemCompactControl",
          paddingHorizontal: "$2.5",
        } as const)
      : {};
  // Touch screens grow compact buttons back to 44 px through the `gem-button--compact` rule in the
  // Console's CSS compatibility layer, as compact fields do (Tamagui media props aren't used here).
  const mergedClassName =
    [density === "compact" ? "gem-button--compact" : "", className].filter(Boolean).join(" ") || undefined;
  return (
    <Button
      {...wrapperProps}
      size={size}
      {...densityProps}
      {...props}
      className={mergedClassName}
      variant={variant}
      backgroundColor={isQuiet || tone === "secondary" ? "transparent" : isWireframe ? "$surface" : "$action"}
      borderColor={borderColor}
      borderWidth={1}
      borderRadius="$gemControl"
      color={isWireframe || tone === "secondary" ? "$color" : isQuiet ? "$action" : "$actionText"}
    >
      {children}
    </Button>
  );
}
