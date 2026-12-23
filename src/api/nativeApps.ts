import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getAPIBaseURL } from "@/lib/apiBase"
import type { FetchDittoAPIOptions } from "@/lib/fetchDittoAPI"

export const NativeAppConnectionSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  status: z.enum(["connected", "connecting", "needs_attention"]),
  label: z.string(),
  alias: z.string().optional(),
  identity: z
    .object({ email: z.string().optional(), name: z.string().optional() })
    .optional(),
  isDefault: z.boolean(),
  access: z.enum(["read", "read_write"]).optional(),
  canEnableEditing: z.boolean().optional(),
})
export type NativeAppConnection = z.infer<typeof NativeAppConnectionSchema>

export const NativeAppSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.string(),
  source: z.literal("ditto"),
  enabled: z.boolean(),
  iconUrl: z
    .string()
    .transform((value) =>
      value.startsWith("/") ? getAPIBaseURL() + value : value
    ),
  categories: z.array(z.string()),
  connectionStatus: z.enum([
    "available",
    "connected",
    "connecting",
    "needs_attention",
  ]),
  statusUnavailable: z.boolean(),
  providers: z.array(
    z.object({
      id: z.string(),
      authModel: z.string(),
      canConnect: z.boolean(),
      supportedAccess: z.array(z.enum(["read", "read_write"])).optional(),
    })
  ),
  connections: z.array(NativeAppConnectionSchema),
  capabilities: z.array(
    z.object({
      name: z.string(),
      appId: z.string(),
      enabled: z.boolean(),
      requiresApproval: z.boolean(),
      surfaces: z.array(z.string()).optional(),
    })
  ),
})
export type NativeApp = z.infer<typeof NativeAppSchema>
export const NativeAppsSchema = z.object({ apps: z.array(NativeAppSchema) })

/**
 * Ditto holds the credential (or none is needed), so the app is usable without
 * a connection. Mirrors the backend's availability rule for these auth models.
 */
export const isBuiltInNativeApp = (app: Pick<NativeApp, "providers">) =>
  app.providers.length > 0 &&
  app.providers.every(
    (provider) =>
      provider.authModel === "managed_credentials" ||
      provider.authModel === "none"
  )

const appBase = (app: string, provider: string) =>
  `/api/v5/connected-apps/${encodeURIComponent(app)}/providers/${encodeURIComponent(provider)}`
const connectionBase = (app: string, connection: NativeAppConnection) =>
  `${appBase(app, connection.provider)}/connections/${encodeURIComponent(connection.id)}`

export const listNativeApps = () =>
  fetchDittoAPIOrThrow("/api/v5/connected-apps", NativeAppsSchema)
type ConnectRequestOptions = Pick<FetchDittoAPIOptions, "user" | "signal">
export type NativeAppAuthorization = {
  connectionId?: string
  access?: "read" | "read_write"
}
/** Older adapters keep their existing connect behavior and request no new scope. */
export const nativeAppConnectAccess = (
  provider: NativeApp["providers"][number],
  writeAccess = true
): NativeAppAuthorization =>
  provider.supportedAccess?.includes("read_write")
    ? { access: writeAccess ? "read_write" : "read" }
    : {}
export const NativeAppConnectAttemptSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("connected"), connectionId: z.string().min(1) }),
  z.object({ status: z.enum(["pending", "failed", "expired"]) }),
])
export const getNativeAppConnectAttempt = (
  app: string,
  provider: string,
  attempt: string,
  options: ConnectRequestOptions = {}
) =>
  fetchDittoAPIOrThrow(
    `${appBase(app, provider)}/connect-attempts/${encodeURIComponent(attempt)}`,
    NativeAppConnectAttemptSchema,
    { ...options, cache: "no-store" }
  )

export const connectNativeApp = (
  app: string,
  provider: string,
  options: ConnectRequestOptions & NativeAppAuthorization = {}
) => {
  const { access, connectionId, ...request } = options
  return fetchDittoAPIOrThrow(
    `${appBase(app, provider)}/connect`,
    z.object({
      authorizationUrl: z
        .string()
        .url()
        .refine((value) => {
          const url = new URL(value)
          return (
            (import.meta.env.VITE_SIMULATOR === "true" &&
              typeof window !== "undefined" &&
              url.protocol === "http:" &&
              url.origin === window.location.origin) ||
            url.protocol === "https:" ||
            (url.protocol === "http:" &&
              ["localhost", "127.0.0.1"].includes(url.hostname))
          )
        }),
      connectionId: z.string().optional(),
      attemptId: z.string().min(1).optional(),
    }),
    {
      ...request,
      method: "POST",
      body: {
        ...(access ? { access } : {}),
        ...(connectionId ? { connectionId } : {}),
      },
      credentials: "include",
    }
  )
}
export const disconnectNativeApp = (
  app: string,
  connection: NativeAppConnection
) =>
  fetchDittoAPIOrThrow(
    connectionBase(app, connection),
    z
      .object({
        success: z.literal(true).optional(),
        disconnected: z.literal(true).optional(),
        warning: z.string().optional(),
        manageUrl: z.string().optional(),
      })
      .refine((value) => value.success || value.disconnected),
    { method: "DELETE" }
  )
export const setNativeAppDefault = (
  app: string,
  connection: NativeAppConnection
) =>
  fetchDittoAPIOrThrow(
    `${connectionBase(app, connection)}/default`,
    z.object({ success: z.literal(true) }),
    { method: "PUT", body: {} }
  )
