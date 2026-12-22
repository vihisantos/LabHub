import { describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./worker";

describe("Cloudflare frontend-only preview", () => {
  it("serves application assets", async () => {
    const fetch = vi.fn(async () => new Response("LabHub frontend"));
    const env: Env = { ASSETS: { fetch } };
    const request = new Request("https://preview.workers.dev/reservalab");
    const response = await worker.fetch(request, env);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("LabHub frontend");
    expect(fetch).toHaveBeenCalledWith(request);
  });

  it("fails closed for API requests instead of reaching production", async () => {
    const fetch = vi.fn();
    const env: Env = { ASSETS: { fetch } };
    const response = await worker.fetch(
      new Request("https://preview.workers.dev/api/reservelab/labs"),
      env,
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetch).not.toHaveBeenCalled();
  });
});
