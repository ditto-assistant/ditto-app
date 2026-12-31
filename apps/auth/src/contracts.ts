import type { ConsentRequest } from "@/api/appGrants"
import type { ChatAgent } from "@/api/chatAgents"
import type { FeaturesResponse } from "@/api/features"
import type { ConsentContext, ConsentProfile } from "@/api/oauth"

export interface AuthAccount {
  userID: string
  email: string
  displayName?: string
  photoURL?: string
  emailVerified: boolean
  canAccess?: boolean
  active: boolean
}

export interface AuthSession {
  userID: string
  email: string
  emailVerified: boolean
  canAccess: boolean
  accounts: AuthAccount[]
}

export interface AuthPublicError {
  message: string
  referenceId?: string
}

/** Public browser configuration only. No token or server credential belongs here. */
export interface AuthFirebaseConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

/**
 * The Terms + AI processing step, shown when the backend refused a decision
 * because the account has not agreed to both yet (`consent_required`,
 * DITTO-2792). Agreeing records consent and retries that same decision.
 */
export interface AuthConsentStep {
  /** Records consent, then makes the original decision again. */
  action:
    | "/auth/oauth/accept-terms"
    | "/auth/consent/accept-terms"
    | "/auth/device/accept-terms"
  /** The current Terms, or null when they could not be loaded. */
  terms: { id: number; content: string } | null
  /** A first acceptance, which may also choose signup emails. */
  firstAcceptance: boolean
  /** The original decision's own form fields, posted again unchanged. */
  replay: Array<[string, string]>
}

export type AuthLoginContext =
  | { kind: "company_invite"; companyName: string }
  | { kind: "mcp_link" }
  | { kind: "cli_connect"; label: string }
  | { kind: "template_docs_notion" }
  | { kind: "signup" }
  | { kind: "app_signin" }

/** Blast radius of a CLI scope, used to distinguish sensitive actions in the UI. */
export type AuthDevicePermissionRisk = "standard" | "sensitive" | "high"

/** One extra permission a CLI sign-in asks for (for example `files:trash`). */
export interface AuthDevicePermission {
  id: string
  group?: string
  groupTitle?: string
  title: string
  description: string
  risk?: AuthDevicePermissionRisk
}

/** What the backend stored when the CLI requested the device code. */
export interface AuthDeviceContext {
  userCode: string
  status: "pending" | "approved" | "denied" | "expired"
  intent: string
  client: string
  clientVersion: string
  hostname: string
  clientUnverified: boolean
  networkMismatch: boolean
  permissions: AuthDevicePermission[]
  /** Basic permissions every sign-in gets that the CLI did not ask for by name. */
  alsoGranted?: AuthDevicePermission[]
}

/**
 * The heyditto CLI device sign-in (`heyditto login`, DITTO-3976). Only the
 * CLI intents (`login`, `keys`) approve here; the others stay in the app.
 */
export interface AuthDevicePage {
  /** The normalized code from the link, or "" when the link had none. */
  userCode: string
  context: AuthDeviceContext | null
  /** Why `context` is missing, or "ok". */
  lookup: "ok" | "invalid" | "not_found" | "unavailable"
  /** The decision this page just made. */
  outcome?: "approved" | "cancelled"
}

/** Everything serialized into HTML must be safe for the person viewing it. */
export interface AuthPageData {
  path: string
  returnTo: string
  /** Validated relative path on appURL to return to after app sign-in. */
  appReturn?: string
  /** Contextual sign-in copy derived from appReturn or /signup. */
  loginContext?: AuthLoginContext
  csrfToken: string
  session: AuthSession | null
  error: AuthPublicError | null
  microsoftEnabled: boolean
  appURL: string
  /** Public API origin selected by this auth deployment, never by query parameters. */
  apiURL?: string
  oauth?: {
    params: Record<string, string>
    profile: ConsentProfile | null
    context: ConsentContext | null
    /**
     * The consent context read for its chat apps alone (DITTO-2804), for any
     * MCP connector including a client-metadata URL, whose `context` stays
     * null.
     */
    chatContext?: ConsentContext | null
    agents: ChatAgent[]
    features: FeaturesResponse | null
    contextFailed: boolean
    agentsFailed: boolean
  }
  appConsent?: ConsentRequest | null
  consentStep?: AuthConsentStep
  desktopSignIn?: {
    port: number
    state: string
    pairingCode: string
  }
  device?: AuthDevicePage
  desktopHandoff?: {
    port: number
    state: string
    customToken: string
  }
  result?: {
    kind: "approved" | "declined" | "link-incomplete"
    redirectURL?: string
    failedAccounts?: string[]
    /** Linked accounts not added because they have not agreed to the Terms. */
    consentAccounts?: string[]
  }
}
