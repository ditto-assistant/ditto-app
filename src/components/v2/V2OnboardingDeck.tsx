import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { validateDittoHandle } from "@/api/handle"
import {
  nativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAgentAccountsList } from "@/hooks/useAgentAccounts"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import { useAuth } from "@/hooks/useAuth"
import { useSlackOAuth, useSlackStatus } from "@/hooks/useSlack"
import {
  useHandleAvailability,
  useSetDittoHandle,
  useUser,
} from "@/hooks/useUser"
import { SiGoogleColor, SiSlackColor } from "@/lib/brand-icons"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativeIOSPlatform } from "@/lib/platform"
import {
  isV2OnboardingCardResolved,
  resolveV2OnboardingCard,
  type V2OnboardingCardID,
  type V2OnboardingSetup,
  v2OnboardingStateRevision,
} from "./v2OnboardingState"

type AgentChoice = "codex" | "claude"
type ChatProvider = "google" | "slack"

type CardSwipeGesture = {
  intent: "pending" | "horizontal" | "vertical"
  pointerId: number
  startX: number
  startY: number
}

export type V2OnboardingDeckProps = {
  setup: V2OnboardingSetup
}

const AGENT_LABELS: Record<AgentChoice, string> = {
  codex: "Codex",
  claude: "Claude Code",
}

const CARD_SWIPE_COMMIT_PX = 72
const CARD_SWIPE_INTENT_PX = 10
const CARD_SWIPE_MAX_PREVIEW_PX = 144
const CARD_INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, [contenteditable="true"], [role="button"]'

function isInteractiveCardTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(CARD_INTERACTIVE_SELECTOR))
  )
}

function cardSwipeIntent(
  deltaX: number,
  deltaY: number
): CardSwipeGesture["intent"] {
  if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < CARD_SWIPE_INTENT_PX) {
    return "pending"
  }
  return Math.abs(deltaX) > Math.abs(deltaY) ? "horizontal" : "vertical"
}

function agentCommand(choice: AgentChoice): string {
  const mcpURL = getCurrentMCPURL()
  return choice === "codex"
    ? `codex mcp add ditto --url ${mcpURL}`
    : `claude mcp add --transport http ditto ${mcpURL}`
}

function ChatProviderMark(props: { provider: ChatProvider }) {
  return (
    <span
      class="v2-onboarding-provider-mark"
      data-provider={props.provider}
      aria-hidden="true"
    >
      <Show
        when={props.provider === "slack"}
        fallback={<SiGoogleColor class="v2-onboarding-provider-logo" />}
      >
        <SiSlackColor class="v2-onboarding-provider-logo" />
      </Show>
    </span>
  )
}

export default function V2OnboardingDeck(props: V2OnboardingDeckProps) {
  const auth = useAuth()
  const userQuery = useUser()
  const agentsQuery = useAgentAccountsList()
  const googleStatus = useGoogleStatus()
  const googleOAuth = useGoogleOAuth()
  const slackStatus = useSlackStatus()
  const slackOAuth = useSlackOAuth()
  const handleAvailability = useHandleAvailability()
  const setHandle = useSetDittoHandle()

  const [selectedChatProvider, setSelectedChatProvider] =
    createSignal<ChatProvider | null>(null)
  const [selectedAgent, setSelectedAgent] = createSignal<AgentChoice | null>(
    null
  )
  const [agentStatus, setAgentStatus] = createSignal("")
  const [handleDraft, setHandleDraft] = createSignal("")
  const [handleError, setHandleError] = createSignal("")
  const [claimedHandle, setClaimedHandle] = createSignal("")
  const [notificationStatus, setNotificationStatus] = createSignal("")
  const [pulledCardID, setPulledCardID] =
    createSignal<V2OnboardingCardID | null>(null)
  const [swipeOffsetX, setSwipeOffsetX] = createSignal(0)
  const [isSwiping, setIsSwiping] = createSignal(false)
  let swipeGesture: CardSwipeGesture | null = null

  const uid = () => auth.user()?.uid ?? ""
  const googlePending = () =>
    Boolean(googleStatus.isLoading || googleStatus.isPending)
  const googleConnected = () => {
    if (googleStatus.isLoading || googleStatus.isPending) return false
    return Boolean(googleStatus.data?.isConnected)
  }
  const slackPending = () =>
    Boolean(slackStatus.isLoading || slackStatus.isPending)
  const slackConnected = () => {
    if (slackStatus.isLoading || slackStatus.isPending) return false
    return Boolean(slackStatus.data?.connected)
  }
  const hasConnectedChat = () => googleConnected() || slackConnected()
  const agentsPending = () => Boolean(agentsQuery.isPending)
  const hasConnectedAgent = () => {
    if (agentsQuery.isPending) return false
    return Boolean(
      agentsQuery.data?.agents.some((agent) => agent.status !== "revoked")
    )
  }
  const profilePending = () =>
    Boolean(userQuery.isLoading || userQuery.isPending)
  const profile = () => {
    if (userQuery.isLoading || userQuery.isPending) return undefined
    return userQuery.data
  }
  const existingHandle = () => profile()?.handle?.trim() ?? ""

  const isReallyComplete = (cardID: V2OnboardingCardID): boolean => {
    if (cardID === "connect-chats") return hasConnectedChat()
    if (cardID === "connect-agents") return hasConnectedAgent()
    if (cardID === "enable-notifications") {
      return (
        !isNativeIOSPlatform() || nativeNotificationPermission() === "granted"
      )
    }
    return Boolean(existingHandle() || claimedHandle())
  }

  const remainingCards = createMemo(() => {
    v2OnboardingStateRevision()
    const currentUID = uid()
    if (!currentUID) return []
    return props.setup.cards.filter(
      (card) =>
        !isV2OnboardingCardResolved(currentUID, card.id) &&
        !isReallyComplete(card.id)
    )
  })
  const currentCard = createMemo(() => remainingCards()[0])
  const currentCardIsPulled = createMemo(
    () => currentCard()?.id === pulledCardID()
  )
  const queuedCardCount = createMemo(() =>
    Math.max(0, remainingCards().length - (currentCardIsPulled() ? 1 : 0))
  )
  const backingLayerCount = createMemo(() =>
    Math.min(2, Math.max(0, remainingCards().length - 1))
  )

  const resolveCard = (
    cardID: V2OnboardingCardID,
    resolution: "completed" | "dismissed"
  ) => {
    const currentUID = uid()
    if (!currentUID) return
    resolveV2OnboardingCard(currentUID, cardID, resolution)
    setSelectedChatProvider(null)
    setSelectedAgent(null)
    setAgentStatus("")
    setHandleError("")
    setNotificationStatus("")
  }

  const enableNotifications = async (): Promise<void> => {
    if (nativeNotificationPermission() === "denied") {
      await openNativeAppSettings()
      return
    }
    const permission = await requestNativeNotificationPermission()
    if (permission === "granted") {
      resolveCard("enable-notifications", "completed")
      return
    }
    setNotificationStatus(
      permission === "denied"
        ? "Notifications are blocked. You can enable them later in iOS Settings."
        : "Notifications are available in the native iPhone app."
    )
  }

  const dismissCurrentCard = () => {
    const card = currentCard()
    if (!card) return
    if (pulledCardID() === card.id) setPulledCardID(null)
    resolveCard(card.id, "dismissed")
  }

  const pullCurrentCard = (cardElement: HTMLElement) => {
    const card = currentCard()
    if (!card) return
    setPulledCardID(card.id)
    cardElement
      .querySelector<HTMLElement>(
        ".v2-onboarding-card-controls button:not(:disabled), .v2-onboarding-card-controls input:not(:disabled), .v2-onboarding-card-controls select:not(:disabled), .v2-onboarding-card-controls textarea:not(:disabled)"
      )
      ?.focus({ preventScroll: true })
  }

  // Existing account state is the authority. These effects merely persist the
  // fact that a real query or mutation has verified completion.
  createEffect(() => {
    if (uid() && !googlePending() && !slackPending() && hasConnectedChat()) {
      resolveCard("connect-chats", "completed")
    }
  })
  createEffect(() => {
    if (uid() && !agentsPending() && hasConnectedAgent()) {
      resolveCard("connect-agents", "completed")
    }
  })
  createEffect(() => {
    if (uid() && !profilePending() && existingHandle()) {
      resolveCard("claim-handle", "completed")
    }
  })

  createEffect(() => {
    const selected = selectedChatProvider()
    if (
      (selected === "google" && googleConnected()) ||
      (selected === "slack" && slackConnected())
    ) {
      setSelectedChatProvider(null)
    }
  })

  const providerConnected = (provider: ChatProvider): boolean =>
    provider === "google" ? googleConnected() : slackConnected()
  const providerConnecting = (provider: ChatProvider): boolean =>
    provider === "google"
      ? googleOAuth.isConnecting()
      : slackOAuth.isConnecting()

  const toggleChatProvider = (provider: ChatProvider) => {
    if (providerConnected(provider) || providerConnecting(provider)) return
    setSelectedChatProvider((current) =>
      current === provider ? null : provider
    )
  }

  const runChatPrimaryAction = () => {
    const provider = selectedChatProvider()
    if (!provider) return
    if (provider === "google") {
      void googleOAuth.connect()
      return
    }
    void slackOAuth.connect()
  }

  const copyAgentSetup = async () => {
    const choice = selectedAgent()
    if (!choice) return
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable")
      }
      await navigator.clipboard.writeText(agentCommand(choice))
      setAgentStatus(
        "Copied. Finish the claim flow from your agent, then check the connection."
      )
    } catch {
      setAgentStatus(
        "Copy is unavailable. Select the command text and copy it manually."
      )
    }
  }

  const checkAgentConnection = async () => {
    setAgentStatus("Checking for a claimed agent…")
    const result = await agentsQuery.refetch()
    const connected = result.data?.agents.some(
      (agent) => agent.status !== "revoked"
    )
    if (connected) {
      resolveCard("connect-agents", "completed")
      return
    }
    setAgentStatus(
      "No claimed agent is connected yet. Complete the claim link from your agent and check again."
    )
  }

  const claimHandle = async (event: SubmitEvent) => {
    event.preventDefault()
    const requestedHandle = handleDraft().trim()
    const validationError = validateDittoHandle(requestedHandle)
    if (validationError) {
      setHandleError(validationError)
      return
    }

    setHandleError("")
    try {
      const availability = await handleAvailability.mutateAsync(requestedHandle)
      if (!availability.available) {
        setHandleError(`@${requestedHandle} is already taken`)
        return
      }
      const response = await setHandle.mutateAsync(requestedHandle)
      setClaimedHandle(response.handle)
      resolveCard("claim-handle", "completed")
    } catch (error) {
      setHandleError(
        error instanceof Error
          ? error.message
          : "Ditto could not claim that handle"
      )
    }
  }

  const clearSwipeGesture = (
    cardElement?: HTMLElement,
    pointerId?: number
  ): void => {
    const capturedPointerId = pointerId ?? swipeGesture?.pointerId
    swipeGesture = null
    setSwipeOffsetX(0)
    setIsSwiping(false)
    if (
      cardElement &&
      capturedPointerId !== undefined &&
      cardElement.hasPointerCapture?.(capturedPointerId)
    ) {
      cardElement.releasePointerCapture?.(capturedPointerId)
    }
  }

  const handlePointerDown = (event: PointerEvent): void => {
    if (
      isInteractiveCardTarget(event.target) ||
      (event.pointerType === "mouse" && event.button !== 0)
    ) {
      clearSwipeGesture()
      return
    }
    swipeGesture = {
      intent: "pending",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    }
    setSwipeOffsetX(0)
    setIsSwiping(false)
  }

  const handlePointerMove = (event: PointerEvent): void => {
    const gesture = swipeGesture
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const deltaX = event.clientX - gesture.startX
    const deltaY = event.clientY - gesture.startY

    if (gesture.intent === "pending") {
      gesture.intent = cardSwipeIntent(deltaX, deltaY)
      if (gesture.intent === "vertical") {
        clearSwipeGesture()
        return
      }
      if (gesture.intent === "pending") return

      const cardElement = event.currentTarget as HTMLElement
      try {
        cardElement.setPointerCapture?.(event.pointerId)
      } catch {
        // Pointer capture is an enhancement; touch-action still protects pan-y.
      }
      setIsSwiping(true)
    }

    if (gesture.intent !== "horizontal") return
    event.preventDefault()
    setSwipeOffsetX(
      Math.max(
        -CARD_SWIPE_MAX_PREVIEW_PX,
        Math.min(CARD_SWIPE_MAX_PREVIEW_PX, deltaX)
      )
    )
  }

  const handlePointerUp = (event: PointerEvent): void => {
    const gesture = swipeGesture
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const deltaX = event.clientX - gesture.startX
    const deltaY = event.clientY - gesture.startY
    const intent =
      gesture.intent === "pending"
        ? cardSwipeIntent(deltaX, deltaY)
        : gesture.intent
    const cardElement = event.currentTarget as HTMLElement
    clearSwipeGesture(cardElement, event.pointerId)

    if (intent !== "horizontal") return
    if (deltaX <= -CARD_SWIPE_COMMIT_PX) {
      dismissCurrentCard()
      return
    }
    if (deltaX >= CARD_SWIPE_COMMIT_PX) pullCurrentCard(cardElement)
  }

  return (
    <Show when={currentCard()}>
      {(card) => (
        <section class="v2-onboarding" aria-label="New user setup">
          <Show when={queuedCardCount() > 0}>
            <div class="v2-onboarding-count" aria-live="polite">
              <span aria-hidden="true">▦</span>
              <strong>
                {queuedCardCount()} {queuedCardCount() === 1 ? "Card" : "Cards"}
              </strong>
            </div>
          </Show>

          <div class="v2-onboarding-deck" data-remaining={queuedCardCount()}>
            <For each={Array.from({ length: backingLayerCount() })}>
              {(_, index) => (
                <span
                  class="v2-onboarding-card-back"
                  data-depth={index() + 1}
                  aria-hidden="true"
                />
              )}
            </For>

            <article
              class="v2-onboarding-card"
              classList={{
                "is-pulled": currentCardIsPulled(),
                "is-swiping": isSwiping(),
              }}
              data-card-id={card().id}
              data-card-state={currentCardIsPulled() ? "active" : "queued"}
              style={`--v2-onboarding-swipe-x: ${swipeOffsetX()}px`}
              tabIndex={0}
              aria-describedby="v2-onboarding-gesture-help"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={(event) =>
                clearSwipeGesture(
                  event.currentTarget as HTMLElement,
                  event.pointerId
                )
              }
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if (event.key === "ArrowLeft") {
                  event.preventDefault()
                  dismissCurrentCard()
                } else if (event.key === "ArrowRight") {
                  event.preventDefault()
                  pullCurrentCard(event.currentTarget)
                }
              }}
            >
              <div class="v2-onboarding-card-header">
                <div class="v2-onboarding-card-progress" aria-hidden="true">
                  <For each={props.setup.cards}>
                    {(setupCard) => (
                      <span
                        classList={{ "is-current": setupCard.id === card().id }}
                      />
                    )}
                  </For>
                </div>
                <button
                  type="button"
                  class="v2-onboarding-card-close"
                  onClick={dismissCurrentCard}
                  aria-label={`Dismiss ${card().title}`}
                >
                  <V2Icon name="close" />
                </button>
              </div>
              <h2>{card().title}</h2>
              <p class="v2-onboarding-card-summary">{card().summary}</p>

              <div class="v2-onboarding-card-controls">
                <Switch>
                  <Match when={card().id === "connect-chats"}>
                    <div class="v2-onboarding-control-section v2-onboarding-chat-controls">
                      <Show
                        when={!googlePending() && !slackPending()}
                        fallback={
                          <p role="status">Checking your connections…</p>
                        }
                      >
                        <div
                          class="v2-onboarding-provider-list"
                          role="group"
                          aria-label="Available chat connections"
                        >
                          <For each={["google", "slack"] as const}>
                            {(provider) => {
                              const label =
                                provider === "google"
                                  ? "Google Workspace"
                                  : "Slack"
                              const connected = () =>
                                providerConnected(provider)
                              const connecting = () =>
                                providerConnecting(provider)
                              const selected = () =>
                                selectedChatProvider() === provider

                              return (
                                <div
                                  class="v2-onboarding-provider-row"
                                  data-provider={provider}
                                >
                                  <ChatProviderMark provider={provider} />
                                  <span class="v2-onboarding-provider-copy">
                                    <strong>{label}</strong>
                                    <Show when={connecting()}>
                                      <small role="status">Connecting…</small>
                                    </Show>
                                  </span>
                                  <button
                                    type="button"
                                    class="v2-onboarding-provider-action"
                                    classList={{
                                      "is-selected": selected(),
                                      "is-connected": connected(),
                                    }}
                                    aria-label={
                                      connected()
                                        ? `${label} connected`
                                        : selected()
                                          ? `Deselect ${label}`
                                          : `Select ${label}`
                                    }
                                    aria-pressed={connected() || selected()}
                                    disabled={connected() || connecting()}
                                    onClick={() => toggleChatProvider(provider)}
                                  >
                                    <V2Icon
                                      name={
                                        connected() || selected()
                                          ? "check"
                                          : "plus"
                                      }
                                    />
                                  </button>
                                </div>
                              )
                            }}
                          </For>
                        </div>
                      </Show>
                      <p class="v2-onboarding-truth-note">
                        Nothing connects until you approve its real sign-in
                        flow.
                      </p>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          onClick={dismissCurrentCard}
                          aria-label="Dismiss Connect Chats"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-primary"
                          aria-label="Connect selected chat"
                          disabled={!selectedChatProvider()}
                          onClick={runChatPrimaryAction}
                        >
                          Connect <span aria-hidden="true">→</span>
                        </button>
                      </div>
                    </div>
                  </Match>

                  <Match when={card().id === "connect-agents"}>
                    <div class="v2-onboarding-control-section">
                      <div
                        class="v2-onboarding-choice-grid"
                        role="group"
                        aria-label="Choose an agent"
                      >
                        <For each={Object.keys(AGENT_LABELS) as AgentChoice[]}>
                          {(choice) => (
                            <button
                              type="button"
                              class="v2-onboarding-choice"
                              aria-pressed={selectedAgent() === choice}
                              onClick={() => {
                                setSelectedAgent(choice)
                                setAgentStatus("")
                              }}
                            >
                              {AGENT_LABELS[choice]}
                            </button>
                          )}
                        </For>
                      </div>
                      <Show when={selectedAgent()}>
                        {(choice) => (
                          <code class="v2-onboarding-command">
                            {agentCommand(choice())}
                          </code>
                        )}
                      </Show>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          disabled={!selectedAgent()}
                          onClick={() => void copyAgentSetup()}
                        >
                          Copy setup command
                        </button>
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-primary"
                          disabled={agentsPending()}
                          onClick={() => void checkAgentConnection()}
                        >
                          {agentsPending() ? "Checking…" : "Check connection"}
                        </button>
                      </div>
                      <Show when={agentStatus()}>
                        <p role="status" class="v2-onboarding-truth-note">
                          {agentStatus()}
                        </p>
                      </Show>
                    </div>
                  </Match>

                  <Match when={card().id === "claim-handle"}>
                    <form
                      class="v2-onboarding-control-section"
                      onSubmit={claimHandle}
                    >
                      <label class="v2-onboarding-field">
                        <span>Ditto handle</span>
                        <span class="v2-onboarding-handle-input">
                          <span aria-hidden="true">@</span>
                          <input
                            value={handleDraft()}
                            onInput={(event) =>
                              setHandleDraft(event.currentTarget.value)
                            }
                            autocomplete="username"
                            inputmode="text"
                            aria-invalid={Boolean(handleError())}
                            aria-describedby="v2-onboarding-handle-error"
                          />
                        </span>
                      </label>
                      <button
                        type="submit"
                        class="v2-onboarding-action v2-onboarding-action-primary"
                        disabled={
                          handleAvailability.isPending || setHandle.isPending
                        }
                      >
                        {handleAvailability.isPending || setHandle.isPending
                          ? "Checking…"
                          : "Claim handle"}
                      </button>
                      <Show when={handleError()}>
                        <p id="v2-onboarding-handle-error" role="alert">
                          {handleError()}
                        </p>
                      </Show>
                    </form>
                  </Match>

                  <Match when={card().id === "enable-notifications"}>
                    <div class="v2-onboarding-control-section">
                      <div
                        class="v2-onboarding-notification-preview"
                        aria-hidden="true"
                      >
                        <span class="v2-onboarding-notification-cutout" />
                        <span class="v2-onboarding-notification-drop">
                          <V2Icon name="bell" />
                          <b>Ditto is working</b>
                        </span>
                      </div>
                      <p class="v2-onboarding-truth-note">
                        Ongoing tasks can use Live Activities. One-time alerts
                        remain ordinary iPhone notifications when Ditto is
                        closed.
                      </p>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          onClick={dismissCurrentCard}
                        >
                          Not now
                        </button>
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-primary"
                          onClick={() => void enableNotifications()}
                        >
                          {nativeNotificationPermission() === "denied"
                            ? "Open iOS Settings"
                            : "Enable notifications"}
                        </button>
                      </div>
                      <Show when={notificationStatus()}>
                        <p role="status" class="v2-onboarding-truth-note">
                          {notificationStatus()}
                        </p>
                      </Show>
                    </div>
                  </Match>
                </Switch>
              </div>
            </article>
          </div>

          <p id="v2-onboarding-gesture-help" class="sr-only">
            Swipe right or press Right Arrow to pull this card into active work.
            Swipe left or press Left Arrow to dismiss it. Vertical gestures
            scroll the conversation.
          </p>
        </section>
      )}
    </Show>
  )
}
