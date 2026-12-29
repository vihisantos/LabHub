import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./worker";

describe("Cloudflare frontend preview Worker", () => {
  const assetsFetch = vi.fn(
    async () => new Response("frontend asset", { status: 200 }),
  );
  const env: Env = {
    ASSETS: { fetch: assetsFetch },
    LABHUB_API_ORIGIN:
      "https://lab-hub-git-feat-epic-515-cloudflare-fr-6a1520-deltaf59592-3090.vercel.app",
    VERCEL_AUTOMATION_BYPASS_SECRET: "test-bypass-secret",
  };

  beforeEach(() => {
    assetsFetch.mockClear();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("forwards API path, query, method, body and authorization to a Vercel Preview", async () => {
    const upstreamResponse = new Response('{"ok":true}', {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(upstreamResponse);

    const request = new Request(
      "https://labhub-preview.workers.dev/api/chamados?limit=5",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer preview-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Teste isolado" }),
      },
    );

    const response = await worker.fetch(request, env);
    const forwarded = upstreamFetch.mock.calls[0]?.[0] as Request;

    expect(response).toBe(upstreamResponse);
    expect(forwarded.url).toBe(
      "https://lab-hub-git-feat-epic-515-cloudflare-fr-6a1520-deltaf59592-3090.vercel.app/api/chamados?limit=5",
    );
    expect(forwarded.method).toBe("POST");
    expect(forwarded.headers.get("Authorization")).toBe("Bearer preview-token");
    expect(await forwarded.json()).toEqual({ title: "Teste isolado" });
  });

  it("does not forward browser cookies from the Worker origin to Vercel Preview", async () => {
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(new Response("api"));

    await worker.fetch(
      new Request("https://labhub-preview.workers.dev/api/health", {
        headers: {
          Authorization: "Bearer preview-token",
          Cookie: "session=worker-origin-secret",
          Cookie2: "legacy=worker-origin-secret",
        },
      }),
      env,
    );

    const forwarded = upstreamFetch.mock.calls[0]?.[0] as Request;
    expect(forwarded.headers.get("Authorization")).toBe("Bearer preview-token");
    expect(forwarded.headers.get("Cookie")).toBeNull();
    expect(forwarded.headers.get("Cookie2")).toBeNull();
  });

  it("accepts the real Vercel branch Preview hostname for this project", async () => {
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(new Response("api"));

    const previewOrigin = "https://lab-hub-git-feat-epic-515-cloudflare-fr-6a1520-deltaf59592-3090.vercel.app";
    const response = await worker.fetch(
      new Request("https://labhub-preview.workers.dev/api/health"),
      { ...env, LABHUB_API_ORIGIN: previewOrigin },
    );

    expect(response.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledOnce();
    expect((upstreamFetch.mock.calls[0]?.[0] as Request).url).toBe(`${previewOrigin}/api/health`);
  });

  it("routes the bare /api path through the API proxy", async () => {
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(new Response("api"));

    await worker.fetch(
      new Request("https://labhub-preview.workers.dev/api"),
      env,
    );

    expect(upstreamFetch).toHaveBeenCalledOnce();
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it("fails closed when no isolated API origin is configured", async () => {
    const response = await worker.fetch(
      new Request("https://labhub-preview.workers.dev/api/health"),
      { ...env, LABHUB_API_ORIGIN: undefined },
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("rejects the production Vercel alias and non-preview origins", async () => {
    for (const origin of [
      "https://lab-hub-pi.vercel.app",
      "http://lab-hub-git-feature.vercel.app",
      "https://lab-hub-git-feature.vercel.app.attacker.example",
      "https://lab-hub-git-feature-other-owner.vercel.app",
      "https://lab-hub-git-feature-evilteam.vercel.app",
      "https://lab-hub-git-feature-deltaf59592-3090.vercel.app.attacker.example",
    ]) {
      const response = await worker.fetch(
        new Request("https://labhub-preview.workers.dev/api/health"),
        { ...env, LABHUB_API_ORIGIN: origin },
      );

      expect(response.status).toBe(503);
    }

    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("serves non-API requests from Workers Static Assets", async () => {
    const request = new Request("https://labhub-preview.workers.dev/chamados/123");
    const response = await worker.fetch(request, env);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("frontend asset");
    expect(assetsFetch).toHaveBeenCalledWith(request);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("preserves GET method when proxying API requests", async () => {
    const upstreamResponse = new Response('{"result":"ok"}', { status: 200 });
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(upstreamResponse);

    const request = new Request("https://labhub-preview.workers.dev/api/users?limit=10");

    const response = await worker.fetch(request, env);
    const forwarded = upstreamFetch.mock.calls[0]?.[0] as Request;

    expect(response).toBe(upstreamResponse);
    expect(forwarded.method).toBe("GET");
  });

  it("preserves HEAD method when proxying API requests", async () => {
    const upstreamResponse = new Response(null, { status: 204 });
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(upstreamResponse);

    const request = new Request("https://labhub-preview.workers.dev/api/health", {
      method: "HEAD",
    });

    const response = await worker.fetch(request, env);
    const forwarded = upstreamFetch.mock.calls[0]?.[0] as Request;

    expect(response.status).toBe(204);
    expect(forwarded.method).toBe("HEAD");
  });

  it("preserves query string when proxying API requests", async () => {
    const upstreamResponse = new Response('{"ok":true}');
    const upstreamFetch = vi.mocked(fetch);
    upstreamFetch.mockResolvedValueOnce(upstreamResponse);

    const request = new Request(
      "https://labhub-preview.workers.dev/api/search?q=test&page=1&sort=desc",
    );

    await worker.fetch(request, env);
    const forwarded = upstreamFetch.mock.calls[0]?.[0] as Request;

    expect(forwarded.url).toBe(
      "https://lab-hub-git-feat-epic-515-cloudflare-fr-6a1520-deltaf59592-3090.vercel.app/api/search?q=test&page=1&sort=desc",
    );
  });
});
