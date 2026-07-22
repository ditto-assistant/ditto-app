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
import { PixelWaterGrid } from "@/components/brand"
import { V2Glyph, V2Icon, V2Wordmark } from "@/components/v2/V2Brand"
import {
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

interface V2OnboardingDevExperienceProps {
  liveConversation: JSX.Element
  hasLiveMessages: boolean
}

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

const SETUP_CARDS = [
  {
    step: 4,
    eyebrow: "Chats",
    title: "Bring conversations into one place",
    body: "Review Telegram, Slack, Messages, or Gmail. Nothing connects before you approve it.",
    icon: "chat" as const,
  },
  {
    step: 5,
    eyebrow: "Files",
    title: "Let Ditto find the right document",
    body: "Review Drive, Dropbox, Docs, Sheets, GitHub, or local Files without moving anything yet.",
    icon: "folder" as const,
  },
  {
    step: 6,
    eyebrow: "Accounts",
    title: "Choose where Ditto can work",
    body: "Review Google, GitHub, Claude Code, OpenClaw, MCP, or another service one at a time.",
    icon: "user" as const,
  },
  {
    step: 7,
    eyebrow: "Activate",
    title: "Add a recovery contact",
    body: "Email or phone is optional in this design. No verification is fabricated.",
    icon: "bolt" as const,
  },
  {
    step: 8,
    eyebrow: "Notifications",
    title: "Silence noise, surface what matters",
    body: "Permission is optional and denial never blocks the rest of Ditto.",
    icon: "bell" as const,
  },
] as const

const PROVIDERS: Record<4 | 5 | 6, readonly string[]> = {
  4: ["Telegram", "Slack", "Messages", "Gmail"],
  5: ["Drive", "Dropbox", "Docs", "Sheets", "GitHub", "Local Files"],
  6: ["Google", "GitHub", "Claude Code", "OpenClaw", "MCP", "More"],
}

export const V2_ONBOARDING_START_PROMPT_PREFIX =
  "Start Ditto's new-user onboarding with me in this live chat."

const INITIAL_AGENT_PROMPT = `${V2_ONBOARDING_START_PROMPT_PREFIX} Treat the workspace as visually empty for this preview, keep the conversation usable, and do not claim any service is connected. Briefly welcome me, then call ui_action with action show_onboarding_step and target welcome.`

const STEP_PROMPTS: Partial<Record<number, string>> = {
  3: "Introduce the setup deck, then call ui_action with action show_onboarding_step and target setup-deck. Do not claim anything is connected.",
  4: "Guide me through the Connect chats onboarding card. Explain the privacy boundary first, do not claim that any chat service is connected, then call ui_action with action show_onboarding_step and target connect-chats.",
  5: "Guide me through the Connect files onboarding card. Explain what Ditto would request, do not move or claim access to any real files, then call ui_action with action show_onboarding_step and target connect-files.",
  6: "Guide me through the Connect accounts onboarding card. Explain approval and permission scope without claiming an account is connected, then call ui_action with action show_onboarding_step and target connect-accounts.",
  7: "Guide me through the optional activation contact step. Do not invent an email, phone number, or verification result, then call ui_action with action show_onboarding_step and target activate.",
  8: "Guide me through the optional notification permission step. Make clear that denying it does not block onboarding, then call ui_action with action show_onboarding_step and target notifications.",
  9: "Summarize the setup deck as a compact object in this live chat, make clear that the normal composer remains available, then call ui_action with action show_onboarding_step and target unlock.",
  10: "Explain the final onboarding rule: normal messages send once, while only a specific consequential tool action asks for inline confirmation. Then call ui_action with action show_onboarding_step and target confirm.",
}

export default function V2OnboardingDevExperience(
  props: V2OnboardingDevExperienceProps
) {
  const compose = useComposeContext()
  const activeGraph = useActiveGraphState()
  const [selectedProvider, setSelectedProvider] = createSignal<string | null>(
    null
  )
  const [livePromptAttempted, setLivePromptAttempted] = createSignal(false)
  const [liveAgentUnavailable, setLiveAgentUnavailable] = createSignal(false)
  const [liveSubmitReceipt, setLiveSubmitReceipt] =
    createSignal<ComposeSubmitReceipt | null>(null)
  const [liveStartRequested, setLiveStartRequested] = createSignal(false)
  let bootTimer: ReturnType<typeof setTimeout> | undefined
  let welcomeTimer: ReturnType<typeof setTimeout> | undefined
  let liveAgentTimer: ReturnType<typeof setTimeout> | undefined

  const sendLivePrompt = async (
    prompt: string
  ): Promise<ComposeSubmitReceipt> => {
    if (compose.isWaitingForResponse()) {
      const receipt: ComposeSubmitReceipt = {
        status: "blocked",
        reason: "Ditto is already responding.",
      }
      setLiveSubmitReceipt(receipt)
      return receipt
    }
    setLivePromptAttempted(true)
    setLiveAgentUnavailable(false)
    compose.setMessage(prompt)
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
    } else if (
      receipt.status === "blocked" ||
      receipt.status === "failed" ||
      receipt.status === "cancelled" ||
      receipt.status === "unavailable"
    ) {
      setLiveAgentUnavailable(true)
    }
    return receipt
  }

  const startLiveOnboarding = async (): Promise<void> => {
    setLiveAgentUnavailable(false)
    setLivePromptAttempted(true)
    await sendLivePrompt(INITIAL_AGENT_PROMPT)
  }

  createEffect(
    on(v2OnboardingDevRun, () => {
      clearTimeout(bootTimer)
      clearTimeout(welcomeTimer)
      clearTimeout(liveAgentTimer)
      setLivePromptAttempted(false)
      setLiveAgentUnavailable(false)
      setLiveSubmitReceipt(null)
      setLiveStartRequested(false)
      setSelectedProvider(null)
      setV2OnboardingDevStep(0)
      bootTimer = setTimeout(() => setV2OnboardingDevStep(1), 650)
      welcomeTimer = setTimeout(() => {
        setLiveStartRequested(true)
      }, 1150)
    })
  )

  // Switching out of a read-only workspace is URL-driven and can take longer
  // than the boot animation. Wait for the existing graph state to authoritatively
  // report Main before invoking the real composer; never race a write into the
  // previously selected graph.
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

  onCleanup(() => {
    clearTimeout(bootTimer)
    clearTimeout(welcomeTimer)
    clearTimeout(liveAgentTimer)
  })

  const previewStep = (step: number): void => {
    setSelectedProvider(null)
    setV2OnboardingDevStep(step)
  }

  const requestAgentStep = (step: number, prompt?: string): void => {
    setSelectedProvider(null)
    const livePrompt = prompt ?? STEP_PROMPTS[step]
    if (livePrompt) void sendLivePrompt(livePrompt)
  }

  const chooseProvider = (provider: string): void => {
    setSelectedProvider(provider)
    void sendLivePrompt(
      `In this onboarding design preview, explain what permission the ${provider} connection would request. Do not connect it and do not claim success.`
    )
  }

  const liveAgentStatus = (): string => {
    if (liveAgentUnavailable()) {
      return liveSubmitReceipt()?.reason || "Live Ditto did not answer"
    }
    if (liveSubmitReceipt()?.status === "queued") {
      return "Queued with live Ditto"
    }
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

  const currentProviders = () => {
    const step = v2OnboardingDevStep()
    return step === 4 || step === 5 || step === 6 ? PROVIDERS[step] : []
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
            {V2_ONBOARDING_STEP_COUNT} ·{STEP_LABELS[v2OnboardingDevStep()]}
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
              <V2Glyph label="Ditto" />
              <p>{liveAgentStatus()}</p>
              <small>
                Main Ditto is ready. The real composer remains available below.
              </small>
              <Show when={liveAgentUnavailable()}>
                <button
                  type="button"
                  class="v2-onboarding-agent-retry"
                  onClick={() => void startLiveOnboarding()}
                >
                  Retry live Ditto
                </button>
              </Show>
            </div>
          </Match>

          <Match when={v2OnboardingDevStep() >= 2}>
            <div class="v2-onboarding-live-chat">
              <div class="v2-onboarding-welcome-card">
                <V2Glyph thinking={compose.isWaitingForResponse()} />
                <div>
                  <span>Live Ditto agent</span>
                  <strong>{liveAgentStatus()}</strong>
                  <p>
                    Private by default. Connect chats, files, and accounts only
                    when you choose. Nothing below represents a completed
                    connection.
                  </p>
                  <Show when={liveAgentUnavailable()}>
                    <button
                      type="button"
                      class="v2-onboarding-agent-retry"
                      onClick={() => void startLiveOnboarding()}
                    >
                      Retry live Ditto
                    </button>
                  </Show>
                  <Show
                    when={
                      v2OnboardingDevStep() === 2 &&
                      !compose.isWaitingForResponse() &&
                      (props.hasLiveMessages || liveAgentUnavailable())
                    }
                  >
                    <button
                      type="button"
                      class="v2-onboarding-agent-retry"
                      onClick={() => requestAgentStep(3)}
                    >
                      {props.hasLiveMessages
                        ? "Review setup deck"
                        : "Continue in design preview"}
                    </button>
                  </Show>
                </div>
              </div>

              <Show when={props.hasLiveMessages}>
                <div class="v2-onboarding-live-turns">
                  {props.liveConversation}
                </div>
              </Show>

              <Show when={v2OnboardingDevStep() === 3}>
                <section class="v2-onboarding-deck" aria-label="Setup deck">
                  <div class="v2-onboarding-section-heading">
                    <span>Received in chat</span>
                    <h2>Set up only what helps</h2>
                    <p>
                      Review right now or save for later. The live composer does
                      not lock.
                    </p>
                  </div>
                  <div class="v2-onboarding-card-stack">
                    <For each={SETUP_CARDS}>
                      {(card, index) => (
                        <button
                          type="button"
                          class="v2-onboarding-setup-card"
                          style={{ "--card-index": index() }}
                          onClick={() => requestAgentStep(card.step)}
                        >
                          <span class="v2-onboarding-card-icon">
                            <V2Icon name={card.icon} />
                          </span>
                          <span class="v2-onboarding-card-copy">
                            <small>{card.eyebrow}</small>
                            <strong>{card.title}</strong>
                            <span>{card.body}</span>
                          </span>
                          <V2Icon name="forward" />
                        </button>
                      )}
                    </For>
                  </div>
                </section>
              </Show>

              <Show
                when={v2OnboardingDevStep() >= 4 && v2OnboardingDevStep() <= 6}
              >
                <section class="v2-onboarding-connect-card">
                  <div class="v2-onboarding-section-heading">
                    <span>Preview · approval required</span>
                    <h2>{STEP_LABELS[v2OnboardingDevStep()]}</h2>
                    <p>
                      Pick one service to ask the live agent about. This design
                      tool never performs the connection.
                    </p>
                  </div>
                  <div
                    class="v2-onboarding-orbit"
                    aria-label="Available services"
                  >
                    <V2Glyph />
                    <For each={currentProviders()}>
                      {(provider, index) => (
                        <button
                          type="button"
                          classList={{
                            "is-selected": selectedProvider() === provider,
                          }}
                          style={{ "--orbit-index": index() }}
                          onClick={() => chooseProvider(provider)}
                        >
                          <span>{provider.slice(0, 2)}</span>
                          <small>{provider}</small>
                        </button>
                      )}
                    </For>
                  </div>
                  <Show when={selectedProvider()}>
                    <div class="v2-onboarding-approval-preview" role="status">
                      <V2Icon name="lock" />
                      <span>
                        <strong>{selectedProvider()} is not connected</strong>
                        <small>
                          Ditto is explaining the permission boundary in the
                          live response above.
                        </small>
                      </span>
                    </div>
                  </Show>
                  <div class="v2-onboarding-inline-actions">
                    <button type="button" onClick={() => requestAgentStep(3)}>
                      Back to deck
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        requestAgentStep(Math.min(9, v2OnboardingDevStep() + 1))
                      }
                    >
                      Continue
                    </button>
                  </div>
                </section>
              </Show>

              <Show when={v2OnboardingDevStep() === 7}>
                <section class="v2-onboarding-simple-card">
                  <span>Optional</span>
                  <h2>Activate a recovery contact</h2>
                  <p>
                    Enter an email or phone only if you want to. This local
                    design preview does not submit or verify it.
                  </p>
                  <input
                    type="text"
                    inputmode="email"
                    placeholder="Email or phone"
                    aria-label="Email or phone preview"
                  />
                  <div class="v2-onboarding-inline-actions">
                    <button type="button" onClick={() => requestAgentStep(8)}>
                      Skip for now
                    </button>
                    <button type="button" onClick={() => requestAgentStep(8)}>
                      Continue without submitting
                    </button>
                  </div>
                </section>
              </Show>

              <Show when={v2OnboardingDevStep() === 8}>
                <section class="v2-onboarding-simple-card">
                  <V2Icon name="bell" />
                  <span>Permission stays optional</span>
                  <h2>Silence noise. Surface what matters.</h2>
                  <p>
                    Ditto can ask the operating system for notifications, but
                    choosing Not now never blocks onboarding.
                  </p>
                  <div class="v2-onboarding-inline-actions">
                    <button type="button" onClick={() => requestAgentStep(9)}>
                      Not now
                    </button>
                    <button type="button" onClick={() => requestAgentStep(9)}>
                      Preview permission request
                    </button>
                  </div>
                </section>
              </Show>

              <Show when={v2OnboardingDevStep() === 9}>
                <section class="v2-onboarding-collapse-card">
                  <div>
                    <span>Setup deck</span>
                    <strong>Saved in this conversation</strong>
                  </div>
                  <div class="v2-onboarding-collapse-icons" aria-hidden="true">
                    <V2Icon name="chat" />
                    <V2Icon name="folder" />
                    <V2Icon name="user" />
                    <V2Icon name="bell" />
                  </div>
                  <button type="button" onClick={() => requestAgentStep(10)}>
                    Review how confirmation works
                  </button>
                </section>
              </Show>

              <Show when={v2OnboardingDevStep() === 10}>
                <section class="v2-onboarding-confirm-card">
                  <span>Consequential action</span>
                  <h2>Send the prepared message?</h2>
                  <p>
                    Normal chat sends once. Only this specific action asks for
                    confirmation, inline with its scope.
                  </p>
                  <div class="v2-onboarding-action-summary">
                    <V2Icon name="send" />
                    <span>
                      <strong>Preview only</strong>
                      <small>No external message will be sent.</small>
                    </span>
                  </div>
                  <div class="v2-onboarding-inline-actions">
                    <button type="button">Cancel</button>
                    <button
                      type="button"
                      onClick={() =>
                        void sendLivePrompt(
                          "Explain this inline confirmation preview. Do not send or perform any external action."
                        )
                      }
                    >
                      Preview confirmation
                    </button>
                  </div>
                </section>
              </Show>
            </div>
          </Match>
        </Switch>
      </div>
    </section>
  )
}
