import type { ComposioApp, ComposioConnection } from "@/api/composio"
import { msg, type TranslateFn } from "@/i18n"

/** Why an account can't be used, or "" when nothing is known to be wrong. */
export function connectionIssue(
  connection: Pick<ComposioConnection, "status" | "needsReconnect">,
  t: TranslateFn
): string {
  switch (connection.status) {
    case "EXPIRED":
      return t(msg("Sign-in expired."))
    case "REVOKED":
      return t(msg("Access was revoked."))
    case "INACTIVE":
      return t(msg("Connection is inactive."))
    case "FAILED":
      return t(msg("Connection failed."))
    default:
      return connection.needsReconnect ? t(msg("Sign-in was rejected.")) : ""
  }
}

/** One line for an app that needs attention: each distinct reason once. */
export function appConnectionIssue(
  app: Pick<ComposioApp, "connections">,
  t: TranslateFn
): string {
  const reasons = new Set(
    app.connections
      .map((connection) => connectionIssue(connection, t))
      .filter(Boolean)
  )
  return [...reasons].join(" ") || t(msg("This connection needs review."))
}
