import type { CreateAgentJobPayload } from "@/api/agentJobs"
import type { PromptContextMention } from "@/api/LLM"
import { harnessNeedsKey } from "@/lib/harness"
import { NO_REPO_KEY, repoRefFromUrl } from "./codeTasks"

/**
 * The repositories a new code task works in: the composer's workspace, then
 * any repository @mentioned in the prompt, each once (owner/name compared
 * case-insensitively), as GitHub URLs.
 */
export function codeTaskRepos(
  workspace: readonly string[],
  mentions: readonly PromptContextMention[]
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const add = (raw: string) => {
    const ref = repoRefFromUrl(raw)
    if (ref.key === NO_REPO_KEY || seen.has(ref.key)) return
    seen.add(ref.key)
    out.push(ref.url)
  }
  for (const repo of workspace) add(repo)
  for (const mention of mentions) {
    if (mention.type === "github_repo") add(mention.id)
  }
  return out
}

/**
 * The launch request for a code task started from the composer.
 *
 * `repoUrls` and `contextMentions` are the structured form. Backends that
 * predate multi-repository tasks read only `repoUrl` and find further
 * repositories in the prompt text, so with more than one repository the
 * prompt carries a final `Repositories:` line — unless `repoUrlsSupported`
 * says the backend reads `repoUrls` itself.
 */
export function buildCodeTaskPayload(input: {
  prompt: string
  contextMentions: readonly PromptContextMention[]
  workspace: readonly string[]
  /** The project picked in the workspace chip, when one was. */
  projectId?: string
  /** Optional per-task execution harness override (e.g. "claude-code", "codex"). */
  harness?: string
  /** Optional per-task coding model override (applies to the Ditto Code platform harness). */
  model?: string
  kgID: string
  repoUrlsSupported?: boolean
}): CreateAgentJobPayload {
  const repos = codeTaskRepos(input.workspace, input.contextMentions)
  // A mention that adds a repository makes this a different set than the
  // picked project's; the backend files it under the project for the set.
  const projectId =
    input.projectId && repos.length === input.workspace.length
      ? input.projectId
      : undefined
  const prompt =
    repos.length > 1 && !input.repoUrlsSupported
      ? `${input.prompt}\n\nRepositories: ${repos.join(", ")}`
      : input.prompt
  const harness = input.harness?.trim() || undefined
  // BYO harnesses run on their own provider account and ignore platform model picks.
  const model =
    !harness || !harnessNeedsKey(harness)
      ? input.model?.trim() || undefined
      : undefined
  return {
    prompt,
    billingMode: "ditto_tokens",
    repoUrl: repos[0],
    repoUrls: repos.length > 0 ? repos : undefined,
    contextMentions:
      input.contextMentions.length > 0 ? [...input.contextMentions] : undefined,
    ...(projectId ? { projectId } : {}),
    ...(harness ? { harness } : {}),
    ...(model ? { model } : {}),
    kgID: input.kgID,
  }
}
