import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  deliver,
  type Delivery,
  recipientKey,
  verifyRecipient,
} from "./profileAgents"
import {
  encodeProfile,
  type Kind,
  profileSource,
  readProfile,
} from "./profiles"
import type { openSecretSession } from "./secrets"

export type VaultSession = Awaited<ReturnType<typeof openSecretSession>>
const part = z.object({
  type: z.string(),
  content: z.string().nullish(),
  truncated: z.unknown().optional(),
  deferred: z.unknown().optional(),
})
const turn = z.object({
  authorUID: z.string().optional(),
  sessionID: z.string().optional(),
  agentSaved: z.boolean(),
  input: z.array(part).nullish(),
  output: z.array(part).nullish(),
})
const page = z.object({ items: z.array(turn).nullish() })
function complete(p: z.infer<typeof part>) {
  return (
    (p.type === "text" || p.type === "text/markdown") &&
    !p.truncated &&
    !p.deferred
  )
}
// Never apply the latest chat response by position. Match the complete,
// one-time prompt inside the same authenticated personal conversation.
export function matchingAnswer(
  rows: z.infer<typeof turn>[],
  request: { uid: string; thread: string; prompt: string }
) {
  for (const row of rows) {
    if (
      row.agentSaved ||
      (row.authorUID && row.authorUID !== request.uid) ||
      (row.sessionID || "main") !== request.thread
    )
      continue
    if (
      row.input?.length !== 1 ||
      !complete(row.input[0]) ||
      row.input[0].content !== request.prompt
    )
      continue
    if (row.output?.length === 1 && complete(row.output[0]))
      return row.output[0].content || undefined
  }
}
const patch = z
  .array(
    z
      .object({
        label: z.string().trim().min(1).max(80),
        value: z.string().refine((v) => !!v.trim()),
      })
      .strict()
  )
  .min(1)
  .max(32)
export function applyChanges(
  answer: string,
  labels: string[],
  key: string,
  raw?: string
) {
  const profile = raw ? readProfile(raw) : { fields: [], agents: [key] }
  if (!profile.agents.includes(key) || answer.length > 16000)
    throw new Error("Invalid request")
  const changes = patch.parse(
    JSON.parse(
      answer.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")
    )
  )
  const seen = new Set<string>()
  const fields = [...profile.fields]
  for (const field of changes) {
    if (!labels.includes(field.label) || seen.has(field.label))
      throw new Error("Unexpected field")
    seen.add(field.label)
    const index = fields.findIndex((f) => f.label === field.label)
    if (index < 0) fields.push(field)
    else fields[index] = field
  }
  const result = encodeProfile({ fields, agents: profile.agents })
  if (!result) throw new Error("Invalid item")
  return result
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const cancel = () => {
      clearTimeout(timer)
      reject(new Error("Closed"))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel)
      resolve()
    }, 2000)
    signal.addEventListener("abort", cancel, { once: true })
  })
}

export async function writeFromChat(
  input: Delivery & {
    session: VaultSession
    task: string
    labels: string[]
    name: string
    kind: Kind
    existing?: { id: string; raw: string }
  }
) {
  const { uid, agent, signal, labels, existing, session } = input
  const key = recipientKey(agent)
  if (
    !labels.length ||
    !input.task.trim() ||
    !input.name.trim() ||
    (existing && !readProfile(existing.raw).agents.includes(key))
  )
    throw new Error("Invalid request")
  const prompt = [
    input.task.trim(),
    "Vault request " +
      input.clientMessageID +
      ". Extract only the requested details from this conversation. No tools or external actions. Return only a JSON array of objects with string keys label and value. Omit unknowns. Do not claim a save. Allowed labels: " +
      JSON.stringify(labels),
  ].join("\n")
  const current = () => input.current() && !signal.aborted
  await deliver(
    input,
    prompt,
    async () =>
      !existing || (await session.reveal(existing.id)) === existing.raw
  )
  const params = new URLSearchParams({
    limit: "5",
    session_id: agent.thread,
    graph: "user_memories_" + uid,
  })
  for (let attempt = 0; attempt < 45 && current(); attempt++) {
    await pause(signal)
    if (!current()) break
    const result = await fetchDittoAPIOrThrow(
      "/api/v5/users/" + encodeURIComponent(uid) + "/conversations?" + params,
      page,
      { expectedUserID: uid, signal, cache: "no-store" }
    )
    const answer = matchingAnswer(result.items ?? [], {
      uid,
      thread: agent.thread,
      prompt,
    })
    if (!answer) continue
    const raw = applyChanges(answer, labels, key, existing?.raw)
    await verifyRecipient(input)
    if (!current()) break
    const id = await session.save(
      input.name.trim(),
      raw,
      existing?.id,
      existing ? undefined : profileSource(input.kind),
      existing?.raw
    )
    if ((await session.reveal(id)) !== raw) throw new Error("Unverified")
    return id
  }
  throw new Error("No matching answer")
}
