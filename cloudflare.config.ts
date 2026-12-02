import { bindings, defineConfig, defineWorker } from "cf/config";

/**
 * Deployment source of truth for the Cloudflare Worker that serves the site.
 *
 * Secrets (bindings.secret()) hold no value here: they live in the Worker's
 * secret store in production and in the git-ignored .dev.vars file locally.
 *
 * Modes: "production" (vite build / deploy), "development" (vite dev) and
 * "e2e" (the Playwright run: made-up staff sign-in details, no bot check).
 * Only the production mode is the live site: any other mode has another
 * Worker name and no address, so deploying it by mistake cannot replace the
 * site or put the test sign-in on the internet.
 */

const HOSTNAME = "civiclens.codingliquids.com";

export default defineConfig(({ mode }) => {
  const isE2e = mode === "e2e";
  const isLocal = isE2e || mode === "development";
  const isLive = mode === "production";

  return {
    worker: defineWorker({
      name: isLive ? "civiclens" : "civiclens-local",
      entrypoint: "vinext/server/fetch-handler",
      compatibilityDate: "2026-12-02",
      // The site is served at its own address only: no workers.dev copy and no
      // per-version preview URLs, so there is one public URL to secure and index.
      // CIVICLENS_NO_DOMAIN=1 uploads the Worker without attaching the address
      // (used once, before the address was moved here).
      domains: isLive && process.env.CIVICLENS_NO_DOMAIN !== "1" ? [HOSTNAME] : [],
      workersDev: false,
      previewUrls: false,
      assets: {
        htmlHandling: "none",
        notFoundHandling: "none",
        runWorkerFirst: ["/*", "!/_next/static/*"],
      },
      observability: {
        enabled: true,
      },
      env: {
        ASSETS: bindings.assets(),
        // Reports, counters and staff sessions.
        DB: bindings.d1({ id: "8f176a82-98c0-4ee3-a217-853e39526172" }),
        // Report photos. Private: served only through the staff dashboard.
        PHOTOS: bindings.r2({ name: "civiclens-photos" }),
        ...(isE2e
          ? {
              // Made-up values for the test run only.
              ADMIN_USERNAME: bindings.text("e2e-staff"),
              ADMIN_PASSWORD: bindings.text("e2e-not-a-real-password"),
              // The whole suite runs from one address, far faster than a person.
              BURST_LIMIT_PER_MINUTE: bindings.text("5000"),
            }
          : {
              ADMIN_USERNAME: bindings.secret(),
              ADMIN_PASSWORD: bindings.secret(),
              TURNSTILE_SECRET_KEY: bindings.secret(),
              VISITOR_HASH_SECRET: bindings.secret(),
            }),
        // Hostnames a Turnstile token may come from. Production never accepts localhost.
        TURNSTILE_HOSTNAMES: bindings.text(isLocal ? "localhost,127.0.0.1" : HOSTNAME),
        // Tells the code which mode it was deployed in (see isProduction in src/lib/cf-env.ts).
        // A command that names no mode (generating types, for one) is not the live site.
        DEPLOY_MODE: bindings.text(mode || "none"),
      },
    }),
  };
});
