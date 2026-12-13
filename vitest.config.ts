import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            WHATSAPP_TOKEN: "test-token",
            WHATSAPP_PHONE_NUMBER_ID: "111",
            WHATSAPP_APP_SECRET: "test-secret",
            WHATSAPP_VERIFY_TOKEN: "test-verify",
            RAILRADAR_API_KEY: "test-key",
            DRY_RUN: "true",
            ALERT_ALLOWLIST: "919800000001",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/apply-migrations.ts"] },
  };
});
