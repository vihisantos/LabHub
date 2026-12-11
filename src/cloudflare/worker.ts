interface AssetBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetBinding;
  LABHUB_API_ORIGIN?: string;
}

const API_PATH = "/api";
const VERCEL_PREVIEW_PREFIX = "lab-hub-git-";
const VERCEL_DOMAIN = ".vercel.app";

function resolvePreviewOrigin(value?: string): URL | null {
  if (!value) return null;

  try {
    const origin = new URL(value);
    const hostname = origin.hostname.toLowerCase();

    // Fail closed: only Vercel Git preview aliases are accepted. In
    // particular, the production alias lab-hub-pi.vercel.app is rejected.
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.port ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash ||
      !hostname.startsWith(VERCEL_PREVIEW_PREFIX) ||
      !hostname.endsWith(`-vihisantos${VERCEL_DOMAIN}`)
    ) {
      return null;
    }

    return origin;
  } catch {
    return null;
  }
}

function proxyNotConfigured(): Response {
  return new Response(
    JSON.stringify({
      error: "API_PROXY_NOT_CONFIGURED",
      message: "Este preview ainda não está conectado a um backend Vercel Preview isolado.",
    }),
    {
      status: 503,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const incomingUrl = new URL(request.url);
    const isApiRequest =
      incomingUrl.pathname === API_PATH ||
      incomingUrl.pathname.startsWith(`${API_PATH}/`);

    if (!isApiRequest) {
      return env.ASSETS.fetch(request);
    }

    const apiOrigin = resolvePreviewOrigin(env.LABHUB_API_ORIGIN);
    if (!apiOrigin) {
      return proxyNotConfigured();
    }

    const upstreamUrl = new URL(
      `${incomingUrl.pathname}${incomingUrl.search}`,
      apiOrigin,
    );

    // Preserve method, body, authorization, content type, query string and
    // other request headers while changing only the upstream origin.
    return fetch(new Request(upstreamUrl, request));
  },
};
