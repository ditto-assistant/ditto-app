import { z } from "zod"

import {
  deliver,
  type Delivery,
  draftReply,
  recipientKey,
  verifyRecipient,
} from "./profileAgents"
import {
  encodeProfile,
  type Kind,
  profileSource,
  readProfile,
  validLabels,
} from "./profiles"
import type { openSecretSession } from "./secrets"

export type VaultSession = Awaited<ReturnType<typeof openSecretSession>>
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
    const normalized = field.label.toLowerCase()
    const canonical = labels.find(
      (label) => label.trim().toLowerCase() === normalized
    )
    if (!canonical || seen.has(normalized)) throw new Error("Unexpected field")
    field.label = canonical.trim()
    seen.add(normalized)
    const index = fields.findIndex(
      (f) => f.label.toLowerCase() === field.label.toLowerCase()
    )
    if (index < 0) fields.push(field)
    else fields[index] = { ...fields[index], value: field.value }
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

export class AwaitingAnswer extends Error {}

export async function writeFromChat(
  input: Delivery & {
    session: VaultSession
    resume?: boolean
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
    !validLabels(labels) ||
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
  if (!input.resume)
    await deliver(
      input,
      prompt,
      async () =>
        !existing || (await session.reveal(existing.id)) === existing.raw
    )
  for (let attempt = 0; attempt < 45 && current(); attempt++) {
    if (!input.resume || attempt > 0) await pause(signal)
    if (!current()) break
    const answer = await draftReply(uid, agent, signal, prompt).catch(() => {
      throw new AwaitingAnswer()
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
  throw new AwaitingAnswer()
}
