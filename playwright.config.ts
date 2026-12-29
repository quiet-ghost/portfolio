import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4391";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.pw.ts",
  workers: 1,
  use: { baseURL },
  webServer: {
    command: "astro dev --host 127.0.0.1 --port 4391",
    env: { PORTFOLIO_E2E: "1" },
    url: baseURL,
  },
});
