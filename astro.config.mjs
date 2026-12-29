import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  output: "static",
  devToolbar: { enabled: process.env.PORTFOLIO_E2E !== "1" },
  adapter: cloudflare(),
});
