import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import importX from "eslint-plugin-import-x";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/dist/",
      "**/esm/",
      "**/sandpack/",
      "**/node_modules/",
      "**/file-resolver-protocol.ts",
      "sandpack-client/src/clients/node/inject-scripts/dist/",
      "sandpack-client/src/inject-scripts/dist/",
      "website/",
      "examples/",
      ".agents/",
      // Only TypeScript sources were linted before the flat config.
      "**/*.{js,cjs,mjs}",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "import-x": importX,
      "jsx-a11y": jsxA11y,
      react,
      "react-hooks": reactHooks,
    },
    settings: { react: { version: "19.0" } },
    rules: {
      // Carried over from eslint-config-react-app, which has no flat config.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "import-x/first": "error",
      "import-x/no-amd": "error",
      "import-x/no-anonymous-default-export": "warn",
      "import-x/no-webpack-loader-syntax": "error",
      "react/jsx-no-comment-textnodes": "warn",
      "react/jsx-no-duplicate-props": "warn",
      "react/jsx-no-target-blank": "warn",
      "react/jsx-no-undef": "error",
      "react/jsx-pascal-case": ["warn", { allowAllCaps: true, ignore: [] }],
      "react/no-danger-with-children": "warn",
      "react/no-direct-mutation-state": "warn",
      "react/no-is-mounted": "warn",
      "react/no-typos": "error",
      "react/require-render-return": "error",
      "react/style-prop-object": "warn",
      "jsx-a11y/alt-text": "warn",
      "jsx-a11y/anchor-has-content": "warn",
      "jsx-a11y/anchor-is-valid": [
        "warn",
        { aspects: ["noHref", "invalidHref"] },
      ],
      "jsx-a11y/aria-activedescendant-has-tabindex": "warn",
      "jsx-a11y/aria-props": "warn",
      "jsx-a11y/aria-proptypes": "warn",
      "jsx-a11y/aria-role": ["warn", { ignoreNonDOM: true }],
      "jsx-a11y/aria-unsupported-elements": "warn",
      "jsx-a11y/heading-has-content": "warn",
      "jsx-a11y/iframe-has-title": "warn",
      "jsx-a11y/img-redundant-alt": "warn",
      "jsx-a11y/no-access-key": "warn",
      "jsx-a11y/no-distracting-elements": "warn",
      "jsx-a11y/no-redundant-roles": "warn",
      "jsx-a11y/role-has-required-aria-props": "warn",
      "jsx-a11y/role-supports-aria-props": "warn",
      "jsx-a11y/scope": "warn",

      "@typescript-eslint/no-unused-vars": [
        "error",
        { args: "none", caughtErrors: "none", ignoreRestSiblings: true },
      ],
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "no-console": ["error", { allow: ["error", "warn"] }],
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-empty-function": "error",
      // Enforce use of interfaces for object type definitions
      "@typescript-eslint/consistent-type-definitions": ["error", "interface"],
      // Enforce use of Record<string, string> instead of {[key: string]: string};
      "@typescript-eslint/consistent-indexed-object-style": "error",
      // Use "import type" for type imports
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports" },
      ],
      // Declare simple arrays as string[], declare complex ones as Array<string | number>
      "@typescript-eslint/array-type": ["error", { default: "array-simple" }],
      // Enforce PascalCase types and interfaces
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "typeLike", format: ["PascalCase"] },
      ],

      // Consistently sort props
      "react/jsx-sort-props": [
        "error",
        {
          ignoreCase: true,
          // key, ref must always come first
          reservedFirst: true,
          // `true` shorthand props must always be last
          shorthandLast: true,
        },
      ],
      // Always use shorthand for `true`
      "react/jsx-boolean-value": "error",

      // Group module and relative imports
      "import-x/order": [
        "error",
        {
          groups: ["builtin", "external", "parent", "sibling"],
          "newlines-between": "always",
          alphabetize: { order: "asc" },
        },
      ],
    },
  },
  {
    files: ["sandpack-react/**"],
    rules: { "import-x/no-anonymous-default-export": "off" },
  },
  {
    files: ["**/*.test.{ts,tsx}", "**/test-setup.ts"],
    languageOptions: { globals: globals.vitest },
  },
  prettier,
);
