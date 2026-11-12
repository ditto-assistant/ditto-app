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

/** Everything serialized into HTML must be safe for the person viewing it. */
export interface AuthPageData {
  path: string
  returnTo: string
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
    agents: ChatAgent[]
    features: FeaturesResponse | null
    contextFailed: boolean
    agentsFailed: boolean
  }
  appConsent?: ConsentRequest | null
  result?: {
    kind: "approved" | "declined" | "link-incomplete"
    redirectURL?: string
    failedAccounts?: string[]
  }
}
