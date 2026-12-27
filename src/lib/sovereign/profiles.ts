import { z } from "zod"

// Distinct from legacy sources (JSON arrays or pending imports). Keep the
// v1 envelope readable by devices that only understand plain secret values.
const prefix = "profile:v1:"
export const templates = {
  Address: [
    "Full name",
    "Address line 1",
    "Address line 2",
    "City",
    "State",
    "ZIP",
    "Country",
  ],
  "Business profile": [
    "Company name",
    "Website URL",
    "First name",
    "Last name",
    "Email",
    "Phone",
    "Address line 1",
    "Address line 2",
    "City",
    "State",
    "ZIP",
    "Country",
  ],
  "Secure note": ["Note"],
  "Custom fields": [""],
}
export type Kind = keyof typeof templates
export function profileKind(source?: string) {
  if (!source?.startsWith(prefix)) return
  return (Object.keys(templates) as Kind[]).find((k) =>
    source.startsWith(prefix + k + ":")
  )
}
export function profileSource(kind: Kind) {
  return prefix + kind + ":" + crypto.randomUUID()
}
const field = z
  .object({
    label: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^\r\n\u2028\u2029]+$/),
    value: z.string().min(1).max(8192),
  })
  .strict()
export function validLabels(labels: string[]) {
  return (
    labels.length > 0 &&
    labels.length <= 32 &&
    labels.every((label) => field.shape.label.safeParse(label).success) &&
    new Set(labels.map((l) => l.trim().toLowerCase())).size === labels.length
  )
}
const schema = z
  .object({
    fields: z.array(field).min(1).max(32),
    agents: z.array(z.string().min(1)).max(100),
  })
  .strict()
  .refine(
    (p) =>
      new Set(p.fields.map((f) => f.label.toLowerCase())).size ===
      p.fields.length
  )
export type Profile = z.infer<typeof schema>
export function encodeProfile(input: Profile) {
  const parsed = schema.safeParse({
    ...input,
    fields: input.fields.filter((f) => f.value.trim()),
  })
  if (!parsed.success) return
  const value = JSON.stringify(parsed.data)
  if (value.length <= 8192) return value
}
export function readProfile(raw: string): Profile {
  return schema.parse(JSON.parse(raw))
}

// Only take visible text as a proposal. No agent-controlled identifiers,
// permissions, removals or executable content.
export function proposal(
  kind: Kind,
  text: string,
  existing: Profile["fields"]
) {
  if (!text.trim() || text.length > 8192) return
  if (kind === "Secure note") return [{ label: "Note", value: text }]
  const changes = new Map<string, Profile["fields"][number]>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*•]\s+)?([^:]{1,80}):\s*(.+)$/.exec(line)
    if (!match) continue
    const label = match[1].replaceAll("**", "").trim()
    const value = match[2].trim()
    const key = label.toLowerCase()
    if (
      !field.shape.label.safeParse(label).success ||
      !value ||
      /^(blank|n\/a)$/i.test(value)
    )
      continue
    if (
      kind !== "Custom fields" &&
      !templates[kind].some((k) => k.toLowerCase() === key)
    )
      continue
    if (changes.has(key)) return
    changes.set(key, { label, value })
  }
  if (!changes.size) return
  const result = existing
    .filter((f) => f.label.trim())
    .map((f) => {
      const key = f.label.trim().toLowerCase()
      const next = changes.get(key)
      changes.delete(key)
      return next ? { label: f.label, value: next.value } : f
    })
  result.push(...changes.values())
  if (result.length <= 32) return result
}
export function shareFields(raw: string, agent: string, selected: number[]) {
  const profile = readProfile(raw)
  if (!profile.agents.includes(agent)) throw new Error("Private item")
  const fields = profile.fields.filter((_, i) => selected.includes(i))
  if (!fields.length) throw new Error("No fields")
  return JSON.stringify(fields)
}

export class ProfileConflict extends Error {}
