import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import {
  AlarmClock,
  Check,
  Copy,
  MessageCircle,
  Sparkles,
  Sprout,
} from "lucide-solid"
import {
  draftOwedReply,
  type OwedReply,
  type OwedReplyTone,
} from "@/api/owedReplies"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { readLocalDraft, saveDraft } from "@/lib/composerDrafts"
import { notifyError } from "@/lib/errors"
import {
  type createOwedReplyMarks,
  nextWeek,
  tomorrowMorning,
} from "@/lib/owedReplies"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { OwedFace } from "./OwedFace"
import {
  ageAgo,
  ageLabel,
  kindLabel,
  providerName,
  statusLabel,
} from "./owedCopy"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
const chip =
  "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
const action = `inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors ${focus}`

type Marks = ReturnType<typeof createOwedReplyMarks>

type DraftState = {
  id: string
  status: "loading" | "ready"
  text: string
  styleSamples: number
  tone: OwedReplyTone
}

/** How long the inline Undo stays after Done or Snooze. */
const UNDO_MS = 6000

export function OwedRepliesSheet(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: OwedReply[]
  scannedThreads: number
  focusId: string | null
  marks: Marks
}) {
  const t = useT()
  const auth = useAuth()
  const surfaces = useSurfaceCoordinator()
  const [draft, setDraft] = createSignal<DraftState | null>(null)
  const [undo, setUndo] = createSignal<{
    id: string
    label: string
  } | null>(null)
  let undoTimer: number | undefined
  let inflight: AbortController | undefined
  onCleanup(() => {
    window.clearTimeout(undoTimer)
    inflight?.abort()
  })

  // Opening on a row from the card scrolls that row into view.
  createEffect(
    () => (props.open ? props.focusId : null),
    (id) => {
      if (!id) return
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-owed-id="${CSS.escape(id)}"]`)
          ?.scrollIntoView({ block: "center" })
      )
    }
  )

  const requestDraft = async (item: OwedReply, tone: OwedReplyTone = "") => {
    inflight?.abort()
    const controller = new AbortController()
    inflight = controller
    const previous = draft()?.id === item.id ? draft() : null
    setDraft({
      id: item.id,
      status: "loading",
      text: previous?.text ?? "",
      styleSamples: previous?.styleSamples ?? 0,
      tone,
    })
    try {
      const out = await draftOwedReply(item, tone, controller.signal)
      if (controller.signal.aborted) return
      setDraft({
        id: item.id,
        status: "ready",
        text: out.text,
        styleSamples: out.styleSamples,
        tone,
      })
    } catch (error) {
      if (controller.signal.aborted) return
      setDraft(previous)
      notifyError(error, t, {
        operation: t(msg("Couldn't write a draft")),
        where: "owed-replies",
        onRetry: () => void requestDraft(item, tone),
      })
    }
  }

  const settle = (item: OwedReply, kind: "done" | "snoozed", until = 0) => {
    if (kind === "done") props.marks.markDone(item.id)
    else props.marks.snooze(item.id, until)
    if (draft()?.id === item.id) setDraft(null)
    window.clearTimeout(undoTimer)
    setUndo({
      id: item.id,
      label:
        kind === "done"
          ? t(msg("Marked {{name}} as done."), { name: item.person.name })
          : t(msg("Snoozed {{name}}."), { name: item.person.name }),
    })
    undoTimer = window.setTimeout(() => setUndo(null), UNDO_MS)
  }

  const undoLast = () => {
    const last = undo()
    if (!last) return
    props.marks.restore(last.id)
    setUndo(null)
  }

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) toast.success(t(msg("Draft copied")))
  }

  /**
   * Puts the draft in that chat's own composer (the same durable draft store
   * the connector chat reads), then opens the chat. Nothing is sent. If the
   * user already has unsent text there it is never overwritten: the draft
   * goes to the clipboard instead.
   */
  const openChat = async (item: OwedReply, text: string) => {
    const uid = auth.user()?.uid
    const body = text.trim()
    if (uid && body) {
      const scope = {
        accountVersion: auth.accountScopedStateVersion(),
        uid,
        agentID: item.sessionId,
        kgID: null,
      }
      const existing = readLocalDraft(scope)?.prompt.trim() ?? ""
      if (existing && existing !== body) {
        await copy(body)
        toast.info(
          t(
            msg(
              "That chat already has unsent text, so your draft is on the clipboard."
            )
          )
        )
      } else {
        saveDraft(scope, { prompt: body, updatedAt: Date.now() })
      }
    }
    props.onOpenChange(false)
    surfaces.openThread(item.sessionId)
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class="max-h-[88vh] grid-cols-[minmax(0,1fr)] gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-xl"
        data-testid="owed-sheet"
      >
        <div class="sticky top-0 z-10 border-b border-border bg-background/95 px-5 pt-5 pb-4 backdrop-blur sm:px-6">
          <DialogTitle class="text-lg font-semibold tracking-tight">
            {t(msg("Left on read"))}
          </DialogTitle>
          <DialogDescription class="mt-1 text-sm text-muted-foreground">
            {props.scannedThreads > 0
              ? t(
                  msg(
                    "From your {{count}} most recent chats. Ditto only drafts; nothing goes out until you send it."
                  ),
                  { count: props.scannedThreads }
                )
              : t(
                  msg(
                    "From your recent chats. Ditto only drafts; nothing goes out until you send it."
                  )
                )}
          </DialogDescription>
        </div>

        <Show
          when={props.items.length > 0}
          fallback={
            <div
              class="flex flex-col items-center px-6 py-14 text-center"
              data-testid="owed-empty"
            >
              <span class="inline-flex h-12 w-12 items-center justify-center rounded-full bg-muted text-foreground">
                <Sprout size={22} aria-hidden="true" />
              </span>
              <p class="mt-4 text-base font-semibold">
                {t(msg("All caught up"))}
              </p>
              <p class="mt-1 text-sm text-muted-foreground">
                {t(msg("Nobody in your recent chats is waiting on you."))}
              </p>
            </div>
          }
        >
          <ol class="divide-y divide-border">
            <For each={props.items} keyed={(item) => item.id}>
              {(item) => {
                const mine = () => (draft()?.id === item().id ? draft() : null)
                return (
                  <li
                    data-owed-id={item().id}
                    data-testid="owed-item"
                    class={cn(
                      "px-5 py-5 transition-colors sm:px-6",
                      props.focusId === item().id && "bg-muted/40"
                    )}
                  >
                    <div class="flex items-start gap-3">
                      <OwedFace
                        name={item().person.name}
                        personKey={item().person.id}
                        avatarUrl={item().person.avatarUrl}
                        provider={item().provider}
                        size={40}
                      />
                      <div class="min-w-0 flex-1">
                        <div class="flex items-baseline justify-between gap-3">
                          <p class="min-w-0 truncate text-sm">
                            <span class="font-semibold">
                              {item().person.name}
                            </span>
                            <span class="text-muted-foreground">
                              {" · "}
                              {item().chatTitle
                                ? t(msg("{{chat}} on {{app}}"), {
                                    chat: item().chatTitle!,
                                    app: providerName(item().provider),
                                  })
                                : providerName(item().provider)}
                            </span>
                          </p>
                          <time
                            class="shrink-0 text-xs tabular-nums text-muted-foreground"
                            datetime={item().sentAt}
                            title={ageAgo(t, item().sentAt)}
                          >
                            {ageLabel(t, item().sentAt)}
                          </time>
                        </div>
                        <div class="mt-1 flex flex-wrap items-center gap-1.5">
                          <span class={cn(chip, "bg-muted text-foreground")}>
                            {kindLabel(t, item())}
                          </span>
                          <span
                            class={cn(
                              chip,
                              "border border-border text-muted-foreground"
                            )}
                          >
                            {statusLabel(t, item())}
                          </span>
                        </div>
                      </div>
                    </div>

                    <blockquote class="mt-3 border-l-2 border-primary/50 pl-3 text-[15px] leading-relaxed">
                      {item().quote}
                    </blockquote>
                    <Show when={item().gist}>
                      <p class="mt-1.5 pl-3.5 text-xs text-muted-foreground">
                        {item().gist}
                      </p>
                    </Show>

                    <Show
                      when={mine()}
                      fallback={
                        <div class="mt-4 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            class={cn(
                              action,
                              "bg-primary font-medium text-primary-foreground hover:bg-primary/90"
                            )}
                            onClick={() => void requestDraft(item())}
                            data-testid="owed-draft"
                          >
                            <Sparkles size={15} aria-hidden="true" />
                            {t(msg("Draft in my voice"))}
                          </button>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              class={cn(
                                action,
                                "text-muted-foreground hover:bg-muted hover:text-foreground"
                              )}
                              data-testid="owed-snooze"
                            >
                              <AlarmClock size={15} aria-hidden="true" />
                              {t(msg("Snooze"))}
                            </DropdownMenuTrigger>
                            <DropdownMenuContent class="w-48">
                              <DropdownMenuItem
                                onSelect={() =>
                                  settle(item(), "snoozed", tomorrowMorning())
                                }
                              >
                                {t(msg("Until tomorrow"))}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() =>
                                  settle(item(), "snoozed", nextWeek())
                                }
                              >
                                {t(msg("Until next week"))}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                          <button
                            type="button"
                            class={cn(
                              action,
                              "text-muted-foreground hover:bg-muted hover:text-foreground"
                            )}
                            onClick={() => settle(item(), "done")}
                            data-testid="owed-done"
                          >
                            <Check size={15} aria-hidden="true" />
                            {t(msg("Done"))}
                          </button>
                        </div>
                      }
                    >
                      {(state) => (
                        <div
                          class="mt-4 rounded-2xl border border-border bg-muted/30 p-3"
                          data-testid="owed-draft-panel"
                        >
                          <label
                            for={`owed-draft-${item().id}`}
                            class="flex items-center gap-1.5 px-1 text-xs font-medium text-muted-foreground"
                          >
                            <Sparkles size={13} aria-hidden="true" />
                            {state().status === "loading"
                              ? t(msg("Writing in your voice…"))
                              : t(msg("Your reply, ready to edit"))}
                          </label>
                          <Show
                            when={
                              state().status === "ready" || state().text !== ""
                            }
                            fallback={
                              <div
                                class="mt-2 space-y-2 px-1 py-2"
                                aria-hidden="true"
                              >
                                <div class="h-3 w-11/12 animate-pulse rounded-full bg-muted" />
                                <div class="h-3 w-8/12 animate-pulse rounded-full bg-muted" />
                              </div>
                            }
                          >
                            <textarea
                              id={`owed-draft-${item().id}`}
                              class={cn(
                                "mt-2 block min-h-24 w-full resize-y rounded-xl border border-border bg-background px-3 py-2.5 text-[15px] leading-relaxed text-foreground outline-none transition-opacity focus-visible:border-primary",
                                state().status === "loading" && "opacity-50"
                              )}
                              value={state().text}
                              disabled={state().status === "loading"}
                              onInput={(event) =>
                                setDraft({
                                  ...state(),
                                  text: event.currentTarget.value,
                                })
                              }
                              data-testid="owed-draft-text"
                            />
                          </Show>
                          <Show when={state().status === "ready"}>
                            <p class="mt-2 px-1 text-[11px] text-muted-foreground">
                              {state().styleSamples > 0
                                ? t(
                                    msg(
                                      "Matched to {{count}} of your own messages. Ditto never sends it for you."
                                    ),
                                    { count: state().styleSamples }
                                  )
                                : t(msg("Ditto never sends it for you."))}
                            </p>
                          </Show>
                          <div class="mt-3 flex flex-wrap items-center gap-1.5">
                            <For
                              each={
                                [
                                  ["shorter", msg("Shorter")],
                                  ["warmer", msg("Warmer")],
                                  ["more_detail", msg("More detail")],
                                ] as const
                              }
                            >
                              {(tone) => (
                                <button
                                  type="button"
                                  class={cn(
                                    "inline-flex min-h-9 items-center rounded-full border px-3 text-xs transition-colors",
                                    focus,
                                    state().tone === tone[0]
                                      ? "border-foreground/40 bg-background text-foreground"
                                      : "border-border text-muted-foreground hover:text-foreground"
                                  )}
                                  disabled={state().status === "loading"}
                                  aria-pressed={
                                    state().tone === tone[0] ? "true" : "false"
                                  }
                                  onClick={() =>
                                    void requestDraft(item(), tone[0])
                                  }
                                >
                                  {t(tone[1])}
                                </button>
                              )}
                            </For>
                            <span class="flex-1" />
                            <button
                              type="button"
                              class={cn(
                                action,
                                "text-muted-foreground hover:bg-muted hover:text-foreground"
                              )}
                              disabled={state().status === "loading"}
                              onClick={() => void copy(state().text)}
                              data-testid="owed-copy"
                            >
                              <Copy size={15} aria-hidden="true" />
                              {t(msg("Copy"))}
                            </button>
                            <button
                              type="button"
                              class={cn(
                                action,
                                "bg-primary font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
                              )}
                              disabled={state().status === "loading"}
                              onClick={() =>
                                void openChat(item(), state().text)
                              }
                              data-testid="owed-open-chat"
                            >
                              <MessageCircle size={15} aria-hidden="true" />
                              {t(msg("Open chat"))}
                            </button>
                          </div>
                          <div class="mt-2 flex justify-end">
                            <button
                              type="button"
                              class={`min-h-9 px-2 text-xs text-muted-foreground underline-offset-4 hover:underline ${focus}`}
                              onClick={() => settle(item(), "done")}
                            >
                              {t(msg("I replied somewhere else"))}
                            </button>
                          </div>
                        </div>
                      )}
                    </Show>
                  </li>
                )
              }}
            </For>
          </ol>
        </Show>

        <Show when={undo()}>
          {(last) => (
            <div
              role="status"
              class="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-background/95 px-5 py-3 text-sm backdrop-blur sm:px-6"
              data-testid="owed-undo"
            >
              <span class="min-w-0 truncate text-muted-foreground">
                {last().label}
              </span>
              <button
                type="button"
                class={`min-h-9 shrink-0 rounded-full px-3 font-medium hover:bg-muted ${focus}`}
                onClick={undoLast}
              >
                {t(msg("Undo"))}
              </button>
            </div>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
