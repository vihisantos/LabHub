import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/cloudflare/worker.ts" with { type: "cf-worker" };

const VERCEL_PREVIEW_API_ORIGIN = process.env.LABHUB_API_ORIGIN;

export default defineConfig(({ isPreview }) => ({
  worker: {
    // Must match the Cloudflare Worker connected to Workers Builds.
    name: "labhub",
    entrypoint,
    compatibilityDate: "2026-12-22",
    env: {
      ASSETS: bindings.assets(),
      ...(isPreview
        ? {
            ...(VERCEL_PREVIEW_API_ORIGIN
              ? { LABHUB_API_ORIGIN: bindings.text(VERCEL_PREVIEW_API_ORIGIN) }
              : {}),
            VERCEL_AUTOMATION_BYPASS_SECRET: bindings.secret(),
          }
        : {}),
    },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api", "/api/*"],
    },
    workersDev: true,
    previewUrls: true,
  },
}));
