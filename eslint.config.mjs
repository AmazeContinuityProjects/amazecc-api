import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  ...tseslint.configs.recommended,
  {
    rules: {
      // The project is intentionally loosely typed in places.
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  globalIgnores([
    "node_modules/**",
    "tmp-vtop-inspect/**",
    "docs/**",
    "Eventhub_scrapper_modals/**",
    "test-course-plan.ts",
    "git-filter-repo.py",
  ]),
]);
