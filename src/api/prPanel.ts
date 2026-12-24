import { z } from "zod"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const path = z
  .string()
  .max(1024)
  .refine(
    (value) =>
      value
        .split("/")
        .every((part) => part !== "" && part !== "." && part !== "..") &&
      !/[\\\r\n]/.test(value)
  )
const focus = z.object({
  view: z.enum(["diff", "comments", "checks", "file"]),
  headSha: sha,
  path: path.optional(),
  line: z.number().int().positive().optional(),
  side: z.enum(["base", "head"]).optional(),
  offset: z.number().int().min(0).max(299).optional(),
})
const card = z.object({
  kind: z.literal("personal_pr_panel"),
  automatic: z.boolean().optional(),
  defer: z.boolean().optional(),
  threadId: z.string().min(1).max(128),
  repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  number: z.number().int().positive(),
  baseSha: sha,
  focus,
})
const issue = z.object({
  kind: z.literal("personal_pr_file_issue"),
  threadId: z.string().min(1).max(128),
  path,
  side: z.enum(["head", "base"]),
  line: z.number().int().positive(),
  reason: z.enum([
    "size",
    "bounds",
    "format",
    "range",
    "access",
    "rate",
    "unavailable",
  ]),
})
export type PRCard = z.infer<typeof card>
export type PRIssue = z.infer<typeof issue>
export type PRView = PRCard["focus"]["view"]
const evidence = z.discriminatedUnion("kind", [card, issue])
export function parsePRCard(output: unknown) {
  if (typeof output === "string") {
    if (output.length > 512000 || !output.includes("personal_pr_")) return
    try {
      output = JSON.parse(output)
    } catch {
      return
    }
  }
  if (
    !output ||
    typeof output !== "object" ||
    !("kind" in output) ||
    !["personal_pr_panel", "personal_pr_file_issue"].includes(
      String(output.kind)
    )
  )
    return
  return evidence.safeParse(output).data
}
const file = z.object({
  filename: z.string(),
  status: z.string(),
  patch: z.string().optional(),
  patchTruncated: z.boolean(),
  patchUnavailable: z.boolean(),
  additions: z.number().default(0),
  deletions: z.number().default(0),
})
const comment = z.object({
  id: z.number(),
  author: z.string(),
  body: z.string().default(""),
  state: z.string().optional(),
  commitId: z.string().optional(),
  path: z.string().optional(),
  line: z.number().optional(),
  side: z.string().optional(),
  truncated: z.boolean().optional(),
  inReplyToId: z.number().optional(),
})
const diff = z.object({
  headSha: sha,
  baseSha: sha,
  files: z.array(file),
  nextOffset: z.number().int().positive().max(299).optional(),
  totalFiles: z.number(),
  incomplete: z.boolean(),
})
const comments = z.object({
  headSha: sha,
  reviews: z.array(comment).nullable(),
  reviewComments: z.array(comment).nullable(),
  issueComments: z.array(comment).nullable(),
  reviewsIncomplete: z.boolean(),
  reviewCommentsIncomplete: z.boolean(),
  issueCommentsIncomplete: z.boolean(),
})
const checks = z.object({
  headSha: sha,
  checkRuns: z
    .array(
      z.object({
        name: z.string(),
        status: z.string(),
        conclusion: z.string(),
        title: z.string().optional(),
        detailsUrl: z.string().optional(),
      })
    )
    .nullable(),
  statuses: z
    .array(
      z.object({
        context: z.string(),
        state: z.string(),
        description: z.string().optional(),
        targetUrl: z.string().optional(),
      })
    )
    .nullable(),
  checkRunsIncomplete: z.boolean(),
  statusesIncomplete: z.boolean(),
})
const snippet = z.object({
  revision: sha,
  path,
  startLine: z.number(),
  content: z.string(),
  truncated: z.boolean(),
})
export type PRSource = {
  threadId: string
  repository: string
  number: number
  headSha: string
  baseSha: string
}
export type PRTarget = {
  view: PRView
  offset?: number
  path?: string
  side?: "base" | "head"
  line?: number
}
export class ChangedRevision extends Error {}
export async function readPRPanel(
  uid: string,
  source: PRSource,
  target: PRTarget,
  signal: AbortSignal
) {
  const { threadId, headSha, baseSha } = source
  const params = new URLSearchParams({
    view: target.view,
    headSha,
    baseSha,
    offset: String(target.offset ?? 0),
  })
  if (target.view === "file") {
    params.set("path", path.parse(target.path))
    params.set("start", String(Math.max(1, (target.line ?? 1) - 20)))
    params.set("side", target.side ?? "head")
  }
  const res = await fetchWithDittoHeaders(
    getAPIBaseURL() +
      "/api/v2/users/" +
      encodeURIComponent(uid) +
      "/github/pull-request-conversations/" +
      encodeURIComponent(threadId) +
      "?" +
      params,
    { signal }
  )
  if (res.status === 409) throw new ChangedRevision()
  if (!res.ok) throw new Error("PR evidence unavailable")
  const raw: unknown = await res.json()
  if (target.view === "file") {
    const data = snippet.parse(raw)
    if (
      data.revision !== (target.side === "base" ? baseSha : headSha) ||
      data.path !== target.path
    )
      throw new ChangedRevision()
    return { view: "file" as const, data }
  }
  if (target.view === "diff") {
    const data = diff.parse(raw)
    if (data.headSha !== headSha || data.baseSha !== baseSha)
      throw new ChangedRevision()
    return { view: "diff" as const, data }
  }
  if (target.view === "checks") {
    const data = checks.parse(raw)
    if (data.headSha !== headSha) throw new ChangedRevision()
    return { view: "checks" as const, data }
  }
  const data = comments.parse(raw)
  if (data.headSha !== headSha) throw new ChangedRevision()
  return { view: "comments" as const, data }
}
