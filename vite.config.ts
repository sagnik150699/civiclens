import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { staticAssetsAdapter } from "@vinext/cloudflare/cache/static-assets-adapter";

export default defineConfig(({ mode }) => ({
  plugins: [
    vinext({
      // The public pages are rendered once at build time and served as static
      // files: fast, free to serve, and plain HTML for crawlers. The staff
      // dashboard is marked dynamic and is rendered on each request.
      cache: { cdn: staticAssetsAdapter() },
      prerender: { routes: "*" },
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
      // End-to-end runs start from an empty local database every time.
      ...(mode === "e2e" ? { persistState: false } : {}),
    }),
  ],
}));
