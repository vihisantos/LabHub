import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/cloudflare/worker.ts" with { type: "cf-worker" };

const VERCEL_PREVIEW_API_ORIGIN =
  "https://lab-hub-git-feat-epic-515-cloudflare-fr-6a1520-deltaf59592-3090.vercel.app";

export default defineConfig(({ isPreview }) => ({
  worker: {
    // Must match the Cloudflare Worker connected to Workers Builds.
    name: "labhub",
    entrypoint,
    compatibilityDate: "2026-12-11",
    env: {
      ASSETS: bindings.assets(),
      ...(isPreview
        ? {
            LABHUB_API_ORIGIN: bindings.text(VERCEL_PREVIEW_API_ORIGIN),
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
