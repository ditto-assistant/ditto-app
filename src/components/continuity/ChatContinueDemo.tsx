import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { useComposeContext } from "@/contexts/ComposeContext"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import {
  type ContinuityView,
  resolveContinuityRecap,
  routeContinuityViewRequest,
} from "@/lib/continuity"
import {
  CONTINUITY_CHAT_THREAD_ID,
  continuityChatDemoEnabled,
  continuityChatScope,
  createContinuityChatFixture,
} from "@/simulator/continuityChatFixture"
import { createContinuityFixture } from "@/simulator/continuityFixtures"
import type { Memory } from "@/types/memory"
import { ContinueRecap } from "./ContinueRecap"

interface ChatContinueDemoProps {
  userId: string | undefined
  kgId: string | undefined
  threadId: string | null
  showEntry: boolean
  messages: readonly Memory[]
  onVisibilityChange?: (visible: boolean) => void
}

interface DemoState {
  view: ContinuityView
  pendingView?: ContinuityView
  previousView?: ContinuityView
  dismissed: boolean
  correction?: { text: string; recordedAt: string }
  feedback: string
}

const initialState = (): DemoState => ({
  view: "compact",
  dismissed: false,
  feedback: "",
})

/** Simulator adapter only. The reusable recap owns no account or draft state. */
export default function ChatContinueDemo(props: ChatContinueDemoProps) {
  const t = useT()
  const compose = useComposeContext()
  const threads = useThreads()
  const fixture = createContinuityFixture(continuityChatScope)
  const [state, setState] = createSignal<DemoState>(initialState())
  const scopeKey = () =>
    JSON.stringify([props.userId, props.kgId, props.threadId])
  createEffect(
    scopeKey,
    () => {
      setState(initialState())
    },
    { defer: true }
  )
  let viewStatus: HTMLParagraphElement | undefined
  let root: HTMLDivElement | undefined

  const allowedAccount = () =>
    continuityChatDemoEnabled() &&
    props.userId === continuityChatScope.userId &&
    props.kgId === continuityChatScope.kgId
  const inDemoChat = () =>
    allowedAccount() && props.threadId === CONTINUITY_CHAT_THREAD_ID
  const resolved = createMemo(() =>
    resolveContinuityRecap(fixture, {
      scope:
        props.userId && props.kgId !== undefined && props.threadId
          ? {
              userId: props.userId,
              kgId: props.kgId,
              threadId: props.threadId,
            }
          : null,
      canRead: inDemoChat(),
      // An edited or removed sample source cannot silently keep supporting a
      // claim. The fixed fixture is only shown once all its excerpts are loaded.
      unavailableSourceIds: fixture.sources
        .filter(
          (source) =>
            !props.messages.some(
              (message) =>
                message.id === source.id &&
                [...(message.input ?? []), ...(message.output ?? [])].some(
                  (part) =>
                    part.type === "text" && part.content === source.excerpt
                )
            )
        )
        .map((source) => source.id),
    })
  )
  const recap = () => {
    const result = resolved()
    return result.kind === "ready" ? result.recap : null
  }
  createEffect(
    () => !!recap() || (allowedAccount() && props.showEntry && !props.threadId),
    (visible) => {
      props.onVisibilityChange?.(visible)
    }
  )
  onCleanup(() => {
    props.onVisibilityChange?.(false)
  })
  const update = (patch: Partial<DemoState>): void => {
    setState((previous) => ({ ...previous, ...patch }))
  }
  const focusStatus = (): void => {
    queueMicrotask(() => viewStatus?.focus())
  }
  const focusRecap = (): void => {
    queueMicrotask(() =>
      root
        ?.querySelector<HTMLButtonElement>("[data-recap-view-toggle]")
        ?.focus()
    )
  }
  const viewLabel = (view: ContinuityView): string => {
    if (view === "compact") return t(msg("Compact"))
    if (view === "details") return t(msg("Details"))
    return t(msg("Next step only"))
  }
  const openSample = (): void => {
    if (!allowedAccount()) return
    const sample = createContinuityChatFixture()
    threads.registerThreadMetadata(sample.session, [sample.agent])
    clearPendingAgentThread()
    requestMainAgent()
    threads.setActiveThreadId(CONTINUITY_CHAT_THREAD_ID)
  }
  const prepareDraft = (text: string): void => {
    if (!recap()) return
    if (compose.editingMessage()) {
      update({
        feedback: t(
          msg("Finish editing your message before preparing a new draft.")
        ),
      })
      return
    }
    const current = compose.message()
    compose.setMessage(current.trim() ? `${current}\n\n${text}` : text)
    update({
      feedback: t(msg("Added to your draft. Review it before sending.")),
    })
    const scope = scopeKey()
    queueMicrotask(() => {
      if (scopeKey() === scope && recap()) compose.focusMainInput()
    })
  }
  const requestView = (text: string): void => {
    const result = routeContinuityViewRequest(text)
    if (result.kind === "clarify") {
      update({
        pendingView: undefined,
        feedback: t(
          msg(
            "Choose compact, details, or the next step only. Nothing has changed."
          )
        ),
      })
      return
    }
    update({ pendingView: result.view, feedback: "" })
  }
  const applyView = (): void => {
    const pending = state().pendingView
    if (!pending) return
    update({
      previousView: state().view,
      view: pending,
      pendingView: undefined,
      feedback: t(msg("View updated. The original sources are unchanged.")),
    })
    focusStatus()
  }

  return (
    <div
      class="contents"
      ref={(element) => {
        root = element
      }}
    >
      <Show when={allowedAccount() && props.showEntry && !props.threadId}>
        <div class="flex w-full shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-border px-4 py-1 sm:px-6">
          <span class="text-xs text-muted-foreground">
            <T>Synthetic continuity preview</T>
          </span>
          <Button
            variant="ghost"
            class="min-h-11 no-underline"
            onClick={openSample}
          >
            <T>Open sample recap chat</T>
          </Button>
        </div>
      </Show>
      <Show when={recap()}>
        {(current) => (
          <>
            <ContinueRecap
              recap={current()}
              view={state().pendingView ?? state().view}
              dismissed={state().dismissed}
              correction={state().correction}
              feedback={state().feedback}
              demo
              onDismiss={() =>
                update({ dismissed: true, pendingView: undefined })
              }
              onReopen={() => update({ dismissed: false })}
              onViewChange={(view) =>
                update({
                  view,
                  pendingView: undefined,
                  previousView: state().view,
                })
              }
              onPrepareNextStep={prepareDraft}
              onViewRequest={requestView}
              onCorrection={(text) =>
                update({
                  correction: { text, recordedAt: new Date().toISOString() },
                  feedback: t(msg("Correction added to this demo only.")),
                })
              }
            />
            <Show
              when={
                !state().dismissed &&
                (state().pendingView || state().previousView)
              }
            >
              <div class="flex w-full shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1 sm:px-6">
                <p
                  ref={(element) => {
                    viewStatus = element
                  }}
                  tabindex="-1"
                  role="status"
                  class="mr-auto text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Show
                    when={state().pendingView}
                    fallback={t(msg("Recap view updated"))}
                  >
                    {(view) => (
                      <>
                        <T>Preview:</T> {viewLabel(view())}
                      </>
                    )}
                  </Show>
                </p>
                <Show
                  when={state().pendingView}
                  fallback={
                    <Button
                      variant="ghost"
                      class="min-h-11 no-underline"
                      onClick={() => {
                        const previous = state().previousView
                        if (previous)
                          update({
                            view: previous,
                            previousView: undefined,
                            feedback: t(msg("Previous view restored.")),
                          })
                        focusRecap()
                      }}
                    >
                      <T>Undo view</T>
                    </Button>
                  }
                >
                  <Button
                    variant="ghost"
                    class="min-h-11 no-underline"
                    onClick={() => {
                      update({ pendingView: undefined })
                      focusRecap()
                    }}
                  >
                    <T>Cancel preview</T>
                  </Button>
                  <Button
                    variant="secondary"
                    class="min-h-11"
                    onClick={applyView}
                  >
                    <T>Apply view</T>
                  </Button>
                </Show>
              </div>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
