import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { type Connector, listConnectors } from "@/api/connectors"
import { validateDittoHandle } from "@/api/handle"
import {
  nativeNotificationPermission,
  requestNativeNotificationPermission,
} from "@/components/NativeNotificationsController"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { V2Icon } from "@/components/v2/V2Brand"
import { useAgentAccountsList } from "@/hooks/useAgentAccounts"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useGoogleOAuth } from "@/hooks/useGoogleOAuth"
import {
  requestFiles,
  requestMemories,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useSlackOAuth, useSlackStatus } from "@/hooks/useSlack"
import {
  useHandleAvailability,
  useSetDittoHandle,
  useUser,
} from "@/hooks/useUser"
import { SiGoogleColor } from "@/lib/brand-icons"
import { getCurrentMCPURL } from "@/lib/mcpUrls"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativeIOSPlatform } from "@/lib/platform"
import {
  isV2OnboardingCardResolved,
  resolveV2OnboardingCard,
  skipRemainingV2OnboardingCards,
  type V2OnboardingCardID,
  v2OnboardingCardResolution,
  type V2OnboardingSetup,
  v2OnboardingStateRevision,
  v2OnboardingTaskCardIDs,
} from "./v2OnboardingState"

type AgentChoice = "codex" | "claude"
type OAuthProvider = "google" | "slack"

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

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

/**
 * One row in the chat-app list. Google and Slack connect from the card itself
 * (their OAuth flows already live in hooks the app owns); everything the
 * backend advertises in the connector catalog hands off to Settings →
 * Connections, which owns the phone/QR/token forms. Duplicating those forms in
 * a card is how they drift.
 */
type ChatOption = {
  id: string
  /** Full name, used for labels and announcements. */
  name: string
  /** Short name for the tile face, where a wrapped label reads as a bug. */
  short: string
  logoKey: string
  inline: OAuthProvider | null
  comingSoon: boolean
}

const GOOGLE_OPTION: ChatOption = {
  id: "google",
  name: "Google Workspace",
  short: "Google",
  logoKey: "google",
  inline: "google",
  comingSoon: false,
}

const SLACK_OPTION: ChatOption = {
  id: "slack",
  name: "Slack",
  short: "Slack",
  logoKey: "slack",
  inline: "slack",
  comingSoon: false,
}

function OptionMark(props: { option: ChatOption }) {
  return (
    <span
      class="v2-onboarding-provider-mark"
      data-provider={props.option.id}
      aria-hidden="true"
    >
      <Show
        when={props.option.id !== "google"}
        fallback={<SiGoogleColor class="v2-onboarding-provider-logo" />}
      >
        <ConnectorLogo
          logoKey={props.option.logoKey}
          provider={props.option.id}
          size={24}
          class="v2-onboarding-provider-logo"
        />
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

  // The catalog is the honest answer to "what can Ditto connect to?" — it is
  // whatever this backend advertises, so a newly shipped adapter shows up in
  // onboarding without a frontend change. `.loading` is read before the
  // resource value so a cold fetch renders the two inline providers rather
  // than suspending the surrounding boundary.
  const [connectorsResource] = createResource(async () => {
    const result = await listConnectors()
    if (result.err) throw result.err
    return result.ok
  })
  const catalog = createMemo<Connector[]>(() =>
    connectorsResource.loading || connectorsResource.error
      ? []
      : (connectorsResource() ?? [])
  )

  const [selectedChatOption, setSelectedChatOption] = createSignal<string>("")
  const [chatError, setChatError] = createSignal("")
  const [selectedAgent, setSelectedAgent] = createSignal<AgentChoice | null>(
    null
  )
  const [agentStatus, setAgentStatus] = createSignal("")
  const [handleDraft, setHandleDraft] = createSignal("")
  const [handleError, setHandleError] = createSignal("")
  const [claimedHandle, setClaimedHandle] = createSignal("")
  const [notificationStatus, setNotificationStatus] = createSignal("")
  // "Later" is a rotation, not a resolution: the card goes to the back of the
  // deck for this session so nothing is ever lost to a stray swipe.
  const [snoozed, setSnoozed] = createSignal<V2OnboardingCardID[]>([])
  const [swipeOffsetX, setSwipeOffsetX] = createSignal(0)
  const [isSwiping, setIsSwiping] = createSignal(false)
  let swipeGesture: CardSwipeGesture | null = null
  const refs: { deck?: HTMLDivElement } = {}

  // The onboarding rows are injected into a conversation that has already
  // settled its own scroll position, so the deck can land off-screen: below the
  // fold on a fresh account (the welcome text fills the viewport), or far above
  // it on an established one opened for review, where the deck sits at the top
  // of real history. Bring it into view exactly once, on first mount; after
  // that the person's scrolling is their own.
  onMount(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const deck = refs.deck
        if (!deck) return
        for (let node = deck.parentElement; node; node = node.parentElement) {
          const overflowY = getComputedStyle(node).overflowY
          if (overflowY !== "auto" && overflowY !== "scroll") continue
          if (node.scrollHeight <= node.clientHeight + 4) return

          const deckBottom =
            deck.getBoundingClientRect().bottom -
            node.getBoundingClientRect().top +
            node.scrollTop
          // When the deck is the last thing in the feed, pinning to the bottom
          // beats aligning to it: the feed's own bottom padding clears the
          // composer, and `scrollIntoView` would tuck the card underneath it.
          node.scrollTop =
            node.scrollHeight - deckBottom <= 160
              ? node.scrollHeight
              : deckBottom - deck.getBoundingClientRect().height - 12
          return
        }
      })
    )
  })

  const [chatsConnectedAtStart, setChatsConnectedAtStart] = createSignal<
    boolean | null
  >(null)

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
  const currentHandle = () => existingHandle() || claimedHandle()

  const chatOptions = createMemo<ChatOption[]>(() => [
    GOOGLE_OPTION,
    SLACK_OPTION,
    ...catalog()
      .filter(
        (connector) => connector.id !== "slack" && connector.id !== "google"
      )
      .map<ChatOption>((connector) => ({
        id: connector.id,
        name: connector.name,
        short: connector.name,
        logoKey: connector.logoKey || connector.id,
        inline: null,
        comingSoon: connector.comingSoon || !connector.enabled,
      })),
  ])

  /** Live truth: does the account satisfy this card right now? */
  const cardSatisfied = (cardID: V2OnboardingCardID): boolean => {
    if (cardID === "connect-chats") return hasConnectedChat()
    if (cardID === "connect-agents") return hasConnectedAgent()
    if (cardID === "enable-notifications") {
      return (
        !isNativeIOSPlatform() || nativeNotificationPermission() === "granted"
      )
    }
    if (cardID === "claim-handle") return Boolean(currentHandle())
    return false
  }

  /**
   * Whether a card should never have been dealt at all.
   *
   * Chats latches on the value observed when the deck opened. Connecting an app
   * while the card is on screen should show the win and leave room to add
   * another — not pull the card out from under the tap that earned it.
   */
  const isReallyComplete = (cardID: V2OnboardingCardID): boolean =>
    cardID === "connect-chats"
      ? chatsConnectedAtStart() === true
      : cardSatisfied(cardID)

  const taskCards = createMemo(() => {
    v2OnboardingStateRevision()
    const currentUID = uid()
    if (!currentUID) return []
    return props.setup.cards.filter(
      (card) =>
        card.id !== "setup-complete" &&
        !isV2OnboardingCardResolved(currentUID, card.id) &&
        !isReallyComplete(card.id)
    )
  })

  // Snoozed cards keep their relative order but sit behind everything still
  // waiting for a first answer.
  const remainingCards = createMemo(() => {
    const later = snoozed()
    const pending = taskCards()
    const ordered = [
      ...pending.filter((card) => !later.includes(card.id)),
      ...pending.filter((card) => later.includes(card.id)),
    ]
    if (ordered.length > 0) return ordered
    const currentUID = uid()
    const closing = props.setup.cards.find(
      (card) => card.id === "setup-complete"
    )
    if (!closing || !currentUID) return []
    return isV2OnboardingCardResolved(currentUID, closing.id) ? [] : [closing]
  })

  const currentCard = createMemo(() => remainingCards()[0])
  const isClosingCard = createMemo(() => currentCard()?.id === "setup-complete")
  const backingLayerCount = createMemo(() =>
    Math.min(2, Math.max(0, remainingCards().length - 1))
  )

  /** Progress is measured against real setup work, never the closing card. */
  const progress = createMemo(() => {
    v2OnboardingStateRevision()
    const currentUID = uid()
    const ids = v2OnboardingTaskCardIDs()
    const done = ids.filter(
      (cardID) =>
        cardSatisfied(cardID) ||
        (currentUID &&
          v2OnboardingCardResolution(currentUID, cardID) !== undefined)
    )
    const active = currentCard()?.id
    const index = active ? ids.indexOf(active as V2OnboardingCardID) : -1
    return {
      total: ids.length,
      resolved: done.length,
      completed: ids.filter((cardID) => cardSatisfied(cardID)).length,
      step: index >= 0 ? index + 1 : ids.length,
      ids,
    }
  })

  // The closing card has to tell the truth about what actually happened. An
  // account that skipped every step is not "set up", and saying so is what
  // earns the offer to pick one of those steps back up.
  const closingTitle = () => {
    const { completed, total } = progress()
    if (completed >= total) return "You're all set"
    if (completed > 0) return "Good start"
    return "Ready when you are"
  }
  const closingSummary = () => {
    const { completed, total } = progress()
    if (completed >= total) {
      return "Everything is connected. Here's where to go."
    }
    if (completed > 0) {
      return `${completed} of ${total} connected. Here's where to go next.`
    }
    return "Nothing is connected yet — that's fine. Start anywhere."
  }

  const stepState = (cardID: V2OnboardingCardID): string => {
    if (cardSatisfied(cardID)) return "done"
    if (currentCard()?.id === cardID) return "current"
    const currentUID = uid()
    if (currentUID && v2OnboardingCardResolution(currentUID, cardID)) {
      return "skipped"
    }
    return "todo"
  }

  const resetCardDrafts = () => {
    setSelectedChatOption("")
    setChatError("")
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

  const resolveCard = (
    cardID: V2OnboardingCardID,
    resolution: "completed" | "skipped"
  ) => {
    const currentUID = uid()
    if (!currentUID) return
    resolveV2OnboardingCard(currentUID, cardID, resolution)
    setSnoozed((current) => current.filter((id) => id !== cardID))
    resetCardDrafts()
  }

  const snoozeCurrentCard = () => {
    const card = currentCard()
    if (!card || card.id === "setup-complete") return
    // A lone remaining card has nowhere to rotate to; skipping it is the only
    // honest reading of "Later" there, and it stays recoverable from the
    // unfinished-setup prompt on the empty conversation.
    if (remainingCards().length <= 1) {
      resolveCard(card.id, "skipped")
      return
    }
    setSnoozed((current) => [
      ...current.filter((id) => id !== card.id),
      card.id,
    ])
    resetCardDrafts()
  }

  const skipEverything = () => {
    const currentUID = uid()
    if (!currentUID) return
    skipRemainingV2OnboardingCards(currentUID)
    setSnoozed([])
    resetCardDrafts()
  }

  const closeDeck = () => {
    const currentUID = uid()
    if (!currentUID) return
    resolveV2OnboardingCard(currentUID, "setup-complete", "completed")
  }

  // Existing account state is the authority. These effects merely persist the
  // fact that a real query or mutation has verified completion.
  createEffect(() => {
    if (!uid() || googlePending() || slackPending()) return
    if (chatsConnectedAtStart() === null) {
      setChatsConnectedAtStart(hasConnectedChat())
    }
    if (chatsConnectedAtStart() === true) {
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

  const optionConnected = (option: ChatOption): boolean => {
    if (option.inline === "google") return googleConnected()
    if (option.inline === "slack") return slackConnected()
    return false
  }
  const optionConnecting = (option: ChatOption): boolean => {
    if (option.inline === "google") return googleOAuth.isConnecting()
    if (option.inline === "slack") return slackOAuth.isConnecting()
    return false
  }

  const openConnectionsSettings = () => {
    // Chat connections live in Settings → Apps, alongside GitHub and Google.
    setSettingsSurfaceTab("apps")
    requestSettings()
  }

  const selectChatOption = (option: ChatOption) => {
    if (optionConnected(option) || optionConnecting(option)) return
    setChatError("")
    setSelectedChatOption((current) => (current === option.id ? "" : option.id))
  }

  const runChatPrimaryAction = async () => {
    const option = chatOptions().find(
      (candidate) => candidate.id === selectedChatOption()
    )
    if (!option) return
    if (!option.inline) {
      openConnectionsSettings()
      return
    }
    setChatError("")
    try {
      await (option.inline === "google"
        ? googleOAuth.connect()
        : slackOAuth.connect())
    } catch (error) {
      setChatError(
        errorMessage(
          error,
          `Ditto could not start the ${option.name} sign-in. Try again, or set it up from Settings → Connections.`
        )
      )
    }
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
        "Copied. Run it in your terminal, finish the claim link, then check the connection."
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
      "No claimed agent yet. Finish the claim link your agent printed, then check again."
    )
  }

  const handleDraftError = createMemo(() =>
    handleDraft().trim() ? validateDittoHandle(handleDraft().trim()) : ""
  )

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
      setHandleError(errorMessage(error, "Ditto could not claim that handle"))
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
    if (Math.abs(deltaX) < CARD_SWIPE_COMMIT_PX) return
    snoozeCurrentCard()
  }

  return (
    <Show when={currentCard()}>
      {(card) => (
        <section class="v2-onboarding" aria-label="New account setup">
          <div
            ref={(element) => (refs.deck = element)}
            class="v2-onboarding-deck"
            data-remaining={remainingCards().length}
          >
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
              classList={{ "is-swiping": isSwiping() }}
              data-card-id={card().id}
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
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                  return
                }
                event.preventDefault()
                snoozeCurrentCard()
              }}
            >
              <div class="v2-onboarding-card-header">
                <ol
                  class="v2-onboarding-card-progress"
                  aria-label={`Setup progress: step ${progress().step} of ${progress().total}`}
                >
                  <For each={progress().ids}>
                    {(cardID) => (
                      <li data-state={stepState(cardID)}>
                        <span class="sr-only">{stepState(cardID)}</span>
                      </li>
                    )}
                  </For>
                </ol>
                <p class="v2-onboarding-card-step">
                  <Show
                    when={!isClosingCard()}
                    fallback={
                      <>
                        {progress().completed}/{progress().total}
                      </>
                    }
                  >
                    {progress().step}/{progress().total}
                  </Show>
                </p>
                <Show
                  when={!isClosingCard()}
                  fallback={
                    <button
                      type="button"
                      class="v2-onboarding-card-close"
                      onClick={closeDeck}
                      aria-label="Close setup"
                    >
                      <V2Icon name="close" />
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="v2-onboarding-card-close"
                    onClick={snoozeCurrentCard}
                    aria-label={`Show ${card().title} later`}
                  >
                    <V2Icon name="close" />
                  </button>
                </Show>
              </div>

              <h2>{isClosingCard() ? closingTitle() : card().title}</h2>
              <p class="v2-onboarding-card-summary">
                {isClosingCard() ? closingSummary() : card().summary}
              </p>

              <div class="v2-onboarding-card-controls">
                <Switch>
                  <Match when={card().id === "connect-chats"}>
                    <div class="v2-onboarding-control-section v2-onboarding-chat-controls">
                      <div class="v2-onboarding-card-body">
                        <Show
                          when={!googlePending() && !slackPending()}
                          fallback={
                            <p role="status">Checking your connections…</p>
                          }
                        >
                          <div
                            class="v2-onboarding-provider-list"
                            role="group"
                            aria-label="Chat apps Ditto can connect to"
                          >
                            <For each={chatOptions()}>
                              {(option) => {
                                const connected = () => optionConnected(option)
                                const connecting = () =>
                                  optionConnecting(option)
                                const selected = () =>
                                  selectedChatOption() === option.id
                                const state = () =>
                                  connected()
                                    ? "connected"
                                    : connecting()
                                      ? "connecting"
                                      : option.comingSoon
                                        ? "soon"
                                        : selected()
                                          ? "selected"
                                          : "idle"

                                return (
                                  <button
                                    type="button"
                                    class="v2-onboarding-provider-tile"
                                    data-provider={option.id}
                                    data-state={state()}
                                    aria-label={
                                      connected()
                                        ? `${option.name} connected`
                                        : option.comingSoon
                                          ? `${option.name} coming soon`
                                          : selected()
                                            ? `Deselect ${option.name}`
                                            : `Select ${option.name}`
                                    }
                                    aria-pressed={connected() || selected()}
                                    disabled={
                                      connected() ||
                                      connecting() ||
                                      option.comingSoon
                                    }
                                    onClick={() => selectChatOption(option)}
                                  >
                                    <OptionMark option={option} />
                                    <span class="v2-onboarding-provider-name">
                                      {option.short}
                                    </span>
                                    <Show
                                      when={
                                        connected() ||
                                        selected() ||
                                        option.comingSoon
                                      }
                                    >
                                      <span
                                        class="v2-onboarding-provider-badge"
                                        aria-hidden="true"
                                      >
                                        <Show
                                          when={!option.comingSoon}
                                          fallback="Soon"
                                        >
                                          <V2Icon name="check" />
                                        </Show>
                                      </span>
                                    </Show>
                                  </button>
                                )
                              }}
                            </For>
                          </div>
                        </Show>
                        <Show when={chatError()}>
                          <p class="v2-onboarding-card-error" role="alert">
                            {chatError()}
                          </p>
                        </Show>
                      </div>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          onClick={snoozeCurrentCard}
                        >
                          {hasConnectedChat() ? "Add later" : "Later"}
                        </button>
                        <Show
                          when={!hasConnectedChat()}
                          fallback={
                            <button
                              type="button"
                              class="v2-onboarding-action v2-onboarding-action-primary"
                              onClick={() =>
                                resolveCard("connect-chats", "completed")
                              }
                            >
                              Done <span aria-hidden="true">→</span>
                            </button>
                          }
                        >
                          <button
                            type="button"
                            class="v2-onboarding-action v2-onboarding-action-primary"
                            disabled={!selectedChatOption()}
                            onClick={() => void runChatPrimaryAction()}
                          >
                            Connect <span aria-hidden="true">→</span>
                          </button>
                        </Show>
                      </div>
                    </div>
                  </Match>

                  <Match when={card().id === "claim-handle"}>
                    <form
                      class="v2-onboarding-control-section"
                      onSubmit={claimHandle}
                    >
                      <div class="v2-onboarding-card-body">
                        <label class="v2-onboarding-field">
                          <span>Ditto handle</span>
                          <span class="v2-onboarding-handle-input">
                            <span aria-hidden="true">@</span>
                            <input
                              value={handleDraft()}
                              onInput={(event) => {
                                setHandleDraft(event.currentTarget.value)
                                setHandleError("")
                              }}
                              autocomplete="username"
                              inputmode="text"
                              placeholder="yourname"
                              aria-invalid={Boolean(handleError())}
                              aria-describedby="v2-onboarding-handle-hint"
                            />
                          </span>
                        </label>
                        <p class="v2-onboarding-handle-preview">
                          <span aria-hidden="true">
                            @{handleDraft().trim() || "yourname"}
                          </span>
                          <small>
                            How friends and anything you share will show you.
                          </small>
                        </p>
                        <p
                          id="v2-onboarding-handle-hint"
                          class="v2-onboarding-truth-note"
                          classList={{
                            "v2-onboarding-card-error": Boolean(
                              handleError() || handleDraftError()
                            ),
                          }}
                          role={handleError() ? "alert" : "status"}
                        >
                          {handleError() ||
                            handleDraftError() ||
                            "3–20 letters, numbers, or underscores."}
                        </p>
                      </div>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          onClick={snoozeCurrentCard}
                        >
                          Later
                        </button>
                        <button
                          type="submit"
                          class="v2-onboarding-action v2-onboarding-action-primary"
                          disabled={
                            !handleDraft().trim() ||
                            Boolean(handleDraftError()) ||
                            handleAvailability.isPending ||
                            setHandle.isPending
                          }
                        >
                          {handleAvailability.isPending || setHandle.isPending
                            ? "Claiming…"
                            : "Claim handle"}
                        </button>
                      </div>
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
                          onClick={snoozeCurrentCard}
                        >
                          Later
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

                  <Match when={card().id === "connect-agents"}>
                    <div class="v2-onboarding-control-section">
                      <div class="v2-onboarding-card-body">
                        <div
                          class="v2-onboarding-choice-grid"
                          role="group"
                          aria-label="Choose an agent"
                        >
                          <For
                            each={Object.keys(AGENT_LABELS) as AgentChoice[]}
                          >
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
                        <Show
                          when={selectedAgent()}
                          fallback={
                            <p class="v2-onboarding-truth-note">
                              Pick an agent to get its one-line setup command.
                            </p>
                          }
                        >
                          {(choice) => (
                            <>
                              <div class="v2-onboarding-command-row">
                                <code class="v2-onboarding-command">
                                  {agentCommand(choice())}
                                </code>
                                <button
                                  type="button"
                                  class="v2-onboarding-command-copy"
                                  onClick={() => void copyAgentSetup()}
                                  aria-label="Copy setup command"
                                >
                                  <V2Icon name="copy" />
                                </button>
                              </div>
                              <ol class="v2-onboarding-steps">
                                <li>Run it in your terminal.</li>
                                <li>
                                  Open the claim link {AGENT_LABELS[choice()]}{" "}
                                  prints.
                                </li>
                                <li>Come back and check the connection.</li>
                              </ol>
                            </>
                          )}
                        </Show>
                        <Show when={agentStatus()}>
                          <p class="v2-onboarding-truth-note" role="status">
                            {agentStatus()}
                          </p>
                        </Show>
                      </div>
                      <div class="v2-onboarding-card-actions">
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-secondary"
                          onClick={snoozeCurrentCard}
                        >
                          Later
                        </button>
                        <button
                          type="button"
                          class="v2-onboarding-action v2-onboarding-action-primary"
                          disabled={agentsPending() || !selectedAgent()}
                          onClick={() => void checkAgentConnection()}
                        >
                          {agentsPending() ? "Checking…" : "Check connection"}
                        </button>
                      </div>
                    </div>
                  </Match>

                  <Match when={card().id === "setup-complete"}>
                    <div class="v2-onboarding-control-section">
                      <div class="v2-onboarding-card-body">
                        <ul class="v2-onboarding-summary">
                          <li data-state={hasConnectedChat() ? "done" : "todo"}>
                            <V2Icon
                              name={hasConnectedChat() ? "check" : "minus"}
                            />
                            <span>
                              {hasConnectedChat()
                                ? "Chats connected"
                                : "No chat app connected yet"}
                            </span>
                          </li>
                          <li data-state={currentHandle() ? "done" : "todo"}>
                            <V2Icon
                              name={currentHandle() ? "check" : "minus"}
                            />
                            <span>
                              {currentHandle()
                                ? `@${currentHandle()} is yours`
                                : "Handle not claimed yet"}
                            </span>
                          </li>
                          <li
                            data-state={hasConnectedAgent() ? "done" : "todo"}
                          >
                            <V2Icon
                              name={hasConnectedAgent() ? "check" : "minus"}
                            />
                            <span>
                              {hasConnectedAgent()
                                ? "Coding agent connected"
                                : "No coding agent connected yet"}
                            </span>
                          </li>
                        </ul>
                        <div
                          class="v2-onboarding-explore"
                          role="group"
                          aria-label="Where to go next"
                        >
                          <Show when={!hasConnectedChat()}>
                            <button
                              type="button"
                              class="v2-onboarding-explore-item"
                              onClick={() => {
                                closeDeck()
                                openConnectionsSettings()
                              }}
                            >
                              <V2Icon name="plug" />
                              <span>
                                <strong>Connect an app</strong>
                                <small>
                                  Slack, Discord, Telegram and the rest, in one
                                  list.
                                </small>
                              </span>
                              <V2Icon name="forward" />
                            </button>
                          </Show>
                          <button
                            type="button"
                            class="v2-onboarding-explore-item"
                            onClick={() => {
                              closeDeck()
                              requestMemories()
                            }}
                          >
                            <V2Icon name="knowledge-graph" />
                            <span>
                              <strong>Memory</strong>
                              <small>
                                Everything Ditto knows, and where it learned it.
                              </small>
                            </span>
                            <V2Icon name="forward" />
                          </button>
                          <button
                            type="button"
                            class="v2-onboarding-explore-item"
                            onClick={() => {
                              closeDeck()
                              requestFiles()
                            }}
                          >
                            <V2Icon name="folder" />
                            <span>
                              <strong>Files</strong>
                              <small>
                                Drop in documents and ask questions about them.
                              </small>
                            </span>
                            <V2Icon name="forward" />
                          </button>
                          <Show when={hasConnectedChat()}>
                            <button
                              type="button"
                              class="v2-onboarding-explore-item"
                              onClick={() => {
                                closeDeck()
                                openConnectionsSettings()
                              }}
                            >
                              <V2Icon name="plug" />
                              <span>
                                <strong>More apps</strong>
                                <small>
                                  Every chat app Ditto can read, in one list.
                                </small>
                              </span>
                              <V2Icon name="forward" />
                            </button>
                          </Show>
                        </div>
                      </div>
                      <button
                        type="button"
                        class="v2-onboarding-action v2-onboarding-action-primary v2-onboarding-card-actions"
                        onClick={closeDeck}
                      >
                        Start chatting
                      </button>
                    </div>
                  </Match>
                </Switch>
              </div>

              <Show when={!isClosingCard()}>
                <button
                  type="button"
                  class="v2-onboarding-skip"
                  onClick={skipEverything}
                >
                  Skip setup
                </button>
              </Show>
            </article>
          </div>

          <p id="v2-onboarding-gesture-help" class="sr-only">
            Swipe sideways, or press Left or Right Arrow, to move this card to
            the back of the deck. Vertical gestures scroll the conversation.
          </p>
        </section>
      )}
    </Show>
  )
}
