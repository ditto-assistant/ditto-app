import { previewConnectSources } from "../../../packages/core/src/preview-security";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const securityHeaders: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' https://api.heyditto.ai https://staging-api.heyditto.ai https://staging-api-2.heyditto.ai https://staging-api-3.heyditto.ai https://staging-api-4.heyditto.ai https://staging-api-5.heyditto.ai https://staging-api-6.heyditto.ai https://staging-api-7.heyditto.ai https://staging-api-8.heyditto.ai https://*.googleapis.com https://*.firebaseio.com; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' https://apis.google.com; frame-src https://*.firebaseapp.com https://accounts.google.com; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(securityHeaders)) {
      response.headers.set(name, value);
    }
    // A preview may reach a backend the static list cannot name: its own
    // pr-N API, or whatever ?apiBase= selects on a preview channel. Production
    // hosts get nothing added. See packages/core/src/preview-security.ts.
    const previewSources = previewConnectSources(request, "platform");
    if (previewSources.length > 0) {
      response.headers.set(
        "Content-Security-Policy",
        securityHeaders["Content-Security-Policy"].replace(
          "connect-src 'self'",
          `connect-src 'self' ${previewSources.join(" ")}`,
        ),
      );
    }
    return response;
  },
};
