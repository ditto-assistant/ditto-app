/**
 * Settings → Export & backup → "Email me a full export" (DITTO-2790).
 *
 * The demo account is shared by every visitor and has no inbox, so an export
 * walks requested → building → ready-and-sent over a few polls, the way the
 * real worker does, and the download ticket is refused with a plain
 * explanation: no real archive or email exists here.
 */
import { reply, route, type SimulatorRoute } from "./router"

type SimExport = {
  id: string
  status: "requested" | "building" | "ready" | "failed" | "expired"
  requestedAt: string
  readyAt?: string
  emailedAt?: string
  expiresAt?: string
  recipientEmail: string
  sizeBytes?: number
  downloadCount: number
  summary?: Record<string, unknown>
  polls: number
}

const DAY = 24 * 60 * 60 * 1000
const BASE_TIME = Date.parse("2026-11-13T15:00:00.000Z")

let exports: SimExport[] = []
let counter = 0

export function resetSimulatorAccountExports(): void {
  exports = []
  counter = 0
}

function advance(e: SimExport): void {
  e.polls++
  if (e.status === "requested" && e.polls >= 1) e.status = "building"
  if (e.status === "building" && e.polls >= 3) {
    const ready = new Date(BASE_TIME + counter * 60_000)
    Object.assign(e, {
      status: "ready",
      readyAt: ready.toISOString(),
      emailedAt: ready.toISOString(),
      expiresAt: new Date(ready.getTime() + 7 * DAY).toISOString(),
      sizeBytes: 3_400_000,
      summary: {
        categories: {
          account: { files: 3 },
          graphs: { memories: 412, spaces: 2 },
          threads: { chats: 38, messages: 412 },
          todos: { "to-dos": 12 },
          files: { files: 9 },
          connectors: { messages: 230 },
          automations: { automations: 2 },
          feedback: { reports: 1 },
          billing: { purchases: 2 },
        },
      },
    })
  }
}

const view = ({ polls: _polls, ...e }: SimExport) => e

export const accountExportRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/account/exports", () => {
    exports.forEach(advance)
    return { exports: exports.map(view), available: true }
  }),
  route("POST", "/api/v5/account/exports", () => {
    const latest = exports[0]
    if (
      latest &&
      (latest.status === "requested" || latest.status === "building")
    ) {
      return reply(
        {
          status: 409,
          code: "account_export_in_progress",
          message: "An export is already being prepared.",
        },
        409
      )
    }
    if (latest?.status === "ready") {
      return reply(
        {
          status: 429,
          code: "account_export_rate_limited",
          message: "You've already asked for an export today.",
        },
        429
      )
    }
    counter++
    const e: SimExport = {
      id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
      status: "requested",
      requestedAt: new Date(BASE_TIME + counter * 60_000).toISOString(),
      recipientEmail: "d•••@heyditto.ai",
      downloadCount: 0,
      polls: 0,
    }
    exports.unshift(e)
    return reply(view(e), 202)
  }),
  route("GET", "/api/v5/account/exports/:id", ({ params }) => {
    const e = exports.find((x) => x.id === params.id)
    if (!e) {
      return reply(
        {
          status: 404,
          code: "account_export_not_found",
          message: "This export wasn't found.",
        },
        404
      )
    }
    // The download page polls this route, so it moves the export along too.
    advance(e)
    return view(e)
  }),
  route("POST", "/api/v5/account/exports/:id/download-ticket", () =>
    reply(
      {
        status: 403,
        code: "account_export_link_invalid",
        message: "The demo has no real export to download.",
      },
      403
    )
  ),
]
