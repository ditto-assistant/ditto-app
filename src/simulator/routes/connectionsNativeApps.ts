import type { NativeApp } from "@/api/nativeApps"
import { failure, route, type SimulatorRoute } from "./router"

// Explicit fixture opt-in for native-app UI review. This never contacts a
// provider or proves OAuth. Production uses only authenticated backend state.
let accounts: NativeApp["connections"] | undefined
const attempts = new Map<
  string,
  { expiresAt: number; connectionId?: string; failed?: boolean }
>()
const mode = () =>
  typeof window === "undefined"
    ? ""
    : (new URLSearchParams(window.location.search).get("nativeState") ?? "")
const connections = () =>
  accounts ??
  ([
    "connected",
    "paused",
    "write-upgrade",
    "write-denied",
    "write-waiting",
    "write-paused",
    "write-unknown",
  ].includes(mode())
    ? [
        {
          id: "synthetic-a",
          provider: "teamsnap-native",
          label: "Pilot account",
          status: "connected" as const,
          identity: { email: "pilot@example.com" },
          isDefault: true,
          ...(mode().startsWith("write-") && mode() !== "write-unknown"
            ? { access: "read" as const, canEnableEditing: true }
            : {}),
        },
        {
          id: "synthetic-b",
          provider: "teamsnap-native",
          label: "Second pilot account",
          status: "connected" as const,
          identity: { email: "second@example.com" },
          isDefault: false,
          ...(mode().startsWith("write-") && mode() !== "write-unknown"
            ? { access: "read" as const, canEnableEditing: true }
            : {}),
        },
      ]
    : [])

const fixture = (): NativeApp => ({
  id: "teamsnap",
  name: "TeamSnap Classic",
  description:
    "Read your TeamSnap Classic schedules, rosters and team discussions.",
  source: "ditto",
  version: "1",
  enabled: !["paused", "write-paused"].includes(mode()),
  iconUrl: "",
  categories: ["Sports"],
  connectionStatus: ["paused", "write-paused"].includes(mode())
    ? "needs_attention"
    : connections().length
      ? "connected"
      : "available",
  statusUnavailable: false,
  providers: [
    {
      id: "teamsnap-native",
      authModel: "user_oauth",
      canConnect: !["paused", "write-paused"].includes(mode()),
      ...(mode().startsWith("write-")
        ? { supportedAccess: ["read" as const, "read_write" as const] }
        : {}),
    },
  ],
  connections: connections(),
  capabilities: [
    {
      name: "teamsnap__list_events",
      appId: "teamsnap",
      enabled: connections().length > 0 && mode() !== "paused",
      requiresApproval: false,
      surfaces: ["chat", "inference_endpoint"],
    },
  ],
})

export const nativeAppRoutes: SimulatorRoute[] = [
  route("GET", "/api/v5/connected-apps", () =>
    mode() === "error"
      ? failure(503, "Connections unavailable")
      : { apps: mode() ? [fixture()] : [] }
  ),
  route(
    "POST",
    "/api/v5/connected-apps/:app/providers/:provider/connect",
    ({ params, body }) => {
      if (
        params.app !== "teamsnap" ||
        params.provider !== "teamsnap-native" ||
        ["paused", "write-paused"].includes(mode())
      )
        return failure(404, "App unavailable")
      if (
        body.access !== undefined &&
        body.access !== "read" &&
        body.access !== "read_write"
      )
        return failure(400, "Invalid access")
      const target =
        typeof body.connectionId === "string" ? body.connectionId : undefined
      if (target && !connections().some((account) => account.id === target))
        return failure(404, "Account unavailable")
      const access = body.access === "read_write" ? "read_write" : "read"
      if (access === "read_write" && !mode().startsWith("write-"))
        return failure(400, "Editing unavailable")
      const attemptId = crypto.randomUUID()
      attempts.set(attemptId, { expiresAt: Date.now() + 600_000 })
      // Retain a brief expired response even when polling has already stopped.
      window.setTimeout(() => attempts.delete(attemptId), 660_000)
      window.setTimeout(
        () => {
          const attempt = attempts.get(attemptId)
          if (!attempt) return
          if (
            ["write-denied", "write-initial-denied"].includes(mode()) ||
            (target && !connections().some((account) => account.id === target))
          ) {
            attempt.failed = true
            return
          }
          if (target) {
            accounts = connections().map((account) =>
              account.id === target
                ? { ...account, access, canEnableEditing: access === "read" }
                : account
            )
            attempt.connectionId = target
            return
          }
          let id = "synthetic-new"
          while (connections().some((account) => account.id === id))
            id += "-next"
          attempts.get(attemptId)!.connectionId = id
          accounts = [
            ...connections(),
            {
              id,
              provider: "teamsnap-native",
              label: "Connected pilot account",
              status: "connected",
              identity: { email: "new@example.com" },
              isDefault: connections().length === 0,
              access,
              canEnableEditing:
                access === "read" && mode().startsWith("write-"),
            },
          ]
        },
        ["waiting", "write-waiting", "write-initial-waiting"].includes(mode())
          ? 180_000
          : 800
      )
      return {
        attemptId,
        authorizationUrl: `${window.location.origin}/settings/apps?native_connection=complete&native_app=teamsnap&native_access=${access}`,
      }
    }
  ),
  route(
    "GET",
    "/api/v5/connected-apps/:app/providers/:provider/connect-attempts/:attempt",
    ({ params }) => {
      const attempt = attempts.get(params.attempt)
      if (
        params.app !== "teamsnap" ||
        params.provider !== "teamsnap-native" ||
        !attempt
      )
        return failure(404, "Connection attempt unavailable")
      if (attempt.expiresAt <= Date.now()) return { status: "expired" }
      if (attempt.failed) return { status: "failed" }
      if (!attempt.connectionId) return { status: "pending" }
      return connections().some(
        (account) => account.id === attempt.connectionId
      )
        ? { status: "connected", connectionId: attempt.connectionId }
        : { status: "failed" }
    }
  ),
  route(
    "DELETE",
    "/api/v5/connected-apps/:app/providers/:provider/connections/:id",
    ({ params }) => {
      accounts = connections().filter((account) => account.id !== params.id)
      return { success: true }
    }
  ),
  route(
    "PUT",
    "/api/v5/connected-apps/:app/providers/:provider/connections/:id/default",
    ({ params }) => {
      if (
        mode() === "paused" ||
        !connections().some((account) => account.id === params.id)
      )
        return failure(404, "Connection unavailable")
      accounts = connections().map((account) => ({
        ...account,
        isDefault: account.id === params.id,
      }))
      return { success: true }
    }
  ),
]
