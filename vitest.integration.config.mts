import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testes de integração e de isolamento entre empresas, contra o Supabase local (Docker). Ver tests/integration/LEIA-ME.md.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
    fileParallelism: false,
  },
});
