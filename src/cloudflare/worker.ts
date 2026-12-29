interface AssetBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetBinding;
  LABHUB_API_ORIGIN?: string;
  VERCEL_AUTOMATION_BYPASS_SECRET?: string;
}

const API_PATH = "/api";
const VERCEL_PREVIEW_PREFIX = "lab-hub-git-";
// Vercel appends the owning team slug to generated deployment and branch URLs.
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

function proxyNotConfigured(message: string): Response {
  return new Response(
    JSON.stringify({
      error: "API_PROXY_NOT_CONFIGURED",
      message,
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
      return proxyNotConfigured(
        "Este preview ainda não está conectado a um backend Vercel Preview isolado.",
      );
    }

    if (!env.VERCEL_AUTOMATION_BYPASS_SECRET) {
      return proxyNotConfigured(
        "O acesso seguro ao backend Vercel Preview ainda não foi configurado.",
      );
    }

    const upstreamUrl = new URL(
      `${incomingUrl.pathname}${incomingUrl.search}`,
      apiOrigin,
    );

    // Preserve incoming headers, but overwrite the Vercel bypass header with
    // the server-side secret. It is sent only to the allowlisted Preview host.
    const headers = new Headers(request.headers);
    // Browser cookies belong to the workers.dev origin and are not an auth
    // mechanism for this API (which validates Supabase Bearer tokens). Never
    // forward them to the separate Vercel Preview origin.
    headers.delete("cookie");
    headers.delete("cookie2");
    headers.set(
      "x-vercel-protection-bypass",
      env.VERCEL_AUTOMATION_BYPASS_SECRET,
    );

    const init: RequestInit & { duplex?: string } = {
      method: request.method,
      headers,
      body: request.body,
      mode: request.mode,
      credentials: request.credentials,
      cache: request.cache,
      redirect: request.redirect,
      integrity: request.integrity,
      keepalive: request.keepalive,
    };

    if (request.body) {
      init.duplex = "half";
    }

    return fetch(new Request(upstreamUrl, init));
  },
};
