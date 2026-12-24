import { createMemo } from "solid-js"
import { parsePRCard } from "@/api/prPanel"
import type { ContentV2 } from "@/types/memory"

type Handoff = { scope: string; panels: ContentV2[] }

// A remote row can outlive its streaming slot while the saved pair hydrates.
// Keep its viewers mounted through that empty interval. Never retain a live
// store proxy, streamed answer, or the raw tool response in the fallback.
export function createPRHandoff(
  row: {
    message: { id: string }
    actorUID?: string
    kgID?: string
    sessionId?: string
  },
  live: () => ContentV2[] | undefined,
  settled: () => ContentV2[],
  activePR: () => string | null
) {
  return createMemo<Handoff | undefined>((previous) => {
    const id = row.message.id
    if (!id.startsWith("remote-")) return
    const { actorUID, kgID, sessionId } = row
    if (!actorUID || !sessionId || sessionId !== activePR()) return
    const key = JSON.stringify([id, actorUID, kgID, sessionId])
    const parts = live()
    if (!parts)
      return previous?.scope === key && !settled().length ? previous : undefined

    const panels: ContentV2[] = []
    for (const part of parts) {
      if (part.type !== "tool_result" || !part.toolCallResponse) continue
      const { id, output } = part.toolCallResponse
      const card = parsePRCard(output)
      if (card?.kind !== "personal_pr_panel" || card.threadId !== sessionId)
        continue
      panels.push({
        type: "tool_result",
        content: "",
        toolCallResponse: { id, output: JSON.stringify(card) },
      })
    }
    return panels.length ? { scope: key, panels } : undefined
  })
}
