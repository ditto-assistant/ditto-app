/**
 * Idempotently seed a test conversational Ditto for the canonical staging QA
 * identity. The Firebase identity and plan/V2 grant are provisioned first by
 * manage-preview-test-accounts.ts. No GitHub credential is created here.
 */
import { deriveAccounts } from "./preview-test-accounts"

const apiURL = "https://staging-api.heyditto.ai"
const firebaseSignInURL =
  "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword"
const scope = "staging-v2-code"
const agentName = "Staging Code QA"
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
const apiKey = process.env.FIREBASE_WEB_API_KEY
if (!secret) throw new Error("PREVIEW_TEST_ACCOUNT_SECRET is required")
if (!apiKey) throw new Error("FIREBASE_WEB_API_KEY is required")
const account = deriveAccounts(
  {
    accounts: [
      {
        handle: "qa",
        planTier: "free",
        firstName: "Staging",
        lastName: "QA",
      },
    ],
  },
  scope,
  secret
)[0]

if (
  account.uid !== "preview-staging-v2-code-qa" ||
  account.email !== "staging-v2-code-qa@preview-test.heyditto.ai"
) {
  throw new Error("staging QA identity does not match the expected scope")
}

const signIn = await fetch(
  firebaseSignInURL + "?key=" + encodeURIComponent(apiKey),
  {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Referer: "https://v2.heyditto.ai/",
    },
    body: JSON.stringify({
      email: account.email,
      password: account.password,
      returnSecureToken: true,
    }),
    signal: AbortSignal.timeout(30_000),
  }
)
if (!signIn.ok) throw new Error("staging QA sign-in failed: " + signIn.status)
const session = (await signIn.json()) as {
  idToken?: string
  localId?: string
}
if (!session.idToken || session.localId !== account.uid)
  throw new Error("staging QA sign-in returned the wrong identity")

const headers = {
  Authorization: "Bearer " + session.idToken,
  "Content-Type": "application/json",
  "X-Email": account.email,
  "X-Device-ID": "staging-v2-code-qa",
  "X-Platform": "ci",
}
const endpoint = apiURL + "/api/v5/chat-agents"
const listed = await fetch(endpoint, {
  headers,
  signal: AbortSignal.timeout(30_000),
})
if (!listed.ok)
  throw new Error("listing staging QA chat Dittos failed: " + listed.status)
const payload = (await listed.json()) as {
  agents?: { id: string; name: string; kind: string; status: string }[]
}
if (!Array.isArray(payload.agents))
  throw new Error("staging QA chat Ditto list was malformed")

let agent = payload.agents.find(
  (item) =>
    item.name === agentName && item.kind === "chat" && item.status === "active"
)
if (!agent) {
  const created = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: agentName }),
    signal: AbortSignal.timeout(30_000),
  })
  if (created.status !== 201)
    throw new Error("creating staging QA chat Ditto failed: " + created.status)
  agent = (await created.json()) as {
    id: string
    name: string
    kind: string
    status: string
  }
  if (agent.name !== agentName || agent.kind !== "chat")
    throw new Error("created staging QA chat Ditto had the wrong identity")
}

console.info("Staging QA chat Ditto ready: " + agent.id)
