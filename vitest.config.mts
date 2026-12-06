import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Testes unitários: regras de negócio, sem banco, sem rede e sem IA real.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/support/clock-offset.ts", "tests/support/plataforma-sem-desligados.ts", "tests/support/ritmo-respostas.ts"],
    env: { VERCEL_ENV: "production", TZ: "America/Sao_Paulo", NEXT_PUBLIC_SITE_URL: "https://naya.test", NAYA_SECRET: "dGVzdGV0ZXN0ZXRlc3RldGVzdGV0ZXN0ZXRlc3RldGU=" },
  },
});
