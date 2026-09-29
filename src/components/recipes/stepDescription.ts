import { msg, type TranslateFn } from "@/i18n"

// Plain-language descriptions of workflow steps, for people who never read
// code. A script step is described by what it does (the tools it calls), not by
// its first line of JavaScript.

const TOOL_ACTIONS: Record<string, string> = {
  search_memories: msg("searches your memories"),
  fetch_memories: msg("reads memories"),
  search_subjects: msg("looks up topics"),
  save_memory: msg("saves a memory"),
  save_artifact: msg("saves a file"),
  search_web: msg("searches the web"),
  read_links: msg("reads web pages"),
  notify_me: msg("sends you a notification"),
  execute_agent_job: msg("starts a Ditto Code task"),
}

/** A tool as a short action phrase, e.g. "searches the web". */
export function toolAction(name: string, t: TranslateFn): string {
  const known = TOOL_ACTIONS[name]
  if (known) return t(known)
  // Connected-app tools look like "googledrive__download_file".
  const words = name.replace(/__/g, " ").replace(/_/g, " ").trim()
  return words.toLowerCase()
}

function sentence(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

/** A tool as a standalone label, e.g. "Reads web pages". */
export function toolActionTitle(name: string, t: TranslateFn): string {
  return sentence(toolAction(name, t))
}

/** "Searches your memories and saves a file" for a script step. */
export function scriptDescription(script: string, t: TranslateFn): string {
  const names: string[] = []
  for (const m of script.matchAll(/\btools\.([a-zA-Z0-9_]+)\s*\(/g))
    if (!names.includes(m[1])) names.push(m[1])
  if (names.length === 0) return t(msg("Prepares results for the next step"))
  const actions = names.map((n) => toolAction(n, t))
  const shown =
    actions.length <= 2
      ? actions.join(t(msg(" and ")))
      : `${actions.slice(0, 2).join(", ")}${t(msg(" and more"))}`
  return sentence(shown)
}

// Templates append a standing instruction to every AI goal; it is for the
// model, not the reader.
const UNATTENDED = /\s*This runs unattended:[\s\S]*$/
// And the answer format a suggestNextSteps step is given (recipes/nextsteps.go).
const NEXT_STEPS = /\s*Finish with your answer as JSON:[\s\S]*$/

/** The goal an AI step pursues, without instructions meant only for the model. */
export function goalDescription(goal: string): string {
  return goal.replace(NEXT_STEPS, "").replace(UNATTENDED, "").trim()
}

interface DescribableStep {
  kind: string
  goal?: string | null
  script?: string | null
}

/**
 * One plain line for a goal or script step, or "" for control steps (their
 * callers already describe routing in words).
 */
export function stepDescription(s: DescribableStep, t: TranslateFn): string {
  if (s.kind === "agentic") return goalDescription(s.goal ?? "")
  if (s.kind === "script") return scriptDescription(s.script ?? "", t)
  return ""
}
