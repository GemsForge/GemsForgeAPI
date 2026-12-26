import eslint from "@eslint/js";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "avatar/src/**/*.{ts,tsx}", "packages/engine/src/**/*.{ts,tsx}"],
    plugins: {
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Existing attachment/image lifecycle effects intentionally reset local preview state.
      "react-hooks/set-state-in-effect": "off",
      // These patterns are documented application interactions and are covered by focused tests.
      "jsx-a11y/click-events-have-key-events": "off",
      "jsx-a11y/no-static-element-interactions": "off",
      "jsx-a11y/no-noninteractive-element-interactions": "off",
      "jsx-a11y/no-noninteractive-tabindex": "off",
    },
  },
  {
    // The editor package must run in any app, so it may only import itself, Tiptap, React and
    // the code colouring library (#701, #705).
    files: ["packages/editor/src/**/*.{ts,tsx}"],
    plugins: { "jsx-a11y": jsxA11y, "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "^(?!\\./|@tiptap/(core|pm|starter-kit)(/|$)|lowlight$|highlight\\.js(/lib/languages/|$)|react$|react-dom|vitest$|@testing-library/).+",
              message: "The editor package can't depend on an app. Pass what it needs through EditorAdapter.",
            },
          ],
        },
      ],
      "no-restricted-globals": ["error", "fetch", "localStorage", "sessionStorage"],
    },
  },
);
