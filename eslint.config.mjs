import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const restrictImports = (patterns) => ["error", { patterns }];
const serverOnly = {
  group: ["@/server/*", "**/server/*"],
  message: "src/server is server-only. Call it from route handlers or server components.",
};
const viewLayer = {
  group: ["@/components/*", "**/components/*"],
  message: "src/lib is the pure domain layer and must not depend on React views.",
};
const frameworks = {
  group: ["react", "react-dom", "next", "next/*", "@supabase/*", "leaflet", "node:*"],
  message: "src/lib must stay framework-free and run in both browser and server.",
};

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  prettier,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true, argsIgnorePattern: "^_" }],
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "typeLike", format: ["PascalCase"] },
        { selector: "function", format: ["camelCase", "PascalCase"] },
        { selector: "variable", format: ["camelCase", "UPPER_CASE", "PascalCase"] },
        { selector: "variable", modifiers: ["destructured"], format: null },
        { selector: "parameter", format: ["camelCase", "PascalCase"], leadingUnderscore: "allow" },
        { selector: ["classProperty", "classMethod"], format: ["camelCase"] },
      ],
      // The demo and USB banners link to "/" with a full reload on purpose, to drop all demo and stream state.
      "@next/next/no-html-link-for-pages": "off",
    },
  },
  {
    files: ["src/lib/**"],
    rules: { "no-restricted-imports": restrictImports([serverOnly, viewLayer, frameworks]) },
  },
  {
    files: ["src/components/**"],
    rules: { "no-restricted-imports": restrictImports([serverOnly]) },
  },
  {
    files: ["src/**"],
    ignores: ["src/server/config.ts", "src/lib/public-config.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.object.name='process'][object.property.name='env'][property.name!='NODE_ENV']",
          message: "Read environment variables only in src/server/config.ts or src/lib/public-config.ts.",
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts"]),
]);
