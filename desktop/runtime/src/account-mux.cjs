// Generic multi-account multiplexer for Ditto Desktop local chat services.
// Designed so every chat app Ditto Desktop supports (Discord now, Telegram next,
// etc.) shares the same account-resolution, cache-isolation, and write-queue
// contracts without provider-specific branching in callers or agent tools.

const SERVICE_CAPABILITIES = Object.freeze({
  discord: Object.freeze({
    service: "discord",
    label: "Discord",
    // Discord ships multi-account QR login first (DITTO-3237).
    multiAccountSupported: true,
    loginMethod: "qr",
    supportsReplies: true,
  }),
  telegram: Object.freeze({
    service: "telegram",
    label: "Telegram",
    // Planned next: set true once telegram-sidecar multiplexes sessions.
    multiAccountSupported: false,
    loginMethod: "qr",
    supportsReplies: false,
  }),
  imessage: Object.freeze({
    service: "imessage",
    label: "iMessage",
    multiAccountSupported: false,
    loginMethod: "system",
    supportsReplies: false,
  }),
  slack: Object.freeze({
    service: "slack",
    label: "Slack",
    multiAccountSupported: true,
    loginMethod: "system",
    supportsReplies: false,
    readOnly: true,
  }),
  googlemessages: Object.freeze({
    service: "googlemessages",
    label: "Google Messages",
    multiAccountSupported: false,
    loginMethod: "google",
    supportsReplies: false,
  }),
  linkedin: Object.freeze({
    service: "linkedin",
    label: "LinkedIn",
    multiAccountSupported: false,
    loginMethod: "browser",
    supportsReplies: false,
  }),
})

const ACCOUNT_ID_MAX = 256
// oxlint-disable-next-line no-control-regex -- reject ASCII control characters in account IDs
const ACCOUNT_ID_PATTERN = /^[^\s\x00-\x1f/\\:]{1,256}$/

function validateAccountId(value) {
  if (value === undefined || value === null || value === "") return ""
  if (
    typeof value !== "string" ||
    value.length > ACCOUNT_ID_MAX ||
    !ACCOUNT_ID_PATTERN.test(value)
  ) {
    throw new Error("Invalid local chat account identifier.")
  }
  return value
}

function serviceCapability(service) {
  return SERVICE_CAPABILITIES[service] || null
}

function supportsMultiAccount(service) {
  return Boolean(SERVICE_CAPABILITIES[service]?.multiAccountSupported)
}

/**
 * Normalizes a sidecar/service status payload (either multi-account `accounts[]`
 * or legacy single-account `user`) into canonical account descriptors.
 * Never copies tokens or credential fields.
 */
function normalizeAccounts(service, status) {
  if (!status || typeof status !== "object") return []
  const serviceConnected = status.connected !== false
  const rawList = Array.isArray(status.accounts) ? status.accounts : null
  if (rawList) {
    if (!serviceConnected) return []
    const out = []
    const seen = new Set()
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue
      const user = item.user && typeof item.user === "object" ? item.user : {}
      const id =
        typeof item.accountId === "string" && item.accountId
          ? item.accountId
          : typeof user.id === "string"
            ? user.id
            : ""
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push({
        service,
        accountId: id,
        connected: item.connected === true,
        displayName:
          typeof user.displayName === "string" && user.displayName
            ? user.displayName
            : typeof user.handle === "string" && user.handle
              ? user.handle
              : id,
        handle: typeof user.handle === "string" ? user.handle : "",
        avatarUrl: typeof user.avatarUrl === "string" ? user.avatarUrl : "",
        detail: typeof item.detail === "string" ? item.detail : "",
      })
    }
    return out
  }
  if (status.connected && status.user && typeof status.user.id === "string" && status.user.id) {
    return [
      {
        service,
        accountId: status.user.id,
        connected: true,
        displayName:
          status.user.displayName || status.user.handle || status.user.id,
        handle: status.user.handle || "",
        avatarUrl: status.user.avatarUrl || "",
        detail: typeof status.detail === "string" ? status.detail : "",
      },
    ]
  }
  return []
}

/**
 * Resolves the target account for a read or write operation on `service`.
 *
 * Contract (DITTO-3237):
 * - When `requestedAccountId` is provided, it MUST match a connected account
 *   (no silent fallback to another account).
 * - When `requestedAccountId` is omitted and MORE THAN ONE account is connected,
 *   this ALWAYS throws — there is no implicit default account.
 * - When `requestedAccountId` is omitted and exactly ONE account is connected,
 *   returns that sole account unless `requireExplicit` is true.
 */
function resolveTargetAccount(
  service,
  requestedAccountId,
  status,
  { requireExplicit = false } = {},
) {
  const requested = validateAccountId(requestedAccountId)
  const accounts = normalizeAccounts(service, status).filter((a) => a.connected)
  const label = SERVICE_CAPABILITIES[service]?.label || service

  if (accounts.length === 0) {
    throw new Error(`No connected ${label} account. Sign in first.`)
  }

  if (requested) {
    const match = accounts.find((acct) => acct.accountId === requested)
    if (!match) {
      throw new Error(
        `This local account changed or is not connected (${requested}). Refresh before continuing.`,
      )
    }
    return match
  }

  if (accounts.length > 1) {
    const ids = accounts.map((acct) => acct.accountId).join(", ")
    throw new Error(
      `Multiple ${label} accounts are connected (${ids}). Specify accountId explicitly; there is no default account when multiple accounts are connected.`,
    )
  }

  if (requireExplicit) {
    throw new Error(`Specify accountId explicitly for ${label}.`)
  }

  return accounts[0]
}

function accountScopeKey(service, accountId = "") {
  const id = validateAccountId(accountId)
  return id ? `${service}:${id}` : `${service}:__single__`
}

class ChatAccountMultiplexer {
  constructor({ capabilities = SERVICE_CAPABILITIES } = {}) {
    this.capabilities = capabilities
  }

  capability(service) {
    return this.capabilities[service] || null
  }

  supportsMultiAccount(service) {
    return Boolean(this.capabilities[service]?.multiAccountSupported)
  }

  listConnected(service, status) {
    return normalizeAccounts(service, status).filter((acct) => acct.connected)
  }

  resolve(service, requestedAccountId, status, options) {
    return resolveTargetAccount(service, requestedAccountId, status, options)
  }

  cacheKey(service, accountId = "") {
    return accountScopeKey(service, accountId)
  }

  writeTailKey(service, accountId = "") {
    return accountScopeKey(service, accountId)
  }
}

module.exports = {
  SERVICE_CAPABILITIES,
  ChatAccountMultiplexer,
  validateAccountId,
  serviceCapability,
  supportsMultiAccount,
  normalizeAccounts,
  resolveTargetAccount,
  accountScopeKey,
}
