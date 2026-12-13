import { createHmac } from "node:crypto"

export const ENCRYPTED_AGENT_SCENARIO = "encrypted-agents-v1" as const
export const ENCRYPTED_PREVIEW_FEATURES = [
  "memory_encryption",
  "memory_private_search_index",
]

export const PREVIEW_SPECIALISTS = [
  {
    name: "Finance",
    context:
      "Synthetic finance fixture: the runway review is on Tuesday. The approved experiment budget is 4200 test credits. Verification marker: FINANCE_CEDAR_42.",
  },
  {
    name: "Life Coach",
    context:
      "Synthetic coaching fixture: protect Wednesday afternoon for recovery and schedule two focus blocks before Friday. Verification marker: COACH_WILLOW_73.",
  },
  {
    name: "Omniaura and HeyDitto",
    context:
      "Synthetic connected-app snapshot, not live company data. Omniaura Jira fixture: priority is Atlas onboarding, blocker is the demo review, decision due Thursday. HeyDitto fixture: priority is encrypted agent messaging, blocker is mobile QA, decision due Friday. Verification marker: COMPANY_ORCHID_91. Answer using this agent's supplied context; do not claim to have accessed live Jira or Slack.",
  },
] as const

/** Never send a preview bearer to production or another lane. */
export function assertEncryptedPreviewTarget(
  api: string,
  scope: string,
  uid: string,
  email: string
): void {
  const match = /^(pr|be|br)([1-9][0-9]*)$/.exec(scope)
  const url = new URL(api)
  if (
    !match ||
    url.protocol !== "https:" ||
    url.host !== `${match[1]}-${match[2]}-api.heyditto.ai` ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    uid !== `preview-${scope}-encrypted` ||
    email !== `${scope}-encrypted@preview-test.heyditto.ai`
  ) {
    throw new Error(
      "Encrypted scenario requires its own isolated preview and reserved encrypted persona"
    )
  }
}

export type EncryptedScenarioInput = {
  api: string
  scope: string
  uid: string
  email: string
  password: string
  idToken: string
  signal?: AbortSignal
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
}

export async function provisionEncryptedScenario(
  input: EncryptedScenarioInput
): Promise<{
  scenario: typeof ENCRYPTED_AGENT_SCENARIO
  agents: Record<string, string>
}> {
  assertEncryptedPreviewTarget(input.api, input.scope, input.uid, input.email)
  const fetcher = input.fetchImpl ?? fetch
  async function request(
    path: string,
    method = "GET",
    body?: unknown
  ): Promise<any> {
    const response = await fetcher(input.api + path, {
      method,
      redirect: "error",
      headers: {
        Authorization: `Bearer ${input.idToken}`,
        "Content-Type": "application/json",
        "X-Device-ID": "encrypted-preview-fixture",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: input.signal ?? AbortSignal.timeout(60_000),
    })
    // Never log vault/recovery payloads or backend bodies containing credentials.
    if (!response.ok)
      throw new Error(
        `Encrypted scenario: ${method} ${path} returned ${response.status}`
      )
    return response.json()
  }
  const passphrase = createHmac("sha256", input.password)
    .update(`preview-vault-v1:${input.scope}:${input.uid}`)
    .digest("base64url")
  let keyring = await request("/api/v5/secrets/keyring")
  if (!keyring.configured) {
    await request("/api/v5/secrets/keyring", "POST", { passphrase })
    // This synthetic fixture requires positive staging provenance, even though
    // the general-purpose keyring API also permits legacy untagged vaults.
  } else if (keyring.envTag !== "staging") {
    throw new Error("Encrypted scenario refused a foreign-environment vault")
  }
  const graphPath = `/api/v5/graphs/user_memories_${input.uid}/encryption`
  let encryption = await request(graphPath)
  if (
    !encryption.enrolled ||
    encryption.subjectTextMode !== "encrypted" ||
    encryption.embeddingMode !== "encrypted"
  ) {
    await request(graphPath + "/enable", "POST", { passphrase })
  }
  encryption = await request(graphPath)
  keyring = await request("/api/v5/secrets/keyring")
  if (
    !encryption.enrolled ||
    encryption.tier !== "standard" ||
    encryption.subjectTextMode !== "encrypted" ||
    encryption.embeddingMode !== "encrypted" ||
    !keyring.unattendedAvailable ||
    keyring.envTag !== "staging"
  ) {
    throw new Error(
      "Encrypted scenario did not confirm encrypted content, subjects, embeddings and unattended access"
    )
  }

  const directory = await request("/api/v5/chat-agents")
  const agents: Record<string, string> = { Main: "main" }
  for (const specialist of PREVIEW_SPECIALISTS) {
    let agent = directory.agents?.find(
      (row: any) => row.name === specialist.name && row.status === "active"
    )
    if (!agent) {
      const session = await request(
        `/api/v3/users/${input.uid}/sessions`,
        "POST",
        {
          title: specialist.name,
          thoughtTrainItems: [
            {
              type: "note",
              referenceId: ENCRYPTED_AGENT_SCENARIO,
              label: "Synthetic preview context",
              content: specialist.context,
            },
          ],
        }
      )
      // v3 creates a new main thread: the chat_threads agent trigger assigns
      // agent_id = id. Its response can omit agentId on the legacy path.
      agent = { id: session.agentId ?? session.id }
    }
    if (typeof agent.id !== "string" || !agent.id)
      throw new Error("Encrypted scenario agent missing")
    const detail = await request(
      `/api/v3/users/${input.uid}/sessions/${encodeURIComponent(agent.id)}`
    )
    if (detail.title !== specialist.name)
      throw new Error("Encrypted scenario agent roundtrip failed")
    const trains = await request(`/api/v4/users/${input.uid}/thought-trains`)
    const train = trains.thought_trains?.find(
      (row: any) => row.id === detail.metadata?.thought_train_id
    )
    if (!train?.items?.some((item: any) => item.content === specialist.context))
      throw new Error("Encrypted scenario specialist context roundtrip failed")
    agents[specialist.name] = agent.id
  }
  return { scenario: ENCRYPTED_AGENT_SCENARIO, agents }
}

// The backend explicitly declines provider work when the preview has no reviewed
// price. Never infer this from zero inserts or an arbitrary backend error.
export function confirmEncryptedSeed(
  seed: {
    memoriesInserted: number
    memoriesSkipped: number
    memoriesUnavailable?: string
  },
  protection: {
    enrolled?: boolean
    unencryptedMemories?: number
    memoryCount?: number
  },
  requested: number
): void {
  const unavailable =
    seed.memoriesUnavailable ===
    "Reviewed memory and embedding cost profiles are unavailable; no provider work was dispatched."
  if (
    protection.enrolled !== true ||
    protection.unencryptedMemories !== 0 ||
    !Number.isSafeInteger(protection.memoryCount) ||
    (protection.memoryCount ?? -1) < (unavailable ? 0 : requested)
  )
    throw new Error("Encrypted scenario memories are not fully protected")
  const counts = [seed.memoriesInserted, seed.memoriesSkipped]
  if (
    (seed.memoriesUnavailable !== undefined && !unavailable) ||
    !counts.every((n) => Number.isSafeInteger(n) && n >= 0) ||
    seed.memoriesInserted + seed.memoriesSkipped !==
      (unavailable ? 0 : requested)
  )
    throw new Error("Encrypted scenario did not confirm all seeded memories")
}
