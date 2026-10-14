/**
 * Deployed Ditto Code apps' access (`/api/v5/deployed-apps`, DITTO-818).
 * Every app starts public; PUT flips it to "space" and back, and open returns
 * a session URL for a space app so the Live app bar's toggle and Open app can
 * be exercised without a backend.
 */
import { failure, route, type SimulatorRoute } from "./router"

type Access = "public" | "space"

const SIM_API = "https://simulator.invalid"
const access = new Map<string, Access>()

/** A stable 12-hex service name per space + project, like the backend's. */
function serviceName(kgId: string, projectDir: string): string {
  let hash = 0x811c9dc5
  for (const char of `${kgId}\u0000${projectDir}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0
  }
  return `ditto-app-${hash.toString(16).padStart(8, "0")}0000`
}

function appRow(kgId: string, projectDir: string) {
  const service = serviceName(kgId, projectDir)
  return {
    serviceName: service,
    kgId,
    projectDir,
    access: access.get(service) ?? "public",
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "")

export const agentDeployedAppRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/deployed-apps/access", ({ query }) => {
    const projectDir = query.get("projectDir") ?? ""
    if (!projectDir) return failure(400, "projectDir is required")
    return appRow(query.get("kg") ?? "", projectDir)
  }),
  route("PUT", "/api/v5/deployed-apps/access", ({ body }) => {
    const projectDir = text(body.projectDir)
    const next = text(body.access)
    if (!projectDir) return failure(400, "projectDir is required")
    if (next !== "public" && next !== "space") {
      return failure(400, "access must be public or space")
    }
    const row = appRow(text(body.kg), projectDir)
    access.set(row.serviceName, next)
    return { ...row, access: next }
  }),
  route("POST", "/api/v5/deployed-apps/:service/open", ({ params }) => {
    const mode = access.get(params.service) ?? "public"
    const base = `${SIM_API}/api/v2/apps/${params.service}/`
    return mode === "space"
      ? {
          url: `${base}~s.${"0".repeat(64)}/`,
          access: mode,
          expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
        }
      : { url: base, access: mode }
  }),
]
