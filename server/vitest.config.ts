import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            GAME_KEYS: JSON.stringify({ "my-game": "test-key" }),
            ROBLOX_API_KEYS: JSON.stringify({ "my-game": "rbx-key" }),
            USER_SALT: "salt",
            DASHBOARD_PASSWORD: "pw",
            SESSION_SECRET: "secret",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"] },
  };
});
