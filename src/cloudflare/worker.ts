interface AssetBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetBinding;
  LABHUB_API_ORIGIN?: string;
}

const API_PATH = "/api";
const VERCEL_PREVIEW_PREFIX = "lab-hub-git-";
// Vercel appends the owning team slug to generated deployment and branch URLs.
// This is the actual project team suffix, not the GitHub owner name.
const VERCEL_PROJECT_SUFFIX = "-deltaf59592-3090.vercel.app";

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
      !hostname.endsWith(VERCEL_PROJECT_SUFFIX)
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
    // Use init option instead of passing Request as second argument to ensure
    // preservation across all environments (undici in Node.js has issues
    // with Request-to-Request forwarding).
    const init: RequestInit & { duplex?: string } = {
      method: request.method,
      headers: request.headers,
      body: request.body,
      // Preserve other properties that might be needed
      mode: request.mode,
      credentials: request.credentials,
      cache: request.cache,
      redirect: request.redirect,
      integrity: request.integrity,
      keepalive: request.keepalive,
    };

    // duplex is required for body in undici/Node.js
    if (request.body) {
      init.duplex = "half";
    }

    return fetch(new Request(upstreamUrl, init));
  },
};
