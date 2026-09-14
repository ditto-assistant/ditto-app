/**
 * Mint a short-lived Google access token from a Firebase service account.
 *
 * Prints the access token to stdout. Used by CI steps that need the
 * identitytoolkit admin API (e.g. sync-firebase-auth-domains.sh) on runners
 * without gcloud. Locally, prefer `gcloud auth print-access-token`.
 *
 * Env:
 *   FIREBASE_SERVICE_ACCOUNT — service-account key JSON (required)
 *   FIREBASE_AUTH_SCOPES     — optional space-separated OAuth scopes
 *                              (defaults to identitytoolkit + cloud-platform)
 */
import { createSign } from "crypto"

interface ServiceAccount {
  client_email: string
  private_key: string
  token_uri?: string
}

const scopes =
  process.env.FIREBASE_AUTH_SCOPES ??
  "https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform"

const sa = JSON.parse(
  process.env.FIREBASE_SERVICE_ACCOUNT ?? ""
) as ServiceAccount
if (!sa.client_email || !sa.private_key) {
  console.error(
    "FIREBASE_SERVICE_ACCOUNT is missing client_email or private_key"
  )
  process.exit(1)
}

const now = Math.floor(Date.now() / 1000)
const header = Buffer.from(
  JSON.stringify({ alg: "RS256", typ: "JWT" })
).toString("base64url")
const claims = Buffer.from(
  JSON.stringify({
    iss: sa.client_email,
    sub: sa.client_email,
    aud: sa.token_uri ?? "https://oauth2.googleapis.com/token",
    scope: scopes,
    iat: now,
    exp: now + 3600,
  })
).toString("base64url")
const signer = createSign("RSA-SHA256")
signer.update(`${header}.${claims}`)
const assertion = `${header}.${claims}.${signer.sign(
  sa.private_key,
  "base64url"
)}`

const response = await fetch(
  sa.token_uri ?? "https://oauth2.googleapis.com/token",
  {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  }
)
if (!response.ok) {
  console.error(
    `service account token exchange failed: ${response.status} ${await response.text()}`
  )
  process.exit(1)
}
const json = (await response.json()) as { access_token?: string }
if (!json.access_token) {
  console.error("token response had no access_token")
  process.exit(1)
}
process.stdout.write(json.access_token)
