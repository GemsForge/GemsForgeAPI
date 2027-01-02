import { useEffect, useMemo, useState } from "react";

type Colors = typeof import("./codeColors");

let loaded: Colors | undefined;

/**
 * A block of code in an answer, in the page editor's colors (`--gem-code-*`). The coloring loads with the first
 * block that names its language. Until then, or if it can't load, the code is plain.
 */
export function ChatCode({ code, language }: { code: string; language?: string | null }) {
  const [colors, setColors] = useState(loaded);
  const needsColors = !!language && !colors;

  useEffect(() => {
    if (!needsColors) return;
    let isShown = true;
    import("./codeColors").then(
      (module) => {
        loaded = module;
        if (isShown) setColors(module);
      },
      () => undefined,
    );
    return () => {
      isShown = false;
    };
  }, [needsColors]);

  const pieces = useMemo(
    () => (language && colors ? colors.colorCode(language, code) : null),
    [colors, language, code],
  );
  return (
    // Long lines scroll sideways, so the keyboard has to reach it.
    <pre tabIndex={0}>
      <code>
        {pieces?.map(({ text, token }, index) =>
          token ? (
            <span key={index} className={`chat-code-${token}`}>
              {text}
            </span>
          ) : (
            text
          ),
        ) ?? code}
      </code>
    </pre>
  );
}
