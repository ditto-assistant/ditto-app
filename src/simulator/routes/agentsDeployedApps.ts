/**
 * Deployed Ditto Code apps' access (`/api/v5/deployed-apps`, DITTO-818).
 * Every app starts public; PUT flips it to "space" and back, and open returns
 * a session URL for a space app, so the Live app bar's toggle and Open app can
 * be exercised without a backend. The simulator user manages every app.
 */
import { getAPIBaseURL } from "@/lib/apiBase"
import { failure, route, type SimulatorRoute } from "./router"

type Access = "public" | "space"

const SERVICE_RE = /^ditto-app-[a-f0-9]{12}$/
const access = new Map<string, Access>()

function appRow(service: string) {
  return {
    serviceName: service,
    kgId: "",
    projectDir: "",
    access: access.get(service) ?? "public",
    canManage: true,
  }
}

export const agentDeployedAppRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/deployed-apps/:service/access", ({ params }) =>
    SERVICE_RE.test(params.service)
      ? appRow(params.service)
      : failure(404, "app not found")
  ),
  route("PUT", "/api/v5/deployed-apps/:service/access", ({ params, body }) => {
    if (!SERVICE_RE.test(params.service)) return failure(404, "app not found")
    const next = body?.access
    if (next !== "public" && next !== "space") {
      return failure(400, "access must be public or space")
    }
    access.set(params.service, next)
    return appRow(params.service)
  }),
  route("POST", "/api/v5/deployed-apps/:service/open", ({ params }) => {
    if (!SERVICE_RE.test(params.service)) return failure(404, "app not found")
    const mode = access.get(params.service) ?? "public"
    // The shape the real backend returns, on this build's API origin, so the
    // live frame gets the same sandbox as in production. The simulator serves
    // no deployed apps, so the frame itself cannot load one here.
    const base = `${getAPIBaseURL()}/api/v2/apps/${params.service}/`
    return mode === "space"
      ? {
          url: `${base}~s.${"0".repeat(64)}/`,
          access: mode,
          expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
        }
      : { url: base, access: mode }
  }),
]
