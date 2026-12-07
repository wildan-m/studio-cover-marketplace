import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    // One real PostgreSQL server is shared, so files run one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      APP_MODE: "local",
      APP_URL: "http://localhost:3410",
      LOCAL_AUTH_SECRET: "test-local-auth-secret-0123456789abcdef",
      LOCAL_STRIPE_WEBHOOK_SECRET: "whsec_test_0123456789abcdef0123456789abcdef",
      INTAKE_SIGNING_SECRET: "test-intake-signing-secret",
      ESIGN_WEBHOOK_SECRET: "test-esign-webhook-secret",
    },
  },
});
