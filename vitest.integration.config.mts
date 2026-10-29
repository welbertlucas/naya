import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testes de integração e de isolamento entre empresas, no PGlite (local) e no Supabase completo (GitHub Actions). Ver tests/integration/LEIA-ME.md.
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
    setupFiles: ["tests/support/clock-offset.ts", "tests/support/plataforma-sem-desligados.ts"],
    testTimeout: 30000,
    fileParallelism: false,
    // Mesmo fuso do GitHub Actions e do Supabase (UTC); sem isso o PGlite herda o fuso do computador.
    env: { VERCEL_ENV: "production", TZ: "UTC" },
  },
});
