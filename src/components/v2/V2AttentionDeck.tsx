import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  onCleanup,
  Show,
} from "solid-js"
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Menu,
  Search,
} from "@/components/v2/V2AppIcons"
import { useAuth } from "@/hooks/useAuth"
import {
  loadDismissedCardIDs,
  saveDismissedCardIDs,
} from "@/components/v2/v2DismissedCards"
import {
  addV2CardReceipt,
  clearV2CardSelection,
  selectV2Card,
  setV2CardAttentionCount,
  v2CardReceiptList,
  v2CardSurfaceView,
  v2SelectedCardID,
} from "@/components/v2/v2CardSurfaceState"

export type V2AttentionCardControls = {
  dismiss: () => void
  later: () => void
  /**
   * Record a receipt but keep the card in the drawer. Cards leave only when
   * the user dismisses them, so acting on one must not make it disappear out
   * from under the person who just acted.
   */
  acknowledge: (receipt: {
    title: string
    detail: string
    href?: string
  }) => void
  resolve: (receipt?: { title: string; detail: string; href?: string }) => void
  background: (receipt: {
    title: string
    detail: string
    href?: string
  }) => void
}

export type V2AttentionCard = {
  id: string
  kind: string
  conversationThreadID?: string
  metadata: Accessor<{
    eyebrow: string
    title: string
    status: string
    complete: boolean
  }>
  render: (controls: V2AttentionCardControls) => JSX.Element
}

type PointerSession = {
  id: number
  startX: number
  startY: number
  dragging: boolean
}

const DRAG_COMMIT_PX = 82

export type V2AttentionCardDisposition = "dismissed" | "completed"

type V2AttentionDeckProps = {
  cards: V2AttentionCard[]
  cardsPending?: boolean
  startingSearch?: boolean
  onActiveCardChange?: (card: V2AttentionCard | undefined) => void
  onDismissCard?: (
    card: V2AttentionCard,
    disposition: V2AttentionCardDisposition
  ) => boolean | void | Promise<boolean | void>
  onQueueEmpty?: () => void
}

export const V2AttentionDeck: Component<V2AttentionDeckProps> = (props) => {
  const [queueIds, setQueueIds] = createSignal<string[]>([])
  // Cards are re-derived from message history on every load, so dismissal has
  // to be recorded or a dismissed card returns on refresh — and now that the
  // drawer stacks resolved cards too, every card ever cleared would return.
  const { user } = useAuth()
  const userID = (): string => user()?.uid ?? ""
  const [dismissedIds, setDismissedIds] = createSignal<Set<string>>(
    loadDismissedCardIDs(userID())
  )

  // Auth resolves after first render, and switching accounts must not carry
  // one user's dismissals into another's drawer.
  createEffect(() => {
    setDismissedIds(loadDismissedCardIDs(userID()))
  })
  const [menuOpen, setMenuOpen] = createSignal(false)
  const [dragX, setDragX] = createSignal(0)
  const [dragging, setDragging] = createSignal(false)
  let pointerSession: PointerSession | null = null

  const cardsById = createMemo(
    () => new Map(props.cards.map((card) => [card.id, card]))
  )
  const activeId = createMemo(() => queueIds()[0] ?? "")

  /**
   * Position of the active card in a stable order, for the "N of M" readout.
   *
   * The queue rotates — later() moves the front card to the back — so the
   * active card is always queueIds()[0] and indexing into it always reported
   * "1 of N". Paging changed the card while the counter insisted you had not
   * moved. Card arrival order does not rotate, so it can be counted against.
   */
  const activePosition = createMemo(() => {
    const stable = props.cards
      .map((card) => card.id)
      .filter((id) => !dismissedIds().has(id))
    const index = stable.indexOf(activeId())
    return { index: index === -1 ? 0 : index + 1, total: stable.length }
  })

  // Selecting a dismissed card revives it. A chat chip (or the sent bubble's
  // provenance chip) targets a specific card; if the user dismissed it, the
  // drawer used to open on a count with nothing in it. Selection is an
  // explicit "show me that card again", so the dismissal yields.
  createEffect(() => {
    const selected = v2SelectedCardID()
    if (!selected || !dismissedIds().has(selected)) return
    if (!props.cards.some((card) => card.id === selected)) return
    setDismissedIds((current) => {
      const next = new Set(current)
      next.delete(selected)
      saveDismissedCardIDs(userID(), next)
      return next
    })
  })

  createEffect(() => {
    const available = props.cards
      .map((card) => card.id)
      .filter((id) => !dismissedIds().has(id))
    setQueueIds((current) => {
      let next = [
        ...current.filter((id) => available.includes(id)),
        ...available.filter((id) => !current.includes(id)),
      ]
      const selected = v2SelectedCardID()
      if (selected && next.includes(selected) && next[0] !== selected) {
        next = [selected, ...next.filter((id) => id !== selected)]
      } else if (
        selected &&
        !props.cardsPending &&
        !available.includes(selected)
      ) {
        clearV2CardSelection()
      } else if (!selected && v2CardSurfaceView() === "cards") {
        const attentionID = next.find(
          (id) => !cardsById().get(id)?.conversationThreadID
        )
        if (attentionID && next[0] !== attentionID) {
          next = [attentionID, ...next.filter((id) => id !== attentionID)]
        }
      }
      return next.length === current.length &&
        next.every((id, index) => id === current[index])
        ? current
        : next
    })
  })

  createEffect(() => setV2CardAttentionCount(queueIds().length))
  onCleanup(() => setV2CardAttentionCount(0))

  createEffect(() => {
    if (v2CardSurfaceView() !== "cards") return
    const card = cardsById().get(activeId())
    if (card?.conversationThreadID) selectV2Card(card.id)
    props.onActiveCardChange?.(card)
  })

  const resetDrag = (): void => {
    pointerSession = null
    setDragging(false)
    setDragX(0)
  }

  const dismiss = (
    id = activeId(),
    disposition: V2AttentionCardDisposition = "dismissed"
  ): void => {
    if (!id) return
    const card = cardsById().get(id)
    const currentQueue = queueIds()
    const emptiedQueue = currentQueue.length === 1 && currentQueue[0] === id
    setDismissedIds((current) => {
      const next = new Set([...current, id])
      saveDismissedCardIDs(userID(), next)
      return next
    })
    setQueueIds((current) => current.filter((candidate) => candidate !== id))
    setMenuOpen(false)
    resetDrag()
    if (!card || !props.onDismissCard) {
      if (emptiedQueue) props.onQueueEmpty?.()
      return
    }
    void Promise.resolve(props.onDismissCard(card, disposition)).then(
      (dismissed) => {
        if (dismissed === false) {
          // The backend refused the dismissal, so it must not persist either.
          setDismissedIds((current) => {
            const next = new Set(current)
            next.delete(id)
            saveDismissedCardIDs(userID(), next)
            return next
          })
          return
        }
        if (emptiedQueue && queueIds().length === 0) props.onQueueEmpty?.()
      }
    )
  }

  const later = (id = activeId()): void => {
    if (!id) return
    setQueueIds((current) => {
      if (current.length <= 1 || current[0] !== id) return current
      return [...current.slice(1), id]
    })
    setMenuOpen(false)
    resetDrag()
  }

  // later() rotates front-to-back; this is its inverse, so the explicit
  // Previous control can reach a card the user has just paged past.
  const previous = (): void => {
    setQueueIds((current) => {
      if (current.length <= 1) return current
      const last = current[current.length - 1]
      return [last, ...current.slice(0, -1)]
    })
    setMenuOpen(false)
    resetDrag()
  }

  const acknowledge = (
    id: string,
    receipt: { title: string; detail: string; href?: string }
  ): void => {
    addV2CardReceipt({ id: `ack:${id}`, ...receipt })
  }

  const resolve = (
    id: string,
    receipt?: { title: string; detail: string; href?: string }
  ): void => {
    if (receipt) {
      addV2CardReceipt({
        id: `receipt:${id}`,
        ...receipt,
      })
    }
    dismiss(id, "completed")
  }

  const background = (
    id: string,
    receipt: { title: string; detail: string; href?: string }
  ): void => {
    addV2CardReceipt({
      id: `background:${id}`,
      ...receipt,
    })
    dismiss(id)
  }

  const controlsFor = (id: string): V2AttentionCardControls => ({
    dismiss: () => dismiss(id),
    later: () => later(id),
    resolve: (receipt) => resolve(id, receipt),
    acknowledge: (receipt) => acknowledge(id, receipt),
    background: (receipt) => background(id, receipt),
  })

  const onPointerDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement
    if (target.closest("button, a, input, textarea, select, [role='button']")) {
      return
    }
    pointerSession = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (!pointerSession || pointerSession.id !== event.pointerId) return
    const deltaX = event.clientX - pointerSession.startX
    const deltaY = event.clientY - pointerSession.startY
    if (!pointerSession.dragging) {
      if (Math.abs(deltaY) > Math.abs(deltaX) || Math.abs(deltaX) < 7) return
      pointerSession.dragging = true
      setDragging(true)
    }
    setDragX(deltaX)
  }

  const onPointerEnd = (event: PointerEvent): void => {
    if (!pointerSession || pointerSession.id !== event.pointerId) return
    const deltaX = dragX()
    const card = cardsById().get(activeId())
    if (deltaX <= -DRAG_COMMIT_PX) {
      dismiss()
    } else if (deltaX >= DRAG_COMMIT_PX) {
      if (card?.metadata().complete) resolve(card.id)
      else later()
    } else {
      resetDrag()
    }
  }

  return (
    <section
      id="v2-attention-card-surface"
      class="v2-attention-surface"
      classList={{ "is-active": v2CardSurfaceView() === "cards" }}
      aria-label="Cards"
      aria-hidden={v2CardSurfaceView() !== "cards"}
      inert={v2CardSurfaceView() !== "cards" ? true : undefined}
    >
      <div class="v2-attention-toolbar">
        <span aria-live="polite">
          {queueIds().length} {queueIds().length === 1 ? "Card" : "Cards"}
        </span>
        <Show when={queueIds().length > 1}>
          <div class="v2-attention-nav" aria-label="Card navigation">
            <button
              type="button"
              class="v2-attention-nav-button"
              aria-label="Previous card"
              onClick={previous}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <span class="v2-attention-nav-position" aria-live="polite">
              {activePosition().index} of {activePosition().total}
            </span>
            <button
              type="button"
              class="v2-attention-nav-button"
              aria-label="Next card"
              onClick={() => later()}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </Show>
      </div>
      <Show
        when={!props.cardsPending && queueIds().length > 0}
        fallback={
          <div class="v2-attention-empty" role="status">
            <span class="v2-attention-empty-mark" aria-hidden="true">
              {props.cardsPending ? <Menu /> : <Search />}
            </span>
            {/* This drawer holds the cards Ditto builds during a chat. It
                used to also hold Search conversations, and the copy still
                pointed there — telling someone to press Search for cards that
                Search no longer puts here. */}
            <strong>
              {props.cardsPending ? "Loading cards" : "No cards yet"}
            </strong>
            <span>
              {props.cardsPending
                ? "Restoring your cards."
                : "When Ditto builds something you can act on, it appears here."}
            </span>
          </div>
        }
      >
        <div
          class="v2-attention-deck"
          style={{
            "--v2-deck-drag": `${Math.min(Math.abs(dragX()) / 140, 1)}`,
          }}
        >
          <Show when={queueIds().length > 2}>
            <div class="v2-attention-peek is-back" aria-hidden="true" />
          </Show>
          <Show when={queueIds().length > 1}>
            <div class="v2-attention-peek" aria-hidden="true" />
          </Show>

          <For each={props.cards}>
            {(card) => {
              const active = () => card.id === activeId()
              const metadata = card.metadata
              return (
                <article
                  class="v2-attention-card"
                  classList={{
                    "is-active": active(),
                    "is-dragging": active() && dragging(),
                  }}
                  style={
                    active()
                      ? {
                          transform: `translateX(${dragX()}px) rotate(${dragX() / 34}deg)`,
                          opacity: String(
                            Math.max(0.35, 1 - Math.abs(dragX()) / 310)
                          ),
                        }
                      : undefined
                  }
                  aria-hidden={!active()}
                  inert={!active() ? true : undefined}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerEnd}
                  onPointerCancel={resetDrag}
                >
                  <span
                    class="v2-attention-drag-label is-left"
                    aria-hidden="true"
                  >
                    Dismiss
                  </span>
                  <span
                    class="v2-attention-drag-label is-right"
                    aria-hidden="true"
                  >
                    {metadata().complete ? "File" : "Later"}
                  </span>
                  <header class="v2-attention-card-header">
                    <div>
                      <span class="v2-attention-eyebrow">
                        {metadata().eyebrow}
                      </span>
                      <h2>{metadata().title}</h2>
                    </div>
                    <span class="v2-attention-status">{metadata().status}</span>
                    <button
                      type="button"
                      class="v2-attention-menu-button"
                      aria-label="Card actions"
                      aria-expanded={active() && menuOpen()}
                      onClick={() => setMenuOpen((open) => !open)}
                    >
                      <Menu />
                    </button>
                  </header>
                  <Show when={active() && menuOpen()}>
                    <div class="v2-attention-menu" role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() =>
                          metadata().complete
                            ? resolve(card.id)
                            : later(card.id)
                        }
                      >
                        {metadata().complete ? "File receipt" : "Send to back"}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => dismiss(card.id)}
                      >
                        Dismiss card
                      </button>
                    </div>
                  </Show>
                  <div class="v2-attention-card-body">
                    {card.render(controlsFor(card.id))}
                  </div>
                </article>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
  )
}

export const V2CardReceipts: Component = () => (
  <Show when={v2CardReceiptList().length > 0}>
    <div class="v2-card-receipt-list" aria-label="Recent Ditto results">
      <For each={v2CardReceiptList()}>
        {(receipt) => (
          <button
            type="button"
            class="v2-card-chat-receipt"
            onClick={() => {
              if (receipt.href) window.location.assign(receipt.href)
            }}
          >
            <span class="v2-card-chat-receipt-mark" aria-hidden="true">
              <Check />
            </span>
            <span class="v2-card-chat-receipt-copy">
              <strong>{receipt.title}</strong>
              <span>{receipt.detail}</span>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        )}
      </For>
    </div>
  </Show>
)

export function shouldShowV2GenerativeCardDemo(href: string): boolean {
  return new URL(href).searchParams.get("card-demo") === "1"
}

export function createV2GenerativeCardDemo(): V2AttentionCard[] {
  const [sendPhase, setSendPhase] = createSignal<
    "review" | "working" | "complete"
  >("review")
  const [sendBackgrounded, setSendBackgrounded] = createSignal(false)
  const [showSources, setShowSources] = createSignal(false)
  const [reviewPhase, setReviewPhase] = createSignal<
    "summary" | "sources" | "complete"
  >("summary")
  const [calendarPhase, setCalendarPhase] = createSignal<
    "summary" | "choose" | "complete"
  >("summary")
  const [selectedTime, setSelectedTime] = createSignal("11:30")
  let sendTimer: ReturnType<typeof setTimeout> | undefined
  const resolutionTimers = new Set<ReturnType<typeof setTimeout>>()
  onCleanup(() => {
    clearTimeout(sendTimer)
    resolutionTimers.forEach(clearTimeout)
  })

  const resolveAfterFeedback = (
    controls: V2AttentionCardControls,
    receipt: { title: string; detail: string; href?: string }
  ): void => {
    const timer = setTimeout(() => {
      resolutionTimers.delete(timer)
      controls.resolve(receipt)
    }, 420)
    resolutionTimers.add(timer)
  }

  const sendReceipt = {
    title: "Sent to Omar",
    detail: "Northstar Q3 review v7 · Slack",
  }
  const startSend = (controls: V2AttentionCardControls): void => {
    setSendPhase("working")
    clearTimeout(sendTimer)
    sendTimer = setTimeout(() => {
      setSendPhase("complete")
      if (sendBackgrounded()) {
        addV2CardReceipt({
          id: "background:demo:send-board-deck",
          ...sendReceipt,
        })
      } else {
        resolveAfterFeedback(controls, sendReceipt)
      }
    }, 2600)
  }

  return [
    {
      id: "demo:send-board-deck",
      kind: "artifact_review_proposal",
      metadata: () => ({
        eyebrow: "SLACK · OMAR",
        title: "Send the final deck",
        status:
          sendPhase() === "review"
            ? "Needs you"
            : sendPhase() === "working"
              ? "Working"
              : "Complete",
        complete: sendPhase() === "complete",
      }),
      render: (controls) => (
        <>
          <ReviewArtifact
            mode={sendPhase()}
            showSources={showSources()}
            onToggleSources={() => setShowSources((value) => !value)}
          />
          <div class="v2-attention-action-row">
            <Show
              when={sendPhase() === "review"}
              fallback={
                <Show
                  when={sendPhase() === "working"}
                  fallback={
                    <button
                      type="button"
                      class="v2-attention-primary"
                      onClick={() => controls.resolve(sendReceipt)}
                    >
                      Done
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="v2-attention-primary"
                    onClick={() => {
                      setSendBackgrounded(true)
                      controls.background({
                        title: "Sending in background",
                        detail: "Northstar Q3 review v7 · Slack",
                      })
                    }}
                  >
                    Run in background
                  </button>
                </Show>
              }
            >
              <button
                type="button"
                class="v2-attention-secondary"
                onClick={() => setShowSources((value) => !value)}
              >
                {showSources() ? "Hide sources" : "Inspect sources"}
              </button>
              <button
                type="button"
                class="v2-attention-primary"
                onClick={() => startSend(controls)}
              >
                Approve &amp; send
              </button>
            </Show>
          </div>
        </>
      ),
    },
    {
      id: "demo:review-board-changes",
      kind: "artifact_review_proposal",
      metadata: () => ({
        eyebrow: "FILES + SLACK",
        title: "Review three changes",
        status: reviewPhase() === "complete" ? "Complete" : "Needs you",
        complete: reviewPhase() === "complete",
      }),
      render: (controls) => (
        <>
          <div class="v2-attention-content">
            <ChangeList exactSources={reviewPhase() === "sources"} />
            <Show when={reviewPhase() === "sources"}>
              <div class="v2-attention-note">
                <Check />
                <span>
                  Each change links to its exact source. Only these three items
                  are being reviewed.
                </span>
              </div>
            </Show>
            <Show when={reviewPhase() === "complete"}>
              <div class="v2-attention-complete">
                <span>
                  <Check />
                </span>
                <strong>Review complete</strong>
                <small>Three changes reviewed · four sources preserved</small>
              </div>
            </Show>
          </div>
          <div class="v2-attention-action-row">
            <button
              type="button"
              class="v2-attention-primary"
              onClick={() => {
                if (reviewPhase() === "summary") setReviewPhase("sources")
                else if (reviewPhase() === "sources") {
                  setReviewPhase("complete")
                  resolveAfterFeedback(controls, {
                    title: "Board changes reviewed",
                    detail: "3 changes · 4 source links",
                  })
                } else
                  controls.resolve({
                    title: "Board changes reviewed",
                    detail: "3 changes · 4 source links",
                  })
              }}
            >
              {reviewPhase() === "summary"
                ? "Inspect sources"
                : reviewPhase() === "sources"
                  ? "Mark reviewed"
                  : "Done"}
            </button>
          </div>
        </>
      ),
    },
    {
      id: "demo:calendar-conflict",
      kind: "calendar_proposal",
      metadata: () => ({
        eyebrow: "CALENDAR · OMAR",
        title: "Resolve a 1:1 conflict",
        status: calendarPhase() === "complete" ? "Complete" : "Needs you",
        complete: calendarPhase() === "complete",
      }),
      render: (controls) => (
        <>
          <div class="v2-attention-content">
            <Show
              when={calendarPhase() === "choose"}
              fallback={
                <Show
                  when={calendarPhase() === "complete"}
                  fallback={
                    <>
                      <p>
                        Your 10:30 board call overlaps Omar by 20 minutes. Three
                        nearby times are open.
                      </p>
                      <div class="v2-attention-object-row">
                        <span>
                          <CalendarClock />
                        </span>
                        <div>
                          <strong>Omar 1:1 · 10:30 AM</strong>
                          <small>20 minute overlap</small>
                        </div>
                        <ChevronRight />
                      </div>
                    </>
                  }
                >
                  <div class="v2-attention-complete">
                    <span>
                      <Check />
                    </span>
                    <strong>Conflict resolved</strong>
                    <small>Omar 1:1 moved to {selectedTime()}</small>
                  </div>
                </Show>
              }
            >
              <p>Choose a nearby opening. Only the Omar 1:1 will move.</p>
              <div
                class="v2-attention-time-options"
                aria-label="Choose a new time"
              >
                <For each={["11:30", "1:00", "3:30"]}>
                  {(time) => (
                    <button
                      type="button"
                      aria-pressed={selectedTime() === time}
                      onClick={() => setSelectedTime(time)}
                    >
                      {time}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <div class="v2-attention-action-row">
            <button
              type="button"
              class="v2-attention-primary"
              onClick={() => {
                if (calendarPhase() === "summary") setCalendarPhase("choose")
                else if (calendarPhase() === "choose") {
                  setCalendarPhase("complete")
                  resolveAfterFeedback(controls, {
                    title: "Omar 1:1 moved",
                    detail: `${selectedTime()} · Calendar`,
                  })
                } else
                  controls.resolve({
                    title: "Omar 1:1 moved",
                    detail: `${selectedTime()} · Calendar`,
                  })
              }}
            >
              {calendarPhase() === "summary"
                ? "Choose a time"
                : calendarPhase() === "choose"
                  ? `Move to ${selectedTime()}`
                  : "Done"}
            </button>
          </div>
        </>
      ),
    },
  ]
}

const ChangeList: Component<{ exactSources: boolean }> = (props) => (
  <div class="v2-attention-change-list" aria-label="Changes in Northstar Q3">
    <ChangeRow
      label="Revenue forecast"
      source={props.exactSources ? "Finance sheet · Cell F18" : "Changed in v7"}
      before="$11.7M"
      after="$12.4M"
    />
    <ChangeRow
      label="Enterprise launch"
      source={props.exactSources ? "Slack · Omar’s decision" : "Changed in v7"}
      before="Sep 30"
      after="Sep 12"
    />
    <ChangeRow
      label="Hiring plan"
      source={props.exactSources ? "Headcount plan · Page 4" : "Changed in v7"}
      before="0"
      after="2 roles"
    />
  </div>
)

const ChangeRow: Component<{
  label: string
  source: string
  before: string
  after: string
}> = (props) => (
  <div class="v2-attention-change-row">
    <div>
      <strong>{props.label}</strong>
      <span>{props.source}</span>
    </div>
    <div class="v2-attention-change-value">
      <del>{props.before}</del> → {props.after}
    </div>
  </div>
)

const ReviewArtifact: Component<{
  mode: "review" | "working" | "complete"
  showSources: boolean
  onToggleSources: () => void
}> = (props) => (
  <div class="v2-attention-artifact">
    <div class="v2-attention-artifact-top">
      <strong>Northstar Q3</strong>
      <span>
        {props.mode === "review"
          ? "v7 · Omar · View only"
          : props.mode === "working"
            ? "Uploading · 72%"
            : "Sent · Just now"}
      </span>
    </div>
    <Show when={props.mode === "working"}>
      <div
        class="v2-attention-progress"
        role="progressbar"
        aria-label="Uploading and sending to Omar"
        aria-valuenow="72"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <span />
      </div>
    </Show>
    <div class="v2-attention-artifact-title">
      <span>Board review · Slack · Omar</span>
      <h3>Growth without slipping the launch</h3>
    </div>
    <button
      type="button"
      class="v2-attention-file-row"
      onClick={props.onToggleSources}
      aria-label="Toggle exact sources for the reviewed changes"
    >
      <span>
        <FileText />
      </span>
      <strong>Reviewing version 7</strong>
      <small>
        {props.showSources ? "Exact sources shown" : "3 material changes"}
      </small>
    </button>
    <ChangeList exactSources={props.showSources} />
  </div>
)
