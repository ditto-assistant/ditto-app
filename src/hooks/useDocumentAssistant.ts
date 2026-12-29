import { useMutation } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  flush,
  onCleanup,
} from "solid-js"
import { requestDocumentAssistant } from "@/api/documentAssistant"
import { useFailedInstructions } from "@/hooks/useFailedInstructions"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  buildDocumentAssistantPrompt,
  DOCUMENT_ASSISTANT_SYSTEM_PROMPT,
  type DocumentAssistantContext,
  type DocumentAssistantMessage,
  type DocumentAssistantOutcome,
  type DocumentAssistantPendingProposal,
  type DocumentAssistantSubmission,
  type DocumentAssistantSubmitOptions,
  DocumentAssistantValidationError,
  documentAssistantValidationMessage,
  parseDocumentAssistantResponse,
} from "@/lib/documentAssistant"

interface DocumentAssistantRequest {
  context: DocumentAssistantContext
  instruction: string
  conversation: DocumentAssistantMessage[]
  pendingProposal?: DocumentAssistantPendingProposal
  signal: AbortSignal
}

/** Owns inference and review data only. The editor remains the only writer. */
export function useDocumentAssistant(options: {
  scopeKey: Accessor<string>
  captureContext: () => DocumentAssistantContext | null
}): {
  busy: Accessor<boolean>
  error: Accessor<string | null>
  failedInstruction: Accessor<string | null>
  failedInstructions: Accessor<string[]>
  failedRequestLimitReached: Accessor<boolean>
  keepFailedInstruction: (instruction: string) => void
  discardFailedInstruction: (instruction: string) => void
  messages: Accessor<DocumentAssistantMessage[]>
  result: Accessor<DocumentAssistantSubmission | null>
  submit: (
    instruction: string,
    options?: DocumentAssistantSubmitOptions
  ) => Promise<DocumentAssistantSubmission | null>
  stop: () => void
  dismissResult: () => void
  recordOutcome: (outcome: DocumentAssistantOutcome) => void
  reset: () => void
} {
  const t = useT()
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const {
    failedInstructions,
    limitReached: failedRequestLimitReached,
    keep: keepFailedInstruction,
    discard: discardFailedInstruction,
    clear: clearFailedInstructions,
  } = useFailedInstructions()
  const failedInstruction = () => failedInstructions().at(-1) ?? null
  const [messages, setMessages] = createSignal<DocumentAssistantMessage[]>([])
  const [result, setResult] = createSignal<DocumentAssistantSubmission | null>(
    null
  )
  let requestVersion = 0
  let activeController: AbortController | null = null

  const request = useMutation(() => ({
    mutationFn: async (input: DocumentAssistantRequest) => {
      const prompt = buildDocumentAssistantPrompt(
        input.context,
        input.instruction,
        input.conversation,
        input.pendingProposal
      )
      const text = await requestDocumentAssistant({
        user: input.context.user,
        systemPrompt: DOCUMENT_ASSISTANT_SYSTEM_PROMPT,
        prompt,
        signal: input.signal,
        json: true,
      })
      return parseDocumentAssistantResponse(text, input.context.snapshot)
    },
    retry: false,
    // Do not retain full document snapshots in the mutation cache.
    gcTime: 0,
    // Offline, fail at once and say so instead of waiting for a connection.
    networkMode: "always" as const,
  }))

  const stop = () => {
    requestVersion += 1
    activeController?.abort()
    activeController = null
    setBusy(false)
    request.reset()
  }

  const reset = () => {
    stop()
    setResult(null)
    setMessages([])
    setError(null)
    clearFailedInstructions()
  }

  createEffect(options.scopeKey, (_scope, previous) => {
    if (previous !== undefined) reset()
  })
  onCleanup(stop)

  const submit = async (
    rawInstruction: string,
    submitOptions: DocumentAssistantSubmitOptions = {}
  ): Promise<DocumentAssistantSubmission | null> => {
    if (busy()) return null
    const instruction = rawInstruction.trim()
    if (!instruction) return null
    if (
      failedRequestLimitReached() &&
      !failedInstructions().includes(instruction)
    ) {
      setError(
        t(msg("Retry or discard a failed request before sending another."))
      )
      return null
    }
    if (instruction.length > 4_000) {
      setError(t(msg("Keep the request under 4,000 characters.")))
      return null
    }
    let context: DocumentAssistantContext
    try {
      const captured = options.captureContext()
      if (!captured || captured.scopeKey !== options.scopeKey()) {
        setError(t(msg("Open an editable document before asking Ditto.")))
        return null
      }
      // The editor bridge binds this immutable snapshot to its private model.
      // Preserve its identity so prepareProposal can retrieve that model.
      context = { ...captured }
    } catch {
      setError(t(msg("This document is not ready yet. Try again in a moment.")))
      return null
    }
    // Keep an unaccepted candidate available for iterative requests such as
    // "make option 2 shorter", but never carry it across document changes.
    const previous = result()
    let pendingProposal: DocumentAssistantPendingProposal | undefined
    if (
      previous?.response.type === "proposals" &&
      previous.context.scopeKey === context.scopeKey &&
      previous.context.user.uid === context.user.uid &&
      previous.context.artifactId === context.artifactId &&
      previous.context.agentId === context.agentId &&
      previous.context.kgID === context.kgID &&
      previous.context.snapshot.fingerprint === context.snapshot.fingerprint &&
      previous.context.snapshot.selection.from ===
        context.snapshot.selection.from &&
      previous.context.snapshot.selection.to ===
        context.snapshot.selection.to &&
      JSON.stringify(previous.context.snapshot.documentJSON) ===
        JSON.stringify(context.snapshot.documentJSON)
    ) {
      pendingProposal = {
        ...previous.response,
        selectedVariantId: previous.response.variants.some(
          (variant) => variant.id === submitOptions.selectedVariantId
        )
          ? submitOptions.selectedVariantId
          : undefined,
      }
    }
    const conversation = messages()
    const version = ++requestVersion
    const controller = new AbortController()
    activeController = controller
    setBusy(true)
    setError(null)
    // Written along with the start of the request, these would only show at its end.
    flush()
    try {
      const response = await request.mutate({
        context,
        instruction,
        conversation,
        pendingProposal,
        signal: controller.signal,
      })
      if (
        version !== requestVersion ||
        controller.signal.aborted ||
        options.scopeKey() !== context.scopeKey
      )
        return null
      const submission: DocumentAssistantSubmission = {
        context,
        instruction,
        response,
      }
      discardFailedInstruction(instruction)
      setResult(submission)
      setMessages((current) => [
        ...current.slice(-14),
        { id: crypto.randomUUID(), role: "user", content: instruction },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: response.message,
        },
      ])
      return submission
    } catch (cause) {
      if (
        version !== requestVersion ||
        controller.signal.aborted ||
        options.scopeKey() !== context.scopeKey
      )
        return null
      keepFailedInstruction(instruction)
      if (cause instanceof DocumentAssistantValidationError) {
        setError(documentAssistantValidationMessage(cause, t))
      } else {
        const failure = notifyError(cause, t, {
          operation: t(msg("Couldn't edit the document")),
          where: "document-assistant",
        })
        setError(failure.message)
      }
      return null
    } finally {
      if (version === requestVersion) {
        activeController = null
        setBusy(false)
        request.reset()
      }
    }
  }

  const recordOutcome = (outcome: DocumentAssistantOutcome) => {
    const content =
      outcome === "applied"
        ? t(msg("Applied the edit to the document."))
        : outcome === "discarded"
          ? t(msg("Discarded the proposal. The document was not changed."))
          : t(
              msg("Undid the edit. The previous document content was restored.")
            )
    setMessages((current) => [
      ...current.slice(-15),
      { id: crypto.randomUUID(), role: "assistant", content, outcome },
    ])
  }

  return {
    busy,
    error,
    failedInstruction,
    failedInstructions,
    failedRequestLimitReached,
    keepFailedInstruction,
    discardFailedInstruction,
    messages,
    result,
    submit,
    stop,
    dismissResult: () => setResult(null),
    recordOutcome,
    reset,
  }
}
