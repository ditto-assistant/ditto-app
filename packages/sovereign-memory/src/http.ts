import type { z } from "zod"
import {
  AppendResultSchema,
  EnrollReceiptSchema,
  KeybagSchema,
  MpcEnrollResultSchema,
  NamespaceStatusSchema,
  PullResponseSchema,
  PushResponseSchema,
  RosterEntryWireSchema,
  RotateResultSchema,
  ShredResultSchema,
  SovereignStatusSchema,
  type SovereignTransport,
} from "./wire"

const BASE = "/api/v6/sovereign"

/** The relay refused a request. `code` is one of `SOVEREIGN_ERROR_CODES`. */
export class RelayHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(`${code} (${status})`)
    this.name = "RelayHttpError"
  }
}

export interface HttpTransportOptions {
  /** The relay's origin, such as `http://127.0.0.1:8787`. */
  baseUrl: string
  /** Called for every request, so that a short-lived token can be renewed. */
  getToken: () => string | Promise<string>
  fetch?: typeof fetch
}

/** Talk to the relay over HTTP with a bearer token. */
export function createHttpTransport(
  options: HttpTransportOptions
): SovereignTransport {
  const origin = options.baseUrl.replace(/\/+$/, "")
  const send = options.fetch ?? ((input, init) => fetch(input, init))

  async function request(path: string, method: string, body?: unknown) {
    const response = await send(`${origin}${BASE}${path}`, {
      method,
      cache: "no-store",
      credentials: "omit",
      headers: {
        Authorization: `Bearer ${await options.getToken()}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    if (!response.ok) throw new RelayHttpError(response.status, codeOf(text))
    return text ? (JSON.parse(text) as unknown) : null
  }
  const call = async <T extends z.ZodType>(
    schema: T,
    path: string,
    method = "GET",
    body?: unknown
  ): Promise<z.infer<T>> => schema.parse(await request(path, method, body))

  const namespacePath = (namespaceId: string) => {
    if (!/^[0-9a-f]{64}$/.test(namespaceId)) throw new Error("bad namespace id")
    return namespaceId
  }

  return {
    status: () => call(SovereignStatusSchema, "/status"),
    enroll: (body) => call(EnrollReceiptSchema, "/enroll", "POST", body),
    keybag: () => call(KeybagSchema, "/keybag"),
    appendRoster: (entry) =>
      call(
        AppendResultSchema,
        "/roster",
        "POST",
        RosterEntryWireSchema.parse(entry)
      ),
    push: (envelopes) =>
      call(PushResponseSchema, "/sync/push", "POST", { envelopes }),
    pull: (namespaceId, afterCursor, limit = 200) =>
      call(
        PullResponseSchema,
        `/sync/pull?${new URLSearchParams({
          ns: namespacePath(namespaceId),
          after_cursor: String(afterCursor),
          limit: String(limit),
        })}`
      ),
    rotate: (body) => call(RotateResultSchema, "/epochs/rotate", "POST", body),
    shred: (namespaceId) =>
      call(
        ShredResultSchema,
        `/namespaces/${namespacePath(namespaceId)}/shred`,
        "DELETE"
      ),
    mpcEnroll: (body) =>
      call(MpcEnrollResultSchema, "/mpc/enroll", "POST", body),
    addNamespace: (body) =>
      call(NamespaceStatusSchema, "/namespaces", "POST", body),
    addAgent: async (grant) => {
      await request("/agents", "POST", grant)
    },
  }
}

function codeOf(text: string): string {
  try {
    const body = JSON.parse(text) as { code?: unknown } | null
    if (typeof body?.code === "string") return body.code
  } catch {
    // A proxy's HTML page, for example.
  }
  return "relay_error"
}
