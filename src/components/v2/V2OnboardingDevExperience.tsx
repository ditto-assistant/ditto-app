import {
  createEffect,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  DittoGestureCoach,
  DittoStepDots,
  DittoSwipeStamp,
  PixelWaterGrid,
} from "@/components/brand"
import { V2Glyph, V2Icon, V2Wordmark } from "@/components/v2/V2Brand"
import V2OnboardingSourceMark, {
  type V2OnboardingSource,
} from "@/components/v2/V2OnboardingSourceMark"
import {
  buildV2OnboardingAgentPrompt,
  deactivateV2OnboardingDevMode,
  setV2OnboardingDevStep,
  V2_ONBOARDING_STEP_COUNT,
  v2OnboardingDevRun,
  v2OnboardingDevStep,
} from "@/components/v2/v2OnboardingDevState"
import {
  type ComposeSubmitReceipt,
  useComposeContext,
} from "@/contexts/ComposeContext"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"

interface V2OnboardingDevExperienceProps {
  liveConversation: JSX.Element
  hasLiveMessages: boolean
}

type ConnectionStep = 4 | 5 | 6
type DeckState = "entry" | "saved"
type ActionState = "idle" | "kept" | "created"

const STEP_LABELS = [
  "Boot",
  "Main Ditto",
  "Welcome",
  "Setup deck",
  "Connect chats",
  "Connect files",
  "Connect accounts",
  "Activate",
  "Notifications",
  "Unlock",
  "Confirm",
] as const

const CONNECTIONS: Record<
  ConnectionStep,
  {
    eyebrow: string
    title: string
    intro: string
    body: string
    sources: readonly V2OnboardingSource[]
    disclaimer: string
  }
> = {
  4: {
    eyebrow: "Chats",
    title: "Connect your chats",
    intro:
      "Start with the chats people use most. The visible set stays intentionally small; more channels live in the connection picker.",
    body: "Telegram, Slack, Messages, and Gmail become one usable conversation context.",
    sources: ["telegram", "slack", "messages", "gmail"],
    disclaimer: "Preview only · no chat connected yet",
  },
  5: {
    eyebrow: "Files",
    title: "Connect your files",
    intro:
      "Next, choose the file sources Ditto can organize. Popular sources stay visible; the picker holds the long tail.",
    body: "Drive, Dropbox, Docs, Sheets, GitHub, and local Files resolve into one organized surface.",
    sources: ["drive", "dropbox", "docs", "sheets", "github", "files"],
    disclaimer: "Preview only · no files moved",
  },
  6: {
    eyebrow: "Accounts",
    title: "Connect your accounts",
    intro:
      "Finally, connect the accounts and developer agents that should be available in chat. These are the real connection families Ditto exposes today.",
    body: "Google, GitHub, Claude Code, OpenClaw, MCP clients, and more stay behind one account picker.",
    sources: ["google", "github", "claude", "openclaw", "mcp", "more"],
    disclaimer: "Preview only · no account connected",
  },
}

const INITIAL_VISIBLE_MESSAGE = "Hey Ditto, let’s get started."
const INITIAL_AGENT_INSTRUCTION =
  "Start Ditto's new-user onboarding with me in this live chat. Treat the workspace as visually empty for this local preview, keep the conversation usable, do not claim any service is connected, briefly welcome me, then call ui_action with action show_onboarding_step and target welcome."

const STEP_AGENT_PROMPTS: Partial<
  Record<number, { visible: string; instruction: string }>
> = {
  3: {
    visible: "Show me the setup deck.",
    instruction:
      "Introduce the five-card setup deck, then call ui_action with action show_onboarding_step and target setup-deck. Do not claim anything is connected.",
  },
  4: {
    visible: "Let’s review chat connections.",
    instruction:
      "Explain the Connect chats privacy boundary without claiming a connection, then call ui_action with action show_onboarding_step and target connect-chats.",
  },
  5: {
    visible: "Let’s review file connections.",
    instruction:
      "Explain what Connect files would request without accessing or moving real files, then call ui_action with action show_onboarding_step and target connect-files.",
  },
  6: {
    visible: "Let’s review account connections.",
    instruction:
      "Explain account approval and permission scope without claiming a connection, then call ui_action with action show_onboarding_step and target connect-accounts.",
  },
  7: {
    visible: "Show me the optional activation step.",
    instruction:
      "Explain optional recovery activation without inventing an email, phone, or verification result, then call ui_action with action show_onboarding_step and target activate.",
  },
  8: {
    visible: "Show me the notification controls.",
    instruction:
      "Explain the optional notification boundary and that denial does not block onboarding, then call ui_action with action show_onboarding_step and target notifications.",
  },
  9: {
    visible: "Can we finish setup later?",
    instruction:
      "Confirm that setup persists as a compact object in this conversation while the composer stays usable, then call ui_action with action show_onboarding_step and target unlock.",
  },
  10: {
    visible: "Organize the files from this chat.",
    instruction:
      "Explain that the conversation stays live and only the proposed consequential tool action needs inline confirmation. Do not create a task. Call ui_action with action show_onboarding_step and target confirm.",
  },
}

export const V2_ONBOARDING_START_PROMPT_PREFIX =
  "Start Ditto's new-user onboarding with me in this live chat."

export default function V2OnboardingDevExperience(
  props: V2OnboardingDevExperienceProps
) {
  const compose = useComposeContext()
  const activeGraph = useActiveGraphState()
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)")
  const [deckState, setDeckState] = createSignal<DeckState>("entry")
  const [connectionResultVisible, setConnectionResultVisible] =
    createSignal(false)
  const [activationValue, setActivationValue] = createSignal("")
  const [activationStatus, setActivationStatus] = createSignal("")
  const [notificationStatus, setNotificationStatus] = createSignal("")
  const [actionState, setActionState] = createSignal<ActionState>("idle")
  const [livePromptAttempted, setLivePromptAttempted] = createSignal(false)
  const [liveAgentUnavailable, setLiveAgentUnavailable] = createSignal(false)
  const [liveSubmitReceipt, setLiveSubmitReceipt] =
    createSignal<ComposeSubmitReceipt | null>(null)
  const [liveStartRequested, setLiveStartRequested] = createSignal(false)
  const [deckOffset, setDeckOffset] = createSignal(0)
  const [deckDragging, setDeckDragging] = createSignal(false)
  let dragStartX = 0
  let bootTimer: ReturnType<typeof setTimeout> | undefined
  let welcomeTimer: ReturnType<typeof setTimeout> | undefined
  let liveAgentTimer: ReturnType<typeof setTimeout> | undefined
  let connectionTimer: ReturnType<typeof setTimeout> | undefined

  const sendLivePrompt = async (
    visibleMessage: string,
    instruction: string
  ): Promise<ComposeSubmitReceipt> => {
    if (compose.isWaitingForResponse()) {
      const receipt: ComposeSubmitReceipt = {
        status: "blocked",
        reason: "Ditto is already responding.",
      }
      setLiveSubmitReceipt(receipt)
      return receipt
    }

    const previousDraft = compose.message()
    const safePreviousDraft = previousDraft.includes(
      V2_ONBOARDING_START_PROMPT_PREFIX
    )
      ? ""
      : previousDraft
    setLivePromptAttempted(true)
    setLiveAgentUnavailable(false)
    compose.setMessage(
      buildV2OnboardingAgentPrompt(visibleMessage, instruction)
    )
    requestMainAgent()
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const receipt = await compose.handleSubmit()
    setLiveSubmitReceipt(receipt)

    clearTimeout(liveAgentTimer)
    if (receipt.status === "started" || receipt.status === "completed") {
      liveAgentTimer = setTimeout(() => {
        if (!props.hasLiveMessages && !compose.isWaitingForResponse()) {
          setLiveAgentUnavailable(true)
        }
      }, 12_000)
    } else if (receipt.status !== "queued") {
      setLiveAgentUnavailable(true)
      compose.setMessage(safePreviousDraft)
    }
    return receipt
  }

  const startLiveOnboarding = (): Promise<ComposeSubmitReceipt> =>
    sendLivePrompt(INITIAL_VISIBLE_MESSAGE, INITIAL_AGENT_INSTRUCTION)

  createEffect(
    on(v2OnboardingDevRun, () => {
      clearTimeout(bootTimer)
      clearTimeout(welcomeTimer)
      clearTimeout(liveAgentTimer)
      clearTimeout(connectionTimer)
      setDeckState("entry")
      setConnectionResultVisible(false)
      setActivationValue("")
      setActivationStatus("")
      setNotificationStatus("")
      setActionState("idle")
      setLivePromptAttempted(false)
      setLiveAgentUnavailable(false)
      setLiveSubmitReceipt(null)
      setLiveStartRequested(false)
      setDeckOffset(0)
      if (compose.message().includes(V2_ONBOARDING_START_PROMPT_PREFIX)) {
        compose.setMessage("")
      }
      setV2OnboardingDevStep(0)
      bootTimer = setTimeout(() => setV2OnboardingDevStep(1), 650)
      welcomeTimer = setTimeout(() => setLiveStartRequested(true), 1150)
    })
  )

  createEffect(() => {
    if (
      liveStartRequested() &&
      !livePromptAttempted() &&
      activeGraph().status === "main"
    ) {
      void startLiveOnboarding()
    }
  })

  createEffect(() => {
    if (props.hasLiveMessages) setLiveAgentUnavailable(false)
  })

  createEffect(
    on(v2OnboardingDevStep, (step) => {
      clearTimeout(connectionTimer)
      if (step < 4 || step > 6) {
        setConnectionResultVisible(false)
        return
      }
      setConnectionResultVisible(false)
      connectionTimer = setTimeout(
        () => setConnectionResultVisible(true),
        reduceMotion() ? 0 : 4700
      )
    })
  )

  onCleanup(() => {
    clearTimeout(bootTimer)
    clearTimeout(welcomeTimer)
    clearTimeout(liveAgentTimer)
    clearTimeout(connectionTimer)
  })

  const previewStep = (step: number): void => {
    setV2OnboardingDevStep(step)
  }

  const requestAgentStep = (step: number): void => {
    setV2OnboardingDevStep(step)
    const prompt = STEP_AGENT_PROMPTS[step]
    if (prompt) void sendLivePrompt(prompt.visible, prompt.instruction)
  }

  const liveAgentStatus = (): string => {
    if (liveAgentUnavailable()) {
      return liveSubmitReceipt()?.reason || "Live Ditto did not answer"
    }
    if (liveSubmitReceipt()?.status === "queued")
      return "Queued with live Ditto"
    if (
      compose.isWaitingForResponse() ||
      liveSubmitReceipt()?.status === "started"
    ) {
      return "Ditto is responding in the real chat"
    }
    if (livePromptAttempted() && !props.hasLiveMessages) {
      return "Connecting to live Ditto"
    }
    return "The chat stays open through setup"
  }

  const retryConnectionPreview = (): void => {
    clearTimeout(connectionTimer)
    setConnectionResultVisible(false)
    connectionTimer = setTimeout(
      () => setConnectionResultVisible(true),
      reduceMotion() ? 0 : 4700
    )
  }

  const saveDeck = (): void => {
    setDeckOffset(-720)
    setTimeout(() => {
      setDeckState("saved")
      setDeckOffset(0)
    }, 220)
  }

  const reviewDeck = (): void => {
    setDeckOffset(720)
    setTimeout(() => requestAgentStep(4), 220)
  }

  const releaseDeck = (event: PointerEvent): void => {
    if (!deckDragging()) return
    setDeckDragging(false)
    const delta = event.clientX - dragStartX
    if (delta > 78) {
      reviewDeck()
      return
    }
    if (delta < -78) {
      saveDeck()
      return
    }
    setDeckOffset(0)
  }

  return (
    <section
      class="v2-onboarding-dev-experience"
      aria-label="New user onboarding design preview"
    >
      <header class="v2-onboarding-dev-toolbar">
        <div>
          <span>Local design tool</span>
          <strong>
            {String(v2OnboardingDevStep() + 1).padStart(2, "0")} /{" "}
            {V2_ONBOARDING_STEP_COUNT} · {STEP_LABELS[v2OnboardingDevStep()]}
          </strong>
        </div>
        <nav aria-label="Onboarding preview states">
          <For each={STEP_LABELS}>
            {(label, index) => (
              <button
                type="button"
                aria-label={`Show ${label}`}
                aria-current={
                  v2OnboardingDevStep() === index() ? "step" : undefined
                }
                classList={{
                  "is-active": v2OnboardingDevStep() === index(),
                }}
                onClick={() => previewStep(index())}
              />
            )}
          </For>
        </nav>
        <button
          type="button"
          class="v2-onboarding-dev-exit"
          onClick={deactivateV2OnboardingDevMode}
        >
          Exit preview
        </button>
      </header>

      <div class="v2-onboarding-dev-canvas">
        <PixelWaterGrid class="v2-onboarding-water" />

        <Switch>
          <Match when={v2OnboardingDevStep() === 0}>
            <div class="v2-onboarding-boot" aria-live="polite">
              <V2Wordmark label="Ditto" />
              <p>Preparing Main Ditto</p>
            </div>
          </Match>

          <Match when={v2OnboardingDevStep() === 1}>
            <div class="v2-onboarding-shell-arrival" aria-live="polite">
              <V2Glyph
                label="Ditto"
                thinking={compose.isWaitingForResponse()}
              />
              <h2>You can message me now.</h2>
              <p>
                Setup will arrive as optional blocks inside this conversation,
                so it never gets between us.
              </p>
              <small>{liveAgentStatus()}</small>
              <Show when={liveAgentUnavailable()}>
                <button
                  type="button"
                  class="v2-onboarding-agent-retry"
                  onClick={() => void startLiveOnboarding()}
                >
                  Retry live Ditto
                </button>
              </Show>
              <button
                type="button"
                class="v2-onboarding-text-action"
                onClick={() => requestAgentStep(2)}
              >
                Continue preview
              </button>
            </div>
          </Match>

          <Match when={v2OnboardingDevStep() >= 2}>
            <div class="v2-onboarding-live-chat">
              <div class="v2-onboarding-thread-status">
                <V2Glyph thinking={compose.isWaitingForResponse()} />
                <span>
                  <strong>Live Ditto agent</strong>
                  <small>{liveAgentStatus()}</small>
                </span>
                <Show when={liveAgentUnavailable()}>
                  <button
                    type="button"
                    onClick={() => void startLiveOnboarding()}
                  >
                    Retry
                  </button>
                </Show>
              </div>

              <Show when={props.hasLiveMessages}>
                <div class="v2-onboarding-live-turns">
                  {props.liveConversation}
                </div>
              </Show>

              <Switch>
                <Match when={v2OnboardingDevStep() === 2}>
                  <WelcomeMoment onContinue={() => requestAgentStep(3)} />
                </Match>

                <Match when={v2OnboardingDevStep() === 3}>
                  <section class="v2-onboarding-moment" aria-label="Setup deck">
                    <DittoTurn>
                      <p>
                        I prepared five setup cards. Review them now, or save
                        the whole deck for later. You can keep chatting either
                        way.
                      </p>
                      <Show
                        when={deckState() === "entry"}
                        fallback={
                          <button
                            type="button"
                            class="v2-onboarding-collapsed-object"
                            onClick={() => setDeckState("entry")}
                          >
                            <span class="v2-onboarding-mini-glyph">↙</span>
                            <span>
                              <strong>Setup deck saved</strong>
                              <small>Waiting in Main Ditto · 5 cards</small>
                            </span>
                            <V2Icon name="forward" />
                          </button>
                        }
                      >
                        <div class="v2-onboarding-deck-wrap">
                          <span class="v2-onboarding-deck-count">
                            ⊞ 5 cards
                          </span>
                          <span class="v2-onboarding-deck-layer is-second" />
                          <span class="v2-onboarding-deck-layer" />
                          <article
                            class="v2-onboarding-deck-card"
                            classList={{ "is-dragging": deckDragging() }}
                            tabindex="0"
                            style={{
                              transform: `translateX(${deckOffset()}px) rotate(${deckOffset() / 32}deg)`,
                              opacity: Math.abs(deckOffset()) > 500 ? 0 : 1,
                            }}
                            onPointerDown={(event) => {
                              if ((event.target as Element).closest("button"))
                                return
                              dragStartX = event.clientX
                              setDeckDragging(true)
                              event.currentTarget.setPointerCapture(
                                event.pointerId
                              )
                            }}
                            onPointerMove={(event) => {
                              if (!deckDragging()) return
                              setDeckOffset(event.clientX - dragStartX)
                            }}
                            onPointerUp={releaseDeck}
                            onPointerCancel={releaseDeck}
                          >
                            <DittoStepDots count={5} active={0} />
                            <DittoSwipeStamp side="left" label="Save" coach />
                            <DittoSwipeStamp
                              side="right"
                              label="Review"
                              coach
                            />
                            <span class="v2-onboarding-card-kicker">
                              Getting started
                            </span>
                            <h2>Look at what your Ditto can set up?</h2>
                            <p>
                              Swipe right to enter the deck. Swipe left to keep
                              it in Main Ditto for later.
                            </p>
                            <div class="v2-onboarding-card-actions">
                              <button type="button" onClick={saveDeck}>
                                Save for later
                              </button>
                              <button type="button" onClick={reviewDeck}>
                                Review deck
                              </button>
                            </div>
                          </article>
                          <DittoGestureCoach dismissed={deckDragging()} />
                          <p class="v2-onboarding-gesture-copy">
                            Swipe right to review · left to save
                          </p>
                        </div>
                      </Show>
                    </DittoTurn>
                  </section>
                </Match>

                <Match
                  when={
                    v2OnboardingDevStep() >= 4 && v2OnboardingDevStep() <= 6
                  }
                >
                  <ConnectionMoment
                    step={v2OnboardingDevStep() as ConnectionStep}
                    resultVisible={connectionResultVisible()}
                    onLater={() => requestAgentStep(v2OnboardingDevStep() + 1)}
                    onReplay={retryConnectionPreview}
                  />
                </Match>

                <Match when={v2OnboardingDevStep() === 7}>
                  <section class="v2-onboarding-moment">
                    <DittoTurn>
                      <p>
                        Activation stays optional until sharing or recovery
                        makes it useful.
                      </p>
                      <article class="v2-onboarding-rich-card">
                        <DittoStepDots count={5} active={3} />
                        <span class="v2-onboarding-card-kicker">Optional</span>
                        <h2>Activate when you need it</h2>
                        <p>
                          Verify only when sharing or account recovery makes it
                          useful.
                        </p>
                        <label class="v2-onboarding-activation-field">
                          <span>Email or phone</span>
                          <input
                            value={activationValue()}
                            onInput={(event) =>
                              setActivationValue(event.currentTarget.value)
                            }
                            inputmode="email"
                            autocomplete="off"
                            placeholder="email or phone"
                          />
                        </label>
                        <Show when={activationStatus()}>
                          <p class="v2-onboarding-local-status" role="status">
                            {activationStatus()}
                          </p>
                        </Show>
                        <div class="v2-onboarding-card-actions">
                          <button
                            type="button"
                            onClick={() => requestAgentStep(8)}
                          >
                            Not now
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setActivationStatus(
                                activationValue().trim()
                                  ? "Verification would begin here. Nothing was submitted."
                                  : "Enter an email or phone only if you want to activate."
                              )
                            }
                          >
                            Activate
                          </button>
                        </div>
                      </article>
                    </DittoTurn>
                  </section>
                </Match>

                <Match when={v2OnboardingDevStep() === 8}>
                  <section class="v2-onboarding-moment">
                    <DittoTurn>
                      <p>
                        I can reduce notification noise. Review the exact
                        boundary here, or keep chatting without changing
                        anything.
                      </p>
                      <article class="v2-onboarding-rich-card">
                        <DittoStepDots count={5} active={4} />
                        <span class="v2-onboarding-card-kicker">
                          Notifications
                        </span>
                        <h2>Silence the noise</h2>
                        <p>
                          Keep Main Ditto available while muting nonessential
                          alerts. Nothing changes until you approve the system
                          permission.
                        </p>
                        <div class="v2-onboarding-notification-preview">
                          <strong>What stays visible</strong>
                          <span>
                            Main Ditto, time-sensitive decisions, and work that
                            needs your approval.
                          </span>
                        </div>
                        <Show when={notificationStatus()}>
                          <p class="v2-onboarding-local-status" role="status">
                            {notificationStatus()}
                          </p>
                        </Show>
                        <div class="v2-onboarding-card-actions">
                          <button
                            type="button"
                            onClick={() => {
                              setNotificationStatus(
                                "No permission was requested."
                              )
                              requestAgentStep(9)
                            }}
                          >
                            Not now
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setNotificationStatus(
                                "This is the review state. The browser permission was not opened."
                              )
                            }
                          >
                            Review access
                          </button>
                        </div>
                      </article>
                    </DittoTurn>
                  </section>
                </Match>

                <Match when={v2OnboardingDevStep() === 9}>
                  <section class="v2-onboarding-moment">
                    <UserTurn>Can we finish setup later?</UserTurn>
                    <DittoTurn>
                      <p>
                        Absolutely. The deck stays here and the conversation
                        stays open.
                      </p>
                      <button
                        type="button"
                        class="v2-onboarding-collapsed-object"
                        onClick={() => requestAgentStep(3)}
                      >
                        <span class="v2-onboarding-mini-glyph">⊞</span>
                        <span>
                          <strong>Getting started</strong>
                          <small>3 of 5 complete · tap to reopen</small>
                        </span>
                        <V2Icon name="forward" />
                      </button>
                      <button
                        type="button"
                        class="v2-onboarding-text-action"
                        onClick={() => requestAgentStep(10)}
                      >
                        Preview confirmation
                      </button>
                    </DittoTurn>
                  </section>
                </Match>

                <Match when={v2OnboardingDevStep() === 10}>
                  <section class="v2-onboarding-moment">
                    <UserTurn>Organize the files from this chat.</UserTurn>
                    <DittoTurn>
                      <p>
                        I can do that. The conversation stays live; only the
                        proposed tool action asks for confirmation.
                      </p>
                      <article class="v2-onboarding-inline-action-card">
                        <header>
                          <span class="v2-onboarding-card-kicker">
                            From your message
                          </span>
                          <V2Icon name="more" />
                        </header>
                        <h2>Turn this into an action?</h2>
                        <p>
                          Conversation stays live while consequential work asks
                          inside its own block.
                        </p>
                        <div class="v2-onboarding-action-preview">
                          <strong>Proposed task</strong>
                          <span>
                            Organize the files from this chat into Work and
                            Personal folders.
                          </span>
                        </div>
                        <div class="v2-onboarding-card-actions">
                          <button
                            type="button"
                            onClick={() => setActionState("kept")}
                          >
                            Keep chatting
                          </button>
                          <button
                            type="button"
                            onClick={() => setActionState("created")}
                          >
                            Create task
                          </button>
                        </div>
                        <p class="v2-onboarding-local-status" role="status">
                          {actionState() === "kept"
                            ? "Kept as conversation. Nothing ran."
                            : actionState() === "created"
                              ? "Task creation selected in this local design preview. No backend task was created."
                              : "Nothing runs until you choose Create task."}
                        </p>
                      </article>
                    </DittoTurn>
                  </section>
                </Match>
              </Switch>
            </div>
          </Match>
        </Switch>
      </div>
    </section>
  )
}

function WelcomeMoment(props: { onContinue: () => void }): JSX.Element {
  return (
    <section class="v2-onboarding-moment">
      <DittoTurn>
        <div class="v2-onboarding-welcome-lines">
          <p>Welcome to Ditto.</p>
          <p>
            Ditto is a private operating surface for chats, files, and friends
            across your tools.
          </p>
          <p>Notifications and tasks can be handled by your Ditto.</p>
          <p>
            <strong>Let’s get you set up.</strong>
          </p>
        </div>
        <div class="v2-onboarding-typing" aria-label="Ditto is preparing setup">
          <i />
          <i />
          <i />
        </div>
        <button
          type="button"
          class="v2-onboarding-text-action"
          onClick={props.onContinue}
        >
          Show setup deck
        </button>
      </DittoTurn>
    </section>
  )
}

function ConnectionMoment(props: {
  step: ConnectionStep
  resultVisible: boolean
  onLater: () => void
  onReplay: () => void
}): JSX.Element {
  const connection = () => CONNECTIONS[props.step]

  return (
    <section class="v2-onboarding-moment">
      <DittoTurn>
        <p>{connection().intro}</p>
        <article class="v2-onboarding-rich-card">
          <DittoStepDots count={5} active={props.step - 4} />
          <span class="v2-onboarding-card-kicker">{connection().eyebrow}</span>
          <h2>{connection().title}</h2>
          <p>{connection().body}</p>
          <div
            class="v2-onboarding-display-stage"
            classList={{ "is-result": props.resultVisible }}
          >
            <div
              class="v2-onboarding-depth-orbit"
              aria-label="Available sources"
            >
              <For each={connection().sources}>
                {(source, index) => (
                  <V2OnboardingSourceMark
                    source={source}
                    class="v2-onboarding-source-mark"
                    style={{
                      "--orbit-angle": `${
                        (index() / connection().sources.length) * 360
                      }deg`,
                      "--orbit-delay": `${index() * 90}ms`,
                    }}
                  />
                )}
              </For>
            </div>
            <DittoFolderMark class="v2-onboarding-folder-mark" />
            <ConnectionResult
              step={props.step}
              disclaimer={connection().disclaimer}
            />
          </div>
          <div class="v2-onboarding-card-actions">
            <button type="button" onClick={props.onLater}>
              Later
            </button>
            <button type="button" onClick={props.onReplay}>
              Connect
            </button>
          </div>
        </article>
      </DittoTurn>
    </section>
  )
}

function ConnectionResult(props: {
  step: ConnectionStep
  disclaimer: string
}): JSX.Element {
  return (
    <div class="v2-onboarding-connection-result">
      <div class="v2-onboarding-result-heading">
        <DittoFolderMark />
        <span>
          {props.step === 4
            ? "Connection preview"
            : props.step === 5
              ? "Files preview"
              : "Account connection preview"}
        </span>
      </div>

      <Show when={props.step === 4}>
        <div class="v2-onboarding-result-message">
          A source message appears in this thread.
        </div>
        <div class="v2-onboarding-result-message is-outgoing">
          Reply through Ditto from the same conversation.
        </div>
      </Show>

      <Show when={props.step === 5}>
        <div class="v2-onboarding-files-result">
          <FolderTarget label="Work" />
          <FolderTarget label="Personal" />
          <span class="v2-onboarding-file-chip is-q3">Q3.pdf</span>
          <span class="v2-onboarding-file-chip is-family">family.png</span>
          <span class="v2-onboarding-file-chip is-spec">spec.md</span>
          <span class="v2-onboarding-file-chip is-trip">trip.ics</span>
        </div>
      </Show>

      <Show when={props.step === 6}>
        <div class="v2-onboarding-account-row">
          <span>
            <V2OnboardingSourceMark source="google" /> Google Workspace
          </span>
          <small>Choose account</small>
        </div>
        <div class="v2-onboarding-account-row">
          <span>
            <V2OnboardingSourceMark source="github" /> GitHub
          </span>
          <small>Choose repos</small>
        </div>
      </Show>

      <small class="v2-onboarding-preview-disclaimer">{props.disclaimer}</small>
    </div>
  )
}

function FolderTarget(props: { label: string }): JSX.Element {
  return (
    <span class="v2-onboarding-folder-target">
      <svg viewBox="0 0 64 54" aria-hidden="true">
        <path d="M4 13a6 6 0 0 1 6-6h14l6 7h24a6 6 0 0 1 6 6v25a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V13Z" />
      </svg>
      <span>{props.label}</span>
      <b>2</b>
    </span>
  )
}

function DittoFolderMark(props: { class?: string }): JSX.Element {
  return (
    <img
      class={`v2-onboarding-ditto-folder ${props.class ?? ""}`}
      src="/assets/v2-onboarding/ditto-folder-mark.png"
      alt=""
      aria-hidden="true"
    />
  )
}

function DittoTurn(props: { children: JSX.Element }): JSX.Element {
  return (
    <div class="v2-onboarding-turn is-ditto">
      <span class="v2-onboarding-turn-avatar">
        <V2Glyph />
      </span>
      <div class="v2-onboarding-turn-stack">
        <span class="v2-onboarding-turn-name">DITTO</span>
        {props.children}
      </div>
    </div>
  )
}

function UserTurn(props: { children: JSX.Element }): JSX.Element {
  return (
    <div class="v2-onboarding-turn is-user">
      <div class="v2-onboarding-user-message">{props.children}</div>
    </div>
  )
}
