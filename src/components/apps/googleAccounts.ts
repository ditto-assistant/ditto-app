import type { GoogleAccount } from "@/api/apps"
import type { ComposioApp, ComposioConnection } from "@/api/composio"
import {
  GOOGLE_PRODUCTS,
  GOOGLE_SUPER_SLUG,
  type OlderGoogleConnection,
} from "@/lib/googleProductMentions"

/** Ditto's first Google connection, as `GET /google/status` reports it. */
export interface FirstGoogleConnection {
  accounts: readonly GoogleAccount[]
  services?: OlderGoogleConnection
}

/** One Google account and every way it is connected. */
export interface GoogleAccountGroup {
  /** The lowercase email, or "" for connections that don't say whose they are. */
  key: string
  connection: ComposioConnection
  isDefault: boolean
  /** The one sign-in covers this account. */
  oneSignIn: boolean
  /** Product slugs Ditto can reach in this account, each once. */
  products: string[]
  /** Products connected on their own. */
  separate: string[]
  /** Ditto's first Google connection reaches this account too. */
  first: boolean
}

const emailOf = (connection: ComposioConnection) =>
  [connection.identity?.email, connection.alias, connection.label]
    .find((value) => value?.includes("@"))
    ?.trim()
    .toLowerCase() ?? ""

/**
 * The person's Google accounts, however each is connected: through the one
 * sign-in, product by product, or through Ditto's first Google connection. An
 * account with all three is here once. Accounts of the one sign-in come first.
 */
export function groupGoogleAccounts(
  apps: readonly ComposioApp[],
  first?: FirstGoogleConnection
): GoogleAccountGroup[] {
  const groups = new Map<string, GoogleAccountGroup>()
  const groupOf = (key: string, connection: ComposioConnection) => {
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        connection,
        isDefault: false,
        oneSignIn: false,
        products: [],
        separate: [],
        first: false,
      }
      groups.set(key, group)
    }
    return group
  }
  const active = (app: ComposioApp) =>
    app.connections.filter((connection) => connection.status === "ACTIVE")

  const signIns = apps
    .filter((app) => app.slug === GOOGLE_SUPER_SLUG)
    .flatMap(active)
  for (const connection of signIns) {
    const group = groupOf(emailOf(connection), connection)
    group.oneSignIn = true
    group.isDefault ||= signIns.length > 1 && !!connection.isDefault
    group.products = GOOGLE_PRODUCTS.map((product) => product.slug)
  }
  for (const app of apps) {
    if (app.slug === GOOGLE_SUPER_SLUG) continue
    for (const connection of active(app)) {
      const group = groupOf(emailOf(connection), connection)
      if (!group.products.includes(app.slug)) group.products.push(app.slug)
      if (!group.separate.includes(app.slug)) group.separate.push(app.slug)
    }
  }
  for (const account of first?.accounts ?? []) {
    const group = groupOf(account.email.trim().toLowerCase(), {
      id: account.id,
      status: "ACTIVE",
      alias: account.nickname,
      identity: {
        email: account.email,
        name: `${account.givenName} ${account.familyName}`.trim(),
      },
    })
    group.first = true
    for (const { slug, olderSwitch } of GOOGLE_PRODUCTS)
      if (
        olderSwitch &&
        first?.services?.[olderSwitch] &&
        !group.products.includes(slug)
      )
        group.products.push(slug)
  }
  return [...groups.values()]
}
