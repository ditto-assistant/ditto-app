/**
 * A `workflow_invalid` refusal, read for the editor.
 *
 * The backend writes the refusal for the workflow's author, but in its own
 * terms: "step 1 (Collect merged pull requests): this script calls read_links,
 * which needs approval before it runs. … List it in the step's
 * autoApproveTools …". The editor shows none of that vocabulary. A refusal
 * about approvals (the backend's script_gated_tool lint, see
 * pkg/services/recipes/scriptlint.go) becomes a question on the step itself
 * ("Step 1 needs your OK to read web pages." with Allow). A step that opens
 * web pages without asking while it can see private data (§11.5) becomes a
 * sentence in the editor's words, pointing at that step's own "Runs on its
 * own" list. Anything else is shown as written, with the step called by the
 * number the editor shows.
 *
 * The raw text is kept for "Copy details" only.
 */

export type WorkflowRefusal =
  | {
      kind: "needsApproval"
      // 1-based, as the editor numbers steps.
      step: number
      tools: string[]
    }
  | {
      // A step opens web pages without asking and can see private data
      // (backend §11.5): the fix is to ask before it reads the web there.
      kind: "webAndPrivate"
      step: number
      tools: string[]
    }
  | { kind: "other"; text: string }

/** What the editor knows about each step, to name it by its number. */
export interface RefusalStep {
  name?: string
  outputKey?: string
}

// The script_gated_tool lint, as the backend words it.
const NEEDS_APPROVAL =
  /^step (\d+)(?: \(.*?\))?: this script calls ([\w.-]+(?:, [\w.-]+)*), which needs? approval\b/i

// The web-reading-beside-private-data rule, as the backend words it.
const WEB_AND_PRIVATE =
  /^step (\d+)(?: \(.*?\))?: it opens web pages without asking \(([\w.-]+(?:, [\w.-]+)*)\)/i

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export function readWorkflowRefusal(
  message: string,
  steps: readonly RefusalStep[]
): WorkflowRefusal {
  const raw = message.trim()
  const approval = NEEDS_APPROVAL.exec(raw)
  if (approval) {
    const step = Number(approval[1])
    if (step >= 1 && step <= steps.length)
      return {
        kind: "needsApproval",
        step,
        tools: approval[2].split(", ").filter(Boolean),
      }
  }
  const web = WEB_AND_PRIVATE.exec(raw)
  if (web) {
    const step = Number(web[1])
    if (step >= 1 && step <= steps.length)
      return {
        kind: "webAndPrivate",
        step,
        tools: web[2].split(", ").filter(Boolean),
      }
  }
  let text = raw
    // "step 2 (Write the digest): …" → "Step 2: …"
    // The name may itself hold a pair of parentheses, colon and all, so the
    // match takes balanced pairs and ends at the ")" before ":".
    .replace(
      /\bstep (\d+) \((?:[^()]|\([^()]*\))*\)(?=:)/gi,
      (_, n: string) => `Step ${n}`
    )
    .replace(/\bstep (\d+) \([^)]*\)/gi, (_, n: string) => `Step ${n}`)
    .replace(/\bstep (\d+)\b/gi, (_, n: string) => `Step ${n}`)
  // A step named by its internal name or key, quoted: "merged" → Step 1.
  steps.forEach((s, i) => {
    for (const id of [s.outputKey, s.name]) {
      const name = id?.trim()
      if (!name) continue
      text = text.replace(
        new RegExp(
          `(["'\`“])${escapeRegExp(name)}\\1|“${escapeRegExp(name)}”`,
          "g"
        ),
        `Step ${i + 1}`
      )
    }
  })
  return { kind: "other", text: text.charAt(0).toUpperCase() + text.slice(1) }
}
