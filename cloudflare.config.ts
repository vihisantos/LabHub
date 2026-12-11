import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/cloudflare/worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "labhub-frontend",
    entrypoint,
    compatibilityDate: "2026-12-11",
    env: {
      ASSETS: bindings.assets(),
    },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api", "/api/*"],
    },
    workersDev: true,
    previewUrls: true,
  },
});
