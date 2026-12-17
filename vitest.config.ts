import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    // Mirrors the `@/*` -> `./src/*` mapping in tsconfig.json.
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Identity hashing is keyed by GENERATOR_KEY (read lazily at hash time);
    // mask.ts historically read ID_SALT at import. Tests must never touch the
    // real keys, so pin fixed test values here rather than relying on the shell.
    env: {
      ID_SALT: "test-salt-for-unit-tests-only",
      GENERATOR_KEY: "test-generator-key-for-unit-tests-only",
    },
  },
});
