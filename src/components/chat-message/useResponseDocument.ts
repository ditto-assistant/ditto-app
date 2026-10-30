import { createMemo, createSignal, onCleanup } from "solid-js"
import type { CreateAgentArtifactInput } from "@/api/agentArtifacts"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useCreateAgentArtifact } from "@/hooks/useAgentArtifacts"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useAuth } from "@/hooks/useAuth"

export interface ResponseDocumentSource {
  markdown?: string
  pairID: string
  kgID?: string
  isOptimistic?: boolean
}

// These IDs are local placeholders, not durable conversation provenance.
export const isSavedResponsePair = (pairID: string): boolean =>
  !!pairID.trim() &&
  !/^(pending|optimistic|temporary|temp|local|remote|genui)[-:]/i.test(pairID)

export function responseDocumentTitle(markdown: string): string {
  const heading = markdown.match(/^#{1,6}\s+(.+?)\s*#*\s*$/m)?.[1]
  const firstLine =
    heading ?? markdown.split("\n").find((line) => line.trim()) ?? ""
  return (
    firstLine
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/^[-*>\s]+/, "")
      .trim()
      .slice(0, 90) || "Saved response"
  )
}

/** Full response Markdown only; never include the tool/activity trace. */
export function responseDocumentInput(
  source: ResponseDocumentSource & { kgID: string; markdown: string },
  uniqueID: string
): CreateAgentArtifactInput {
  return {
    // The row does not carry an authoritative producing-agent namespace.
    // Save a new document in main's Files namespace within the source graph.
    agentId: "main",
    kg: source.kgID,
    title: responseDocumentTitle(source.markdown),
    path: `response-${uniqueID}.md`,
    artifactType: "markdown",
    fileType: "md",
    contentType: "text/markdown",
    content: source.markdown,
    metadata: {
      origin: "chat-response",
      sourceKgID: source.kgID,
      ...(isSavedResponsePair(source.pairID)
        ? { originPairID: source.pairID }
        : {}),
    },
  }
}

interface SavedResponseDocument {
  id: string
  agentId: string
  pairID: string
  kgID: string
  actorUID: string
}

export function useResponseDocument(source: () => ResponseDocumentSource) {
  const { user } = useAuth()
  const graph = useActiveGraphState()
  const createArtifact = useCreateAgentArtifact()
  const { viewArtifact } = useArtifactViewer()
  const [pending, setPending] = createSignal(false)
  const [saved, setSaved] = createSignal<SavedResponseDocument | null>(null)
  const [error, setError] = createSignal(false)
  let saving = false
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const canSave = createMemo(() => {
    const current = source()
    const active = graph()
    return (
      !!user()?.uid &&
      !!current.markdown?.trim() &&
      !current.isOptimistic &&
      isSavedResponsePair(current.pairID) &&
      current.kgID !== undefined &&
      active.ready &&
      active.canWrite &&
      active.kgID === current.kgID
    )
  })
  const sameScope = (document: SavedResponseDocument): boolean =>
    !disposed &&
    user()?.uid === document.actorUID &&
    source().pairID === document.pairID &&
    source().kgID === document.kgID &&
    graph().ready &&
    graph().kgID === document.kgID
  const savedHere = createMemo(() => {
    const document = saved()
    return document && sameScope(document) ? document : null
  })
  const open = (): void => {
    const document = savedHere()
    if (document) viewArtifact(document.id, document.agentId)
  }
  const save = async (): Promise<void> => {
    if (!canSave() || saving || pending() || savedHere()) return
    saving = true
    const current = source()
    // Freeze every write destination and the body before awaiting anything.
    const snapshot = {
      actorUID: user()!.uid,
      pairID: current.pairID,
      kgID: current.kgID!,
      markdown: current.markdown!,
    }
    setPending(true)
    setError(false)
    try {
      const artifact = await createArtifact.mutate({
        ...responseDocumentInput(snapshot, crypto.randomUUID()),
        suppressErrorToast: true,
      })
      if (
        sameScope({ ...snapshot, id: artifact.id, agentId: artifact.agentId })
      ) {
        setSaved({ ...snapshot, id: artifact.id, agentId: artifact.agentId })
      }
    } catch {
      if (sameScope({ ...snapshot, id: "", agentId: "main" })) setError(true)
    } finally {
      saving = false
      if (!disposed) setPending(false)
    }
  }
  return { canSave, pending, saved: savedHere, error, save, open }
}
