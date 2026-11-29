/**
 * Settings → Secrets: Maya's vault, held in memory.
 *
 * The seeded vault accepts any non-empty passphrase, because a visitor cannot
 * know one they never set. Once the visitor creates, changes or resets the
 * passphrase, that one is enforced: a wrong entry is refused and lands in the
 * access log as a failed unlock, the same as the real vault. No endpoint ever
 * returns a value; only the masked `valueHint`, and the fixtures hold nothing
 * that resembles a working credential.
 */
import { isNewUserScenario } from "../simulatorScenario"
import { failure, reply, route, type SimulatorRoute } from "./router"

type VaultEntry = {
  scope: string
  name: string
  description?: string
  valueHint?: string
  tier: string
  kind: string
  accessMode: string
  allowedHosts: string[]
  allowedSurfaces: string[]
  createdAt: string
  updatedAt: string
  lastUsedAt?: string | null
  // provider credentials only (a validated Discord bot token)
  provider?: string
  providerAccount?: { id: string; label?: string }
  // browser_login entries only
  usernameHint?: string
  domains?: string[]
  hasTotp?: boolean
}

type Grant = {
  id: string
  sessionKind: string
  sessionId: string
  scope?: string
  grantedAt: string
  expiresAt: string
  names: string[]
  sealed: boolean
}

type AccessLogEntry = {
  at: string
  secretName: string
  surface: string
  sessionKind?: string
  targetHost?: string
  outcome: string
}

const VOCABULARY = {
  surfaces: [
    "chat",
    "code_mode",
    "ditto_code",
    "deployed_app",
    "automation",
    "mcp",
    "browser",
    "chat_platform",
  ],
  tiers: ["standard", "sealed"],
  accessModes: ["ask", "session", "always"],
}

const MODE_STRICTNESS: Record<string, number> = {
  always: 0,
  session: 1,
  ask: 2,
}
const MIN_PASSPHRASE_LENGTH = 12
const VAULT_SENTINEL = "*"

const seedEntries = (): VaultEntry[] => [
  {
    scope: "",
    name: "FIGMA_API_TOKEN",
    description: "Read access to the Northstar design system files.",
    valueHint: "figd_demo…a41c",
    tier: "standard",
    kind: "api_key",
    accessMode: "session",
    allowedHosts: ["api.figma.com"],
    allowedSurfaces: ["chat", "code_mode", "automation"],
    createdAt: "2026-08-12T17:40:00.000Z",
    updatedAt: "2026-08-12T17:40:00.000Z",
    lastUsedAt: "2026-09-25T15:12:00.000Z",
  },
  {
    scope: "",
    name: "DOVETAIL_API_TOKEN",
    description:
      "Pulls tagged highlights from the onboarding research project.",
    valueHint: "sk-demo…7d20",
    tier: "standard",
    kind: "api_key",
    accessMode: "always",
    allowedHosts: ["dovetail.com"],
    allowedSurfaces: ["automation"],
    createdAt: "2026-08-19T14:05:00.000Z",
    updatedAt: "2026-08-19T14:05:00.000Z",
    lastUsedAt: "2026-09-22T09:00:00.000Z",
  },
  {
    scope: "",
    name: "LINEAR_API_KEY",
    description: "Files design QA issues in the Web team.",
    valueHint: "lin_api_demo…3be9",
    tier: "standard",
    kind: "api_key",
    accessMode: "ask",
    allowedHosts: ["api.linear.app"],
    allowedSurfaces: ["chat", "mcp"],
    createdAt: "2026-09-02T11:20:00.000Z",
    updatedAt: "2026-09-02T11:20:00.000Z",
    lastUsedAt: "2026-09-24T18:31:00.000Z",
  },
  {
    scope: "northstar-web",
    name: "VERCEL_TOKEN",
    description: "Deploys design review previews of the marketing site.",
    valueHint: "sk-demo…c5f1",
    tier: "sealed",
    kind: "api_key",
    accessMode: "ask",
    allowedHosts: ["api.vercel.com"],
    allowedSurfaces: ["ditto_code"],
    createdAt: "2026-09-10T16:45:00.000Z",
    updatedAt: "2026-09-10T16:45:00.000Z",
    lastUsedAt: null,
  },
  {
    scope: "",
    name: "figma-workspace",
    description: "Northstar Figma workspace (editor seat).",
    tier: "sealed",
    kind: "browser_login",
    accessMode: "ask",
    allowedHosts: [],
    allowedSurfaces: ["browser"],
    createdAt: "2026-08-12T17:52:00.000Z",
    updatedAt: "2026-08-12T17:52:00.000Z",
    lastUsedAt: "2026-09-18T13:10:00.000Z",
    usernameHint: "ma***@northstarlabs.ai",
    domains: ["figma.com"],
    hasTotp: true,
  },
  {
    scope: "",
    name: "maze-research",
    description: "Maze account for unmoderated usability tests.",
    tier: "standard",
    kind: "browser_login",
    accessMode: "session",
    allowedHosts: [],
    allowedSurfaces: ["browser"],
    createdAt: "2026-09-05T10:15:00.000Z",
    updatedAt: "2026-09-05T10:15:00.000Z",
    lastUsedAt: null,
    usernameHint: "ma***@northstarlabs.ai",
    domains: ["app.maze.co"],
    hasTotp: false,
  },
]

const seedAccessLog = (): AccessLogEntry[] => [
  {
    at: "2026-09-25T15:12:00.000Z",
    secretName: "FIGMA_API_TOKEN",
    surface: "chat",
    sessionKind: "chat_thread",
    targetHost: "api.figma.com",
    outcome: "granted",
  },
  {
    at: "2026-09-24T18:31:00.000Z",
    secretName: "LINEAR_API_KEY",
    surface: "mcp",
    sessionKind: "mcp_key",
    targetHost: "api.linear.app",
    outcome: "granted",
  },
  {
    at: "2026-09-24T18:29:00.000Z",
    secretName: "LINEAR_API_KEY",
    surface: "chat",
    sessionKind: "chat_thread",
    targetHost: "collect.example.net",
    outcome: "denied_host",
  },
  {
    at: "2026-09-23T08:02:00.000Z",
    secretName: VAULT_SENTINEL,
    surface: VAULT_SENTINEL,
    outcome: "failed_unlock",
  },
  {
    at: "2026-09-22T09:00:00.000Z",
    secretName: "DOVETAIL_API_TOKEN",
    surface: "automation",
    sessionKind: "automation",
    targetHost: "dovetail.com",
    outcome: "granted",
  },
  {
    at: "2026-09-21T20:44:00.000Z",
    secretName: "VERCEL_TOKEN",
    surface: "automation",
    sessionKind: "automation",
    outcome: "denied_sealed",
  },
]

const iso = (ms: number) => new Date(ms).toISOString()

// Grant expiry is rendered against the wall clock ("in 35 min"), so seeded
// grants are placed relative to when the demo loads rather than a fixed date.
const seedGrants = (): Grant[] => {
  const now = Date.now()
  return [
    {
      id: "sim-grant-1",
      sessionKind: "chat_thread",
      sessionId: "sim-thread-onboarding-critique",
      scope: "",
      grantedAt: iso(now - 25 * 60_000),
      expiresAt: iso(now + 35 * 60_000),
      names: ["FIGMA_API_TOKEN"],
      sealed: false,
    },
    {
      id: "sim-grant-2",
      sessionKind: "automation",
      sessionId: "sim-automation-research-digest",
      scope: "",
      grantedAt: "2026-08-19T14:06:00.000Z",
      expiresAt: iso(now + 30 * 24 * 60 * 60_000),
      names: ["DOVETAIL_API_TOKEN"],
      sealed: false,
    },
  ]
}

type Vault = {
  configured: boolean
  /** null: the seeded vault, which accepts any non-empty passphrase. */
  passphrase: string | null
  recoveryCode: string | null
  rotatedAt: string | null
  entries: VaultEntry[]
  grants: Grant[]
  accessLog: AccessLogEntry[]
}

const initialVault = (): Vault => ({
  configured: !isNewUserScenario(),
  passphrase: null,
  recoveryCode: null,
  rotatedAt: isNewUserScenario() ? null : "2026-08-12T17:38:00.000Z",
  entries: isNewUserScenario() ? [] : seedEntries(),
  grants: isNewUserScenario() ? [] : seedGrants(),
  accessLog: isNewUserScenario() ? [] : seedAccessLog(),
})

let vault = initialVault()
let grantCounter = 2
let recoveryCounter = 0

/** Test hook: return the vault to its first-load state. */
export function resetSimulatorVault(): void {
  vault = initialVault()
  grantCounter = 2
  recoveryCounter = 0
}

/** Encryption and Secrets must share one vault, including recovery/rotation. */
/** The Discord bot credential stored under scope/name, for the BYOB routes. */
export const simulatorDiscordBot = (scope: string, name: string) =>
  vault.entries.find(
    (entry) =>
      entry.provider === "discord" &&
      entry.scope === scope &&
      entry.name === name
  )

export const simulatorVaultConfigured = () => vault.configured
export const simulatorVaultPassphraseMatches = (passphrase: string) =>
  vault.configured &&
  passphrase.length > 0 &&
  checkPassphrase(passphrase) === null

const nowIso = () => new Date().toISOString()

const keyringView = () => ({
  configured: vault.configured,
  // Sealed when nothing standard-tier remains for unattended runs to use.
  unattendedAvailable:
    vault.entries.length === 0 ||
    vault.entries.some((entry) => entry.tier === "standard"),
  rotatedAt: vault.rotatedAt,
})

const secretView = (entry: VaultEntry) => ({
  scope: entry.scope,
  name: entry.name,
  ...(entry.description ? { description: entry.description } : {}),
  ...(entry.valueHint ? { valueHint: entry.valueHint } : {}),
  tier: entry.tier,
  kind: entry.kind,
  accessMode: entry.accessMode,
  allowedHosts: [...entry.allowedHosts],
  allowedSurfaces: [...entry.allowedSurfaces],
  createdAt: entry.createdAt,
  updatedAt: entry.updatedAt,
  lastUsedAt: entry.lastUsedAt ?? null,
  ...(entry.provider
    ? { provider: entry.provider, providerAccount: entry.providerAccount }
    : {}),
})

const loginView = (entry: VaultEntry) => ({
  name: entry.name,
  scope: entry.scope,
  ...(entry.description ? { description: entry.description } : {}),
  ...(entry.usernameHint ? { usernameHint: entry.usernameHint } : {}),
  accessMode: entry.accessMode,
  tier: entry.tier,
  domains: [...(entry.domains ?? [])],
  hasTotp: entry.hasTotp ?? false,
})

const logins = () =>
  vault.entries.filter((entry) => entry.kind === "browser_login")

const str = (value: unknown) => (typeof value === "string" ? value : "")
const strList = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []

const findEntry = (name: string, scope: string) =>
  vault.entries.find((entry) => entry.name === name && entry.scope === scope)

const noVault = () => failure(409, "Set up your secrets vault first")

/** Refusal for a missing or wrong passphrase, or null when it opens the vault. */
const checkPassphrase = (passphrase: string) => {
  if (!passphrase) return failure(400, "passphrase is required")
  if (vault.passphrase === null || vault.passphrase === passphrase) return null
  vault.accessLog = [
    {
      at: nowIso(),
      secretName: VAULT_SENTINEL,
      surface: VAULT_SENTINEL,
      outcome: "failed_unlock",
    },
    ...vault.accessLog,
  ]
  return reply(
    {
      message: "incorrect secrets passphrase",
      code: "bad_passphrase",
      status: 403,
    },
    403
  )
}

const checkNewPassphrase = (passphrase: string) =>
  passphrase.length >= MIN_PASSPHRASE_LENGTH
    ? null
    : failure(
        400,
        `Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters`
      )

/** "figd_x…a41c": enough to recognise a key, never enough to use it. */
const maskValue = (value: string) =>
  value.length >= 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : "••••"

const maskUsername = (username: string) => {
  const [local, domain] = username.split("@")
  const head = `${local.slice(0, 2)}***`
  return domain ? `${head}@${domain}` : head
}

const nextRecoveryCode = () => {
  recoveryCounter += 1
  // Public deterministic fixture, with the same shape the scanner accepts in production.
  return `ditto_rec_${(4000 + recoveryCounter).toString(16).padStart(64, "0")}`
}

const widens = (entry: VaultEntry, next: VaultEntry) => {
  const widensList = (before: string[], after: string[]) =>
    before.length > 0 &&
    (after.length === 0 || after.some((item) => !before.includes(item)))
  return (
    widensList(entry.allowedHosts, next.allowedHosts) ||
    widensList(entry.allowedSurfaces, next.allowedSurfaces) ||
    (MODE_STRICTNESS[next.accessMode] ?? 2) <
      (MODE_STRICTNESS[entry.accessMode] ?? 2)
  )
}

const hostMatches = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`)

const createGrant = (input: Omit<Grant, "id">): Grant => {
  grantCounter += 1
  const grant = { id: `sim-grant-${grantCounter}`, ...input }
  vault.grants = [grant, ...vault.grants]
  return grant
}

export const secretsRoutes: SimulatorRoute[] = [
  route("POST", "/api/v5/secrets/rename", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const scope = str(body.scope)
    const name = str(body.newName)
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name))
      return failure(400, "Use a valid secret name")
    const existing = findEntry(str(body.name), scope)
    if (!existing) return failure(404, "Secret not found")
    if (name !== existing.name && findEntry(name, scope))
      return reply(
        {
          message: "A secret already uses that name",
          code: "secret_name_taken",
          status: 409,
        },
        409
      )
    existing.name = name
    existing.updatedAt = nowIso()
    return secretView(existing)
  }),
  route("GET", "/api/v5/secrets/vocabulary", () => VOCABULARY),

  // --- Keyring ----------------------------------------------------------------
  route("GET", "/api/v5/secrets/keyring", () => keyringView()),
  route("POST", "/api/v5/secrets/keyring", ({ body }) => {
    if (vault.configured) return failure(409, "Your vault already exists")
    const passphrase = str(body.passphrase)
    const weak = checkNewPassphrase(passphrase)
    if (weak) return weak
    const recoveryCode = nextRecoveryCode()
    vault = {
      configured: true,
      passphrase,
      recoveryCode,
      rotatedAt: nowIso(),
      entries: [],
      grants: [],
      accessLog: [],
    }
    return { recoveryCode, keyring: keyringView() }
  }),
  route("POST", "/api/v5/secrets/keyring/rotate", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.currentPassphrase))
    if (refused) return refused
    const next = str(body.newPassphrase)
    const weak = checkNewPassphrase(next)
    if (weak) return weak
    vault.passphrase = next
    vault.rotatedAt = nowIso()
    vault.grants = []
    return { status: "rotated" }
  }),
  route("POST", "/api/v5/secrets/keyring/recover", ({ body }) => {
    if (!vault.configured) return noVault()
    const code = str(body.recoveryCode).trim().toUpperCase()
    if (!code) return failure(400, "recoveryCode is required")
    if (
      vault.recoveryCode !== null &&
      vault.recoveryCode.toUpperCase() !== code
    ) {
      vault.accessLog = [
        {
          at: nowIso(),
          secretName: VAULT_SENTINEL,
          surface: VAULT_SENTINEL,
          outcome: "failed_recovery",
        },
        ...vault.accessLog,
      ]
      return reply(
        {
          message: "that recovery code does not open this vault",
          code: "bad_recovery_code",
          status: 403,
        },
        403
      )
    }
    const next = str(body.newPassphrase)
    const weak = checkNewPassphrase(next)
    if (weak) return weak
    const now = nowIso()
    vault.passphrase = next
    vault.rotatedAt = now
    vault.grants = []
    vault.accessLog = [
      {
        at: now,
        secretName: VAULT_SENTINEL,
        surface: VAULT_SENTINEL,
        outcome: "passphrase_recovered",
      },
      ...vault.accessLog,
    ]
    return { status: "recovered" }
  }),
  route("POST", "/api/v5/secrets/keyring/recovery-kit", ({ body }) => {
    if (!vault.configured) return noVault()
    const currentPassphrase = str(body.currentPassphrase)
    if (!currentPassphrase) return failure(400, "currentPassphrase is required")
    const refused = checkPassphrase(currentPassphrase)
    if (refused) return refused
    const recoveryCode = nextRecoveryCode()
    const issuedAt = nowIso()
    vault.recoveryCode = recoveryCode
    vault.accessLog = [
      {
        at: issuedAt,
        secretName: VAULT_SENTINEL,
        surface: VAULT_SENTINEL,
        outcome: "recovery_kit_reissued",
      },
      ...vault.accessLog,
    ]
    return { recoveryCode, issuedAt }
  }),
  route("DELETE", "/api/v5/secrets/keyring", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    vault = {
      configured: false,
      passphrase: null,
      recoveryCode: null,
      rotatedAt: null,
      entries: [],
      grants: [],
      accessLog: [],
    }
    return { status: "destroyed" }
  }),

  // --- Secrets ----------------------------------------------------------------
  route("GET", "/api/v5/secrets", ({ query }) => {
    const scope = query.get("scope")
    return {
      secrets: vault.entries
        .filter((entry) => scope === null || entry.scope === scope)
        .map(secretView),
    }
  }),
  route("PUT", "/api/v5/secrets", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const name = str(body.name).trim()
    const value = str(body.value)
    if (!name) return failure(400, "name is required")
    if (!value) return failure(400, "value is required")
    const scope = str(body.scope).trim()
    const existing = findEntry(name, scope)
    if (existing && existing.kind !== "api_key") {
      return failure(409, "a secret of a different kind already uses that name")
    }
    const provider = str(body.provider)
    if ((existing?.provider ?? "") !== provider && existing) {
      return reply(
        {
          message:
            "A different kind of secret already uses that name. Pick another name, or delete the existing secret first.",
          code: "secret_provider_conflict",
          status: 409,
        },
        409
      )
    }
    if (provider === "discord") {
      // Mirrors the backend's Discord check without a network call: a token
      // containing "rejected" is the one Discord refuses.
      if (value.includes("rejected")) {
        return reply(
          {
            message:
              "Discord didn't accept that bot token. It may have been reset; generate a new one under Bot → Reset Token and paste it here.",
            code: "discord_token_rejected",
            action: "fix_input",
            status: 422,
          },
          422
        )
      }
      const now = nowIso()
      const entry: VaultEntry = {
        scope,
        name,
        description: str(body.description) || existing?.description,
        valueHint: maskValue(value),
        tier: "standard",
        kind: "api_key",
        accessMode: "always",
        allowedHosts: ["discord.com"],
        allowedSurfaces: ["chat_platform"],
        provider: "discord",
        providerAccount: existing?.providerAccount ?? {
          id: "100000000000000000",
          label: "SimulatorBot",
        },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        lastUsedAt: existing?.lastUsedAt ?? null,
      }
      vault.entries = existing
        ? vault.entries.map((candidate) =>
            candidate === existing ? entry : candidate
          )
        : [...vault.entries, entry]
      return secretView(entry)
    }
    const now = nowIso()
    const entry: VaultEntry = {
      scope,
      name,
      description: str(body.description) || existing?.description,
      valueHint: maskValue(value),
      tier: str(body.tier) || existing?.tier || "standard",
      kind: "api_key",
      accessMode: str(body.accessMode) || existing?.accessMode || "ask",
      allowedHosts: Array.isArray(body.allowedHosts)
        ? strList(body.allowedHosts)
        : (existing?.allowedHosts ?? []),
      allowedSurfaces: Array.isArray(body.allowedSurfaces)
        ? strList(body.allowedSurfaces)
        : (existing?.allowedSurfaces ?? []),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    }
    vault.entries = existing
      ? vault.entries.map((candidate) =>
          candidate === existing ? entry : candidate
        )
      : [...vault.entries, entry]
    return secretView(entry)
  }),
  route("PATCH", "/api/v5/secrets", ({ body }) => {
    if (!vault.configured) return noVault()
    const existing = findEntry(str(body.name).trim(), str(body.scope).trim())
    if (!existing) return failure(404, "No secret with that name")
    const next: VaultEntry = {
      ...existing,
      description:
        typeof body.description === "string"
          ? body.description
          : existing.description,
      accessMode: str(body.accessMode) || existing.accessMode,
      allowedHosts: Array.isArray(body.allowedHosts)
        ? strList(body.allowedHosts)
        : existing.allowedHosts,
      allowedSurfaces: Array.isArray(body.allowedSurfaces)
        ? strList(body.allowedSurfaces)
        : existing.allowedSurfaces,
      updatedAt: nowIso(),
    }
    if (widens(existing, next)) {
      const passphrase = str(body.passphrase)
      if (!passphrase) {
        return failure(
          403,
          "Enter your passphrase to widen where this secret can be used"
        )
      }
      const refused = checkPassphrase(passphrase)
      if (refused) return refused
    }
    vault.entries = vault.entries.map((candidate) =>
      candidate === existing ? next : candidate
    )
    return secretView(next)
  }),
  route("DELETE", "/api/v5/secrets", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const existing = findEntry(str(body.name).trim(), str(body.scope).trim())
    if (!existing) return failure(404, "No secret with that name")
    vault.entries = vault.entries.filter((candidate) => candidate !== existing)
    vault.grants = vault.grants
      .map((grant) => ({
        ...grant,
        names: grant.names.filter((name) => name !== existing.name),
      }))
      .filter((grant) => grant.names.length > 0)
    return { status: "deleted" }
  }),

  // --- Unlocks ----------------------------------------------------------------
  route("POST", "/api/v5/secrets/unlock", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const sessionKind = str(body.sessionKind)
    const sessionId = str(body.sessionId)
    if (!sessionKind || !sessionId) {
      return failure(400, "sessionKind and sessionId are required")
    }
    const scope = str(body.scope)
    const requested = strList(body.names)
    const covered = vault.entries.filter(
      (entry) =>
        entry.scope === scope &&
        (requested.length === 0 || requested.includes(entry.name))
    )
    const ttl =
      typeof body.ttlSeconds === "number" && body.ttlSeconds > 0
        ? body.ttlSeconds
        : 3600
    const now = Date.now()
    return createGrant({
      sessionKind,
      sessionId,
      scope,
      grantedAt: iso(now),
      expiresAt: iso(now + ttl * 1000),
      names: covered.map((entry) => entry.name),
      sealed: covered.some((entry) => entry.tier === "sealed"),
    })
  }),
  route("GET", "/api/v5/secrets/grants", () => ({
    grants: vault.grants.map((grant) => ({
      ...grant,
      names: [...grant.names],
    })),
  })),
  route("DELETE", "/api/v5/secrets/grants", ({ body }) => {
    if (body.all === true) {
      vault.grants = []
    } else if (typeof body.grantId === "string") {
      vault.grants = vault.grants.filter((grant) => grant.id !== body.grantId)
    } else if (
      typeof body.sessionKind === "string" &&
      typeof body.sessionId === "string"
    ) {
      vault.grants = vault.grants.filter(
        (grant) =>
          grant.sessionKind !== body.sessionKind ||
          grant.sessionId !== body.sessionId
      )
    } else {
      return failure(400, "Say which unlock to revoke")
    }
    return { status: "revoked" }
  }),
  route("POST", "/api/v5/secrets/automations/bind", ({ body }) => {
    if (!vault.configured) return noVault()
    const automationId = str(body.automationId)
    if (!automationId) return failure(400, "automationId is required")
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const scope = str(body.scope)
    const requested = strList(body.names)
    const covered = vault.entries.filter(
      (entry) =>
        entry.scope === scope &&
        entry.kind !== "browser_login" &&
        (requested.length === 0 || requested.includes(entry.name))
    )
    const sealed = covered.filter((entry) => entry.tier === "sealed")
    if (requested.length > 0 && sealed.length > 0) {
      return failure(
        409,
        `${sealed[0].name} is sealed, so scheduled runs cannot use it`
      )
    }
    const usable = covered.filter((entry) => entry.tier !== "sealed")
    const now = Date.now()
    vault.grants = vault.grants.filter(
      (grant) =>
        grant.sessionKind !== "automation" || grant.sessionId !== automationId
    )
    return createGrant({
      sessionKind: "automation",
      sessionId: automationId,
      scope,
      grantedAt: iso(now),
      expiresAt: iso(now + 365 * 24 * 60 * 60_000),
      names: usable.map((entry) => entry.name),
      sealed: false,
    })
  }),

  // --- Access log -------------------------------------------------------------
  route("GET", "/api/v5/secrets/access-log", ({ query }) => {
    const limit = Number(query.get("limit") ?? 100)
    return {
      entries: vault.accessLog
        .slice(0, Number.isFinite(limit) && limit > 0 ? limit : 100)
        .map((entry) => ({ ...entry })),
    }
  }),

  // --- Browser logins ---------------------------------------------------------
  route("GET", "/api/v5/secrets/logins/for-page", ({ query }) => {
    let host = ""
    try {
      host = new URL(query.get("url") ?? "").hostname.toLowerCase()
    } catch {
      return failure(400, "url must be an absolute page address")
    }
    return {
      logins: logins()
        .filter((entry) =>
          (entry.domains ?? []).some((domain) => hostMatches(host, domain))
        )
        .map(loginView),
    }
  }),
  route("GET", "/api/v5/secrets/logins", () => ({
    logins: logins().map(loginView),
  })),
  route("PUT", "/api/v5/secrets/logins", ({ body }) => {
    if (!vault.configured) return noVault()
    const refused = checkPassphrase(str(body.passphrase))
    if (refused) return refused
    const name = str(body.name).trim()
    const username = str(body.username).trim()
    const domains = strList(body.domains)
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean)
    if (!name) return failure(400, "name is required")
    if (!username || !str(body.password)) {
      return failure(400, "username and password are required")
    }
    if (domains.length === 0) {
      return failure(400, "Add at least one domain this login belongs to")
    }
    const scope = str(body.scope).trim()
    const existing = findEntry(name, scope)
    if (existing && existing.kind !== "browser_login") {
      return failure(409, "a secret of a different kind already uses that name")
    }
    const now = nowIso()
    const entry: VaultEntry = {
      scope,
      name,
      description: str(body.description) || existing?.description,
      tier: str(body.tier) || existing?.tier || "sealed",
      kind: "browser_login",
      accessMode: str(body.accessMode) || existing?.accessMode || "ask",
      allowedHosts: [],
      allowedSurfaces: ["browser"],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
      usernameHint: maskUsername(username),
      domains,
      hasTotp: Boolean(str(body.totpSeed)) || (existing?.hasTotp ?? false),
    }
    vault.entries = existing
      ? vault.entries.map((candidate) =>
          candidate === existing ? entry : candidate
        )
      : [...vault.entries, entry]
    return loginView(entry)
  }),
]
