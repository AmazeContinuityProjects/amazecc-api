import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  ...tseslint.configs.recommended,
  {
    rules: {
      // The project is intentionally loosely typed in places.
      "@typescript-eslint/no-explicit-any": "warn",
      // Underscore-prefixed bindings are deliberately unused (placeholder args).
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  globalIgnores([
    "node_modules/**",
    ".next/**",
    "out/**",
    "build/**",
    "dist/**",
    "coverage/**",
    "scripts/**",
    "tmp-vtop-inspect/**",
    "docs/**",
    "Eventhub_scrapper_modals/**",
    "test-course-plan.ts",
    "git-filter-repo.py",
  ]),
]);
