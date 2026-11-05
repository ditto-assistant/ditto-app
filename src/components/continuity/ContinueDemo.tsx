import { createSignal, For, Show } from "solid-js"
import { DittoLogo } from "@/components/brand"
import {
  ArrowLeft,
  Check,
  Clock,
  MessageSquare,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import {
  type ContinuityView,
  resolveContinuityRecap,
  routeContinuityViewRequest,
} from "@/lib/continuity"
import { createContinuityFixture } from "@/simulator/continuityFixtures"
import { ContinueRecap } from "./ContinueRecap"

const sampleScope = {
  userId: "continue-demo-user",
  kgId: "",
  threadId: "continue-demo-release",
}

/** Standalone synthetic review surface. Every action changes this mounted demo only. */
export default function ContinueDemo() {
  const t = useT()
  const resolved = resolveContinuityRecap(
    createContinuityFixture(sampleScope),
    {
      scope: sampleScope,
      canRead: true,
    }
  )
  const [surface, setSurface] = createSignal<"chat" | "return">("chat")
  const [view, setView] = createSignal<ContinuityView>("compact")
  const [pendingView, setPendingView] = createSignal<ContinuityView>()
  const [previousView, setPreviousView] = createSignal<ContinuityView>()
  const [dismissed, setDismissed] = createSignal(false)
  const [correction, setCorrection] = createSignal<{
    text: string
    recordedAt: string
  }>()
  const [feedback, setFeedback] = createSignal("")
  const [draft, setDraft] = createSignal("")
  const [waitingOpen, setWaitingOpen] = createSignal(false)
  const [finishedOpen, setFinishedOpen] = createSignal(false)
  let composer: HTMLTextAreaElement | undefined
  let viewStatus: HTMLParagraphElement | undefined

  const viewLabel = (value: ContinuityView): string => {
    if (value === "compact") return t(msg("Compact"))
    if (value === "details") return t(msg("Details"))
    return t(msg("Next step only"))
  }
  const prepareDraft = (text: string): void => {
    const current = draft()
    setDraft(current.trim() ? `${current}\n\n${text}` : text)
    queueMicrotask(() => composer?.focus())
  }
  const requestView = (text: string): void => {
    const result = routeContinuityViewRequest(text)
    if (result.kind === "clarify") {
      setPendingView(undefined)
      setFeedback(
        t(
          msg(
            "Choose compact, details, or the next step only. Nothing has changed."
          )
        )
      )
      return
    }
    setPendingView(result.view)
    setFeedback("")
  }
  const applyView = (): void => {
    const next = pendingView()
    if (!next) return
    setPreviousView(view())
    setView(next)
    setPendingView(undefined)
    setFeedback(t(msg("View updated. The original sources are unchanged.")))
    queueMicrotask(() => viewStatus?.focus())
  }
  const undoView = (): void => {
    const previous = previousView()
    if (!previous) return
    setView(previous)
    setPreviousView(undefined)
    setFeedback(t(msg("Previous view restored.")))
    queueMicrotask(() => viewStatus?.focus())
  }

  return (
    <div class="flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-background text-foreground">
      <header class="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-4 py-3 sm:px-6">
        <div class="flex items-center gap-3">
          <DittoLogo size="sm" />
          <span class="border-l border-border pl-3 text-sm text-muted-foreground">
            <T>Continuity preview</T>
          </span>
        </div>
        <p class="text-xs text-muted-foreground">
          <T>Synthetic sample · no connected accounts</T>
        </p>
      </header>

      <div class="flex min-h-0 w-full flex-1">
        <aside class="hidden w-52 shrink-0 border-r border-border bg-muted/15 px-3 py-5 md:block">
          <nav aria-label={t(msg("Preview navigation"))} class="space-y-6">
            <div class="space-y-1">
              <p class="px-3 pb-1 text-xs font-semibold text-muted-foreground">
                <T>Chats</T>
              </p>
              <Button
                variant="ghost"
                class="min-h-11 w-full justify-start px-3 no-underline"
                aria-current={surface() === "chat" ? "page" : undefined}
                onClick={() => setSurface("chat")}
              >
                <MessageSquare size={16} aria-hidden="true" />
                <T>Release note</T>
              </Button>
            </div>
            <div class="space-y-1">
              <p class="px-3 pb-1 text-xs font-semibold text-muted-foreground">
                <T>Projects</T>
              </p>
              <Button
                variant="ghost"
                class="min-h-11 w-full justify-start px-3 no-underline"
                aria-current={surface() === "return" ? "page" : undefined}
                onClick={() => setSurface("return")}
              >
                <Clock size={16} aria-hidden="true" />
                <T>Release · sample context</T>
              </Button>
            </div>
          </nav>
          <p class="mt-10 px-3 text-xs leading-relaxed text-muted-foreground">
            <T>
              A place to try the idea. Changes here last only until you reload.
            </T>
          </p>
        </aside>

        <main
          class="flex min-h-0 min-w-0 flex-1 flex-col"
          aria-label={t(msg("Continuity interaction preview"))}
        >
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-6">
            <h1 class="text-sm font-semibold">
              <T>Release note</T>
            </h1>
            <div
              class="flex gap-1 rounded-lg bg-muted/50 p-1"
              role="group"
              aria-label={t(msg("Preview scenario"))}
            >
              <Button
                variant="ghost"
                class="min-h-11 no-underline"
                aria-pressed={surface() === "chat" ? "true" : "false"}
                onClick={() => setSurface("chat")}
              >
                <T>In this chat</T>
              </Button>
              <Button
                variant="ghost"
                class="min-h-11 no-underline"
                aria-pressed={surface() === "return" ? "true" : "false"}
                onClick={() => setSurface("return")}
              >
                <T>Back from a break</T>
              </Button>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <Show when={surface() === "chat"}>
              <Show
                when={resolved.kind === "ready" ? resolved.recap : undefined}
              >
                {(recap) => (
                  <>
                    <ContinueRecap
                      recap={recap()}
                      view={pendingView() ?? view()}
                      dismissed={dismissed()}
                      onViewChange={(next) => {
                        setPendingView(next)
                        setFeedback("")
                      }}
                      onDismiss={() => {
                        setPendingView(undefined)
                        setDismissed(true)
                      }}
                      onReopen={() => setDismissed(false)}
                      onPrepareNextStep={prepareDraft}
                      onViewRequest={requestView}
                      onCorrection={(text) => {
                        setCorrection({
                          text,
                          recordedAt: new Date().toISOString(),
                        })
                        setFeedback(
                          t(
                            msg(
                              "Correction added to this demo. Original messages are unchanged."
                            )
                          )
                        )
                      }}
                      correction={correction()}
                      feedback={feedback()}
                      demo
                    />
                    <div class="mx-auto w-full max-w-3xl px-4 sm:px-6">
                      <Show when={pendingView()}>
                        {(pending) => (
                          <div
                            class="flex flex-wrap items-center gap-2 border-b border-border py-3"
                            role="group"
                            aria-label={t(msg("Review view change"))}
                          >
                            <p class="mr-auto text-sm">
                              <T>Preview</T>: {viewLabel(pending())}
                            </p>
                            <Button class="min-h-11" onClick={applyView}>
                              <T>Apply view</T>
                            </Button>
                            <Button
                              variant="ghost"
                              class="min-h-11"
                              onClick={() => {
                                setPendingView(undefined)
                                setFeedback(t(msg("View preview cancelled.")))
                                queueMicrotask(() => viewStatus?.focus())
                              }}
                            >
                              <T>Cancel preview</T>
                            </Button>
                          </div>
                        )}
                      </Show>
                      <div class="flex min-h-10 items-center gap-3">
                        <p
                          ref={(element) => {
                            viewStatus = element
                          }}
                          tabindex={-1}
                          class="text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-live="polite"
                        >
                          <T>Current view</T>: {viewLabel(view())}
                        </p>
                        <Show when={previousView() && !pendingView()}>
                          <Button
                            variant="link"
                            class="min-h-11 px-0 text-xs"
                            onClick={undoView}
                          >
                            <T>Undo view change</T>
                          </Button>
                        </Show>
                      </div>
                    </div>
                    <section
                      class="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6"
                      aria-label={t(msg("Sample conversation"))}
                    >
                      <p class="text-xs text-muted-foreground">
                        <T>Earlier in this sample chat</T>
                      </p>
                      <For
                        each={recap().sources.filter(
                          (source) => source.kind === "message"
                        )}
                        keyed={(source) => source.id}
                      >
                        {(source) => (
                          <article
                            class="space-y-2 rounded-xl border border-border bg-card/40 p-4"
                            data-demo-message={source().id}
                          >
                            <h2 class="text-xs font-semibold text-muted-foreground">
                              {source().label}
                            </h2>
                            <p class="text-sm leading-relaxed">
                              {source().excerpt}
                            </p>
                          </article>
                        )}
                      </For>
                    </section>
                  </>
                )}
              </Show>
            </Show>

            <Show when={surface() === "return"}>
              <div class="mx-auto w-full max-w-3xl space-y-8 px-4 py-7 sm:px-6">
                <div class="space-y-2">
                  <h2 class="text-2xl font-semibold tracking-tight">
                    <T>Back from a break</T>
                  </h2>
                  <p class="text-sm leading-relaxed text-muted-foreground">
                    <T>
                      You were away for 2½ hours. One agent needs a decision;
                      another finished its run.
                    </T>
                  </p>
                  <p class="text-xs text-muted-foreground">
                    <T>
                      Sample snapshot · Nov 4, 8:30 PM · only the two runs shown
                    </T>
                  </p>
                </div>

                <section class="space-y-3" aria-labelledby="demo-needs-you">
                  <h3 id="demo-needs-you" class="text-sm font-semibold">
                    <T>Needs you</T>
                  </h3>
                  <article class="overflow-hidden rounded-xl border border-border bg-card/40">
                    <div class="space-y-3 p-4 sm:p-5">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <p class="text-xs font-semibold">
                          <T>Claude Code · sample agent</T>
                        </p>
                        <span class="rounded-full border border-border px-2 py-1 text-xs">
                          <T>Awaiting your approval</T>
                        </span>
                      </div>
                      <h4 class="text-base font-medium">
                        <T>Release note is ready to publish</T>
                      </h4>
                      <p class="text-sm leading-relaxed text-muted-foreground">
                        <T>
                          The agent prepared the release note and explicitly
                          asked whether it may publish. Nothing has been
                          published.
                        </T>
                      </p>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Approval request · Nov 4, 7:18 PM · checked at 8:30 PM
                        </T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11"
                        aria-expanded={waitingOpen() ? "true" : "false"}
                        aria-controls="demo-approval-evidence"
                        onClick={() => setWaitingOpen(!waitingOpen())}
                      >
                        <T>Review request</T>
                      </Button>
                    </div>
                    <Show when={waitingOpen()}>
                      <div
                        id="demo-approval-evidence"
                        class="space-y-3 border-t border-border bg-muted/20 p-4 sm:p-5"
                      >
                        <h5 class="text-xs font-semibold">
                          <T>
                            Source: Claude Code approval request · sample event
                            18
                          </T>
                        </h5>
                        <blockquote class="border-l-2 border-border pl-3 text-sm leading-relaxed">
                          <T>
                            The release note is prepared. May I publish it? I
                            will wait for your approval.
                          </T>
                        </blockquote>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            The agent explicitly requested approval in this
                            message.
                          </T>
                        </p>
                        <Button
                          class="min-h-11"
                          onClick={() =>
                            prepareDraft(
                              t(
                                msg(
                                  "Regarding the release note publishing request: "
                                )
                              )
                            )
                          }
                        >
                          <T>Draft a reply</T>
                        </Button>
                      </div>
                    </Show>
                  </article>
                </section>

                <section class="space-y-3" aria-labelledby="demo-finished">
                  <h3 id="demo-finished" class="text-sm font-semibold">
                    <T>Finished</T>
                  </h3>
                  <article class="overflow-hidden rounded-xl border border-border bg-card/40">
                    <div class="space-y-3 p-4 sm:p-5">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <p class="text-xs font-semibold">
                          <T>Codex · sample agent</T>
                        </p>
                        <span class="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 text-xs">
                          <Check size={13} aria-hidden="true" />
                          <T>Run completed</T>
                        </span>
                      </div>
                      <h4 class="text-base font-medium">
                        <T>Preview export is ready</T>
                      </h4>
                      <p class="text-sm leading-relaxed text-muted-foreground">
                        <T>
                          Codex exported the HTML preview successfully and did
                          not request review or approval.
                        </T>
                      </p>
                      <p class="text-xs text-muted-foreground">
                        <T>
                          Completion event · Nov 4, 7:42 PM · checked at 8:30 PM
                        </T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11"
                        aria-expanded={finishedOpen() ? "true" : "false"}
                        aria-controls="demo-result-evidence"
                        onClick={() => setFinishedOpen(!finishedOpen())}
                      >
                        <T>View result</T>
                      </Button>
                    </div>
                    <Show when={finishedOpen()}>
                      <div
                        id="demo-result-evidence"
                        class="space-y-3 border-t border-border bg-muted/20 p-4 sm:p-5"
                      >
                        <h5 class="text-xs font-semibold">
                          <T>
                            Source: Codex completion event · sample event 24
                          </T>
                        </h5>
                        <blockquote class="border-l-2 border-border pl-3 text-sm leading-relaxed">
                          <T>
                            Export complete: release-preview.html. No further
                            action requested. The release itself has not been
                            published.
                          </T>
                        </blockquote>
                        <p class="text-xs text-muted-foreground">
                          <T>
                            Result excerpt from a synthetic run. The completed
                            export does not close the release project.
                          </T>
                        </p>
                      </div>
                    </Show>
                  </article>
                </section>
                <Button
                  variant="link"
                  class="min-h-11 px-0"
                  onClick={() => setSurface("chat")}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  <T>Return to the sample chat</T>
                </Button>
              </div>
            </Show>
          </div>

          <div class="shrink-0 border-t border-border bg-background px-4 py-3 sm:px-6">
            <div class="mx-auto w-full max-w-3xl space-y-2">
              <label
                for="continue-demo-draft"
                class="text-xs font-medium text-muted-foreground"
              >
                <T>Message draft</T>
              </label>
              <Textarea
                id="continue-demo-draft"
                ref={(element) => {
                  composer = element
                }}
                rows={2}
                value={draft()}
                onInput={(event) => setDraft(event.currentTarget.value)}
                placeholder={t(msg("Prepare your next message…"))}
                aria-describedby="continue-demo-draft-help"
                class="max-h-40 min-h-20 resize-y border border-border shadow-none"
              />
              <div class="flex items-center justify-between gap-3">
                <p
                  id="continue-demo-draft-help"
                  class="text-xs text-muted-foreground"
                >
                  <T>
                    Draft only. This preview never sends messages or starts
                    work.
                  </T>
                </p>
                <Button
                  variant="ghost"
                  class="min-h-11 shrink-0"
                  disabled={!draft()}
                  onClick={() => {
                    setDraft("")
                    composer?.focus()
                  }}
                >
                  <T>Clear draft</T>
                </Button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
