import type { ActiveGraphState } from "@/hooks/useActiveGraph"
import { getKGGraph, type GraphNode } from "@/api/kg"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { z } from "zod"

export function readerSpace(graph: ActiveGraphState) {
  return graph.ready &&
    graph.status === "resolved" &&
    graph.role === "viewer" &&
    !graph.canWrite &&
    !graph.canChat &&
    !graph.isStudent &&
    graph.kgID &&
    graph.kgID !== "main"
    ? graph.kgID
    : null
}
export interface Turn {
  question: string
  answer: string
  sources: GraphNode[]
}
export interface Scope {
  uid: string
  kg: string
  signal: AbortSignal
}
export async function loadGraph({ uid, kg, signal }: Scope) {
  const result = await getKGGraph({ kg, limit: 120, reader: { uid, signal } })
  if (result.err) throw result.err
  return result.ok
}

export function sourcesFor(
  nodes: GraphNode[],
  question: string,
  previous?: Turn,
  selected?: string
) {
  const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu))]
  return nodes
    .map((node) => {
      const title = node.title.toLowerCase(),
        description = node.description.toLowerCase()
      const weight = terms.reduce(
        (sum, term) =>
          sum + (title.includes(term) ? 5 : description.includes(term) ? 1 : 0),
        0
      )
      return {
        node,
        score:
          weight +
          (selected === node.id ? 100 : 0) +
          (previous?.sources.some((s) => s.id === node.id) ? 0.5 : 0),
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((item) => item.node)
}

const completion = z.object({
  choices: z
    .array(
      z.object({ message: z.object({ content: z.string().trim().min(1) }) })
    )
    .min(1),
})
export async function ask(
  scope: Scope,
  question: string,
  focus: string,
  history: Turn[],
  selected?: string
): Promise<Turn> {
  // Obtain current, viewer-filtered subjects again for every turn.
  const graph = await loadGraph(scope)
  const sources = sourcesFor(graph.nodes, question, history.at(-1), selected)
  if (!sources.length) throw new Error("No sources")
  const reply = await fetchDittoAPIOrThrow(
    (uid) =>
      `/api/v5/users/${uid}/space-reader?kg=${encodeURIComponent(scope.kg)}`,
    completion,
    {
      expectedUserID: scope.uid,
      signal: scope.signal,
      method: "POST",
      cache: "no-store",
      body: {
        question,
        focus,
        history: history.slice(-4).map((turn) => ({
          question: turn.question,
          answer: turn.answer.slice(0, 1100),
        })),
        sources: sources.map(
          (node, index) =>
            `[${index + 1}] ${node.title.slice(0, 180)}\n${node.description.slice(0, 900)}`
        ),
      },
    }
  )
  return { question, answer: reply.choices[0].message.content, sources }
}
