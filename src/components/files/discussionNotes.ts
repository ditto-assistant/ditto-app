import type { User } from "firebase/auth"
import {
  type AgentArtifact,
  createAgentArtifact,
  listAgentArtifactsPage,
  readAgentArtifact,
  updateAgentArtifactContent,
} from "@/api/agentArtifacts"
import { getAgentArtifactShareState } from "@/api/artifactShares"

export interface DiscussionScope {
  kg: string
  fileId: string
}

export interface Discussion {
  id: string
  revision: number
  content: string
}

// One ordinary, editable document in the Space. People and agents can read
// the same conversation. No private chat history or user ids go into it.
export const discussionPath = (fileId: string) => `Discussions/${fileId}.md`
const origin = "space-file-discussion"

const matches = (file: AgentArtifact, scope: DiscussionScope) =>
  file.agentId === "main" &&
  file.kgId === scope.kg &&
  file.path === discussionPath(scope.fileId) &&
  file.artifactType === "markdown" &&
  file.metadata?.origin === origin &&
  file.metadata?.sourceArtifactId === scope.fileId

export async function readDiscussion(
  scope: DiscussionScope,
  current?: Discussion
): Promise<Discussion | undefined> {
  if (!scope.kg || !scope.fileId) throw new Error("Missing Space or file")
  const page = await listAgentArtifactsPage("main", {
    kg: scope.kg,
    path: discussionPath(scope.fileId),
    compact: true,
    pageSize: 2,
  })
  if (page.total === 0 && page.items.length === 0) return undefined
  const file = page.items[0]
  if (page.total !== 1 || !file || !matches(file, scope))
    throw new Error("Ambiguous discussion")
  if (current?.id === file.id && current.revision === file.revision)
    return current
  const result = await readAgentArtifact("main", file.id, scope.kg)
  if (
    result.artifact.id !== file.id ||
    !matches(result.artifact, scope) ||
    result.truncated ||
    result.logicalLineWrapping ||
    result.revision < 1
  )
    throw new Error("Incomplete discussion")
  return { id: file.id, revision: result.revision, content: result.content }
}

// Keep user text inert in Markdown readers too. Split long lines before
// indenting so the service's 2,000-byte line wrapper cannot undo the indent.
export function discussionEntry(
  author: string,
  revision: number,
  text: string,
  time: string
) {
  const name = author
    .replace(/[^\p{L}\p{M}\p{N} .’-]/gu, "")
    .trim()
    .slice(0, 80)
  const body = text
    .trim()
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .flatMap((line) => line.match(/.{1,450}/gsu) ?? [""])
    .map((line) => "    " + line)
    .join("\n")
  const timestamp = time.replace(/[^0-9T:.Z-]/g, "").slice(0, 32)
  return `### ${name || "Contributor"} · ${timestamp} · v${revision}\n\n${body}`
}

export async function postDiscussion(
  scope: DiscussionScope,
  user: User,
  current: Discussion | undefined,
  entry: string,
  fileTitle: string,
  canPost: () => boolean
) {
  if (!scope.kg || !scope.fileId || !canPost())
    throw new Error("Missing write access")
  if (!current) {
    return createAgentArtifact(
      {
        agentId: "main",
        kg: scope.kg,
        artifactType: "markdown",
        title: `Discussion · ${fileTitle}`,
        path: discussionPath(scope.fileId),
        metadata: { origin, sourceArtifactId: scope.fileId },
        content: entry,
      },
      { user }
    )
  }
  const target = { agentId: "main", kg: scope.kg, artifactId: current.id }
  const share = await getAgentArtifactShareState(target)
  if (share.published || !canPost() || current.revision < 1)
    throw new Error("Discussion is shared externally or no longer writable")
  // Conditional writes only. On a racing create or edit the UI reloads and
  // keeps the draft for review instead of automatically sending it again.
  return updateAgentArtifactContent(
    {
      ...target,
      baseRevision: current.revision,
      requireUnpublished: true,
      content: entry + "\n\n" + current.content,
    },
    { user }
  )
}

// A large interactive HTML file may contain a bundled runtime. Give priority
// to the document and embedded data over implementation code. Never mount it.
export function discussionPrompt(
  question: string,
  source: string,
  discussion: string,
  isHTML: boolean,
  previousAnswer: string,
  truncated = false,
  references: {
    path: string
    revision: number
    content: string
    html: boolean
    truncated: boolean
  }[] = []
) {
  const stripScripts = (source: string, isHTML: boolean) =>
    isHTML
      ? source.replace(
          /<script\b([^>]*)(?:>[\s\S]*?(?:<\/script\s*>|$)|$)/gi,
          (block, attributes: string) =>
            /application\/json/i.test(attributes) && block.includes(">")
              ? block
              : ""
        )
      : source
  // Count JSON escapes as well as UTF-8 bytes. Iterate whole code points so
  // the last character in a partial excerpt is never split.
  const excerpt = (text: string, limit: number) => {
    let end = 0
    for (const char of text) {
      const code = char.codePointAt(0)!
      if (code < 32 || (code >= 0xd800 && code <= 0xdfff)) limit -= 6
      else if (code === 34 || code === 92) limit -= 2
      else limit -= code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
      if (limit < 0) break
      end += char.length
    }
    return { text: text.slice(0, end), partial: end < text.length }
  }
  const budget = Math.floor(115_000 / (references.length + 1))
  return JSON.stringify({
    question,
    document: { ...excerpt(stripScripts(source, isHTML), budget), truncated },
    references: references.map((ref) => ({
      path: ref.path,
      revision: ref.revision,
      truncated: ref.truncated,
      ...excerpt(stripScripts(ref.content, ref.html), budget),
    })),
    latestDiscussion: excerpt(discussion, 12_000),
    previousAnswer: excerpt(previousAnswer, 8_000),
  })
}
