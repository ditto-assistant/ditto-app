import { Bot, Brain, Loader2, Plug } from "lucide-solid"
import {
  createSignal,
  flush,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { Portal } from "@solidjs/web"
import { AI_DATA_CONSENT_PRIVACY_POLICY_URL } from "@/api/aiDataConsent"
import { CHAT_ONBOARDING_STEP } from "@/api/onboardingProfile"
import { AIDataConsentDetails } from "@/components/AIDataConsentDialog"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import GateUpdateNotice from "@/components/onboarding/GateUpdateNotice"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "@/components/onboarding/SignupEmailChoices"
import { Disclosure } from "@/components/onboarding/steps/TermsStep"
import { useAcceptTerms } from "@/components/onboarding/useAcceptTerms"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useComposeContext } from "@/contexts/ComposeContext"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"
import "./onboarding.css"

export type WelcomeChoice = "apps" | "chat"

type Point = {
  id: string
  icon: (props: { class?: string }) => JSX.Element
  title: ReturnType<typeof msg>
  body: ReturnType<typeof msg>
  /** The one-line body the chat-first welcome shows. */
  short?: ReturnType<typeof msg>
}

const POINTS: Point[] = [
  {
    id: "main",
    icon: Brain,
    title: msg("Ditto is your main agent"),
    body: msg(
      "Talk to it about anything. It remembers what matters, so you never repeat yourself."
    ),
    short: msg("Talk about anything. It remembers what matters."),
  },
  {
    id: "agents",
    icon: Bot,
    title: msg("Add agents for the rest"),
    body: msg(
      "Specialists for research, ops or code sit next to Ditto in the sidebar and share what it knows."
    ),
  },
  {
    id: "apps",
    icon: Plug,
    title: msg("Connect your apps"),
    body: msg(
      "Slack, Gmail, Calendar, Google Messages and more, so Ditto can find things and act where you already work."
    ),
    short: msg("Gmail, Slack, Calendar and more. You'll pick one next."),
  },
]

const APP_LOGOS = ["slack", "googlemessages", "telegram", "google"]

const TERMS_OF_SERVICE_URL = "https://heyditto.ai/terms"

/**
 * The one screen a new account sees after signing in: what Ditto is, and two
 * ways in. It replaces the multi-step `/onboarding` flow for a plain signup.
 *
 * When the account has not accepted the Terms of Service yet, the same screen
 * carries that consent — the full Terms, the AI processing notice and the
 * signup email choices are all still here, one tap away — and neither action
 * works until it is given. Without pending consent, closing it any way
 * (Escape, the ×, either button) counts as seen.
 *
 * Chat-first onboarding (DITTO-2144) is a full-screen welcome instead, with
 * nothing behind it: a short overview and one "Agree and continue" whose
 * clickwrap line carries the consent, so there is no box to tick. The AI
 * processing notice stays one tap away; email choices keep their defaults and
 * live in Settings. The overview and Connect apps then continue in Ditto's
 * chat.
 */
export default function WelcomeModal(props: {
  open: boolean
  needsTerms: boolean
  /**
   * Chat-first onboarding: the overview and the Connect apps button move into
   * Ditto's chat, so this screen is only the consent with one Continue.
   */
  chat?: boolean
  onDone: (choice: WelcomeChoice) => void
}) {
  const t = useT()
  // An account that accepted an earlier version is re-accepting, not signing
  // up: the backend refuses signup email choices from it with a 400, which
  // left such an account on this screen with nothing happening (DITTO-2140).
  // Same rule as the /onboarding Terms step.
  const updateOnly = () => terms.tos.status?.ever_accepted === true
  const terms = useAcceptTerms({ updateOnly })
  const [agreed, setAgreed] = createSignal(false)
  const [emailChoices, setEmailChoices] = createSignal(
    initialSignupEmailChoices()
  )
  const [openPanel, setOpenPanel] = createSignal<
    "terms" | "ai" | "email" | null
  >(null)
  let title: HTMLElement | undefined
  let consentLabel: HTMLLabelElement | undefined
  let consentBox: HTMLInputElement | undefined
  let consentSection: HTMLDivElement | undefined
  // A press before the box is ticked used to hit a disabled button and do
  // nothing at all, with the box itself scrolled out of view (DITTO-2140).
  // Now the press shows the box and says what it needs.
  const [nudged, setNudged] = createSignal(false)
  const [lastChoice, setLastChoice] = createSignal<WelcomeChoice>("chat")
  // Failed saves in a row: the footer keeps the first to one line and only
  // spells out the connection advice once a retry has failed too.
  const [failedSaves, setFailedSaves] = createSignal(0)
  const toggle = (panel: "terms" | "ai" | "email") =>
    setOpenPanel((current) => (current === panel ? null : panel))

  // Only work in flight disables the buttons, and it says so while it lasts.
  // Missing consent leaves them pressable so a press can explain itself.
  // Recording consent is two writes in sequence (Terms, then AI processing)
  // and takes seconds on a slow link, so the button that was pressed says so
  // until the modal closes instead of looking idle (DITTO-1796).
  const [pendingChoice, setPendingChoice] = createSignal<WelcomeChoice | null>(
    null
  )
  const pressed = (choice: WelcomeChoice) => pendingChoice() === choice
  const busy = () =>
    pendingChoice() !== null ||
    (props.needsTerms && (terms.loading() || terms.saving()))
  // Chat-first consent is the button itself: pressing it is the agreement.
  const clickwrap = () => !!props.chat && props.needsTerms
  const needsAgreement = () => props.needsTerms && !clickwrap() && !agreed()

  // The box lives in the footer, which never scrolls away, so showing it is a
  // focus and a ring; the scroll only matters if the footer itself overflows
  // (very large text on a short screen).
  const showConsent = () => {
    setNudged(true)
    consentLabel?.scrollIntoView({ block: "nearest" })
    consentBox?.focus({ preventScroll: true })
  }

  // The footer's Terms link opens the full text in the scrolling body, and
  // focus goes with it so the keyboard and a screen reader land on what opened.
  const showTerms = () => {
    setOpenPanel("terms")
    flush()
    const toggle = consentSection?.querySelector<HTMLElement>(
      '[aria-controls="welcome-full-terms"]'
    )
    toggle?.scrollIntoView({ block: "start", behavior: "smooth" })
    toggle?.focus({ preventScroll: true })
  }

  const choose = async (choice: WelcomeChoice) => {
    if (busy()) return
    if (props.needsTerms) {
      if (needsAgreement()) {
        showConsent()
        return
      }
      setLastChoice(choice)
      setPendingChoice(choice)
      // Paint the pressed state before the save's transition starts (see
      // useAcceptTerms).
      flush()
      const accepted = await terms.accept(emailChoices())
      if (!accepted) {
        setFailedSaves((count) => count + 1)
        setPendingChoice(null)
        flush()
        return
      }
    }
    props.onDone(choice)
  }

  // The full-screen welcome covers the whole app, so everything behind it is
  // taken out of the tab order and the accessibility tree while it shows:
  // #root and every body-level portal (toasts, drawers), so focus cannot
  // leave the welcome. Only what was not already inert is released.
  const coverApp = (screen: HTMLElement) => {
    const covered = Array.from(document.body.children).filter(
      (element) => !element.contains(screen) && !element.hasAttribute("inert")
    )
    for (const element of covered) element.setAttribute("inert", "")
    return () => {
      for (const element of covered) element.removeAttribute("inert")
    }
  }

  return (
    <Show
      when={!props.chat}
      fallback={
        <Show when={props.open}>
          <Portal>
            <ChatWelcomeScreen
              onMount={(element) => {
                title = element
                element.focus({ preventScroll: true })
              }}
              coverApp={coverApp}
            >
              <ul class="mt-8 w-full space-y-4 text-left" role="list">
                <For each={POINTS.filter((point) => point.id !== "agents")}>
                  {(point) => (
                    <li class="flex gap-4">
                      <span
                        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40"
                        aria-hidden="true"
                      >
                        <point.icon class="h-5 w-5 text-foreground" />
                      </span>
                      <span class="min-w-0">
                        <span class="block text-sm font-semibold">
                          {t(point.title)}
                        </span>
                        <span class="mt-0.5 block text-sm leading-6 text-muted-foreground">
                          {t(point.short ?? point.body)}
                        </span>
                      </span>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={openPanel() === "ai"}>
                <div
                  id="welcome-ai-details"
                  class="mt-6 w-full rounded-xl border border-border p-4 text-left"
                >
                  <AIDataConsentDetails error={terms.saveError()} />
                </div>
              </Show>
              <div class="mt-10 flex w-full flex-col gap-3">
                {/* The screen covers the shell and its bell, the only other
                    place to apply a waiting update (DITTO-2140). */}
                <GateUpdateNotice class="w-full" />
                {/* No box to point at: the status line only appears for a
                    save in progress or one that failed. */}
                <Show
                  when={
                    props.needsTerms &&
                    (terms.loading() || terms.saving() || !!terms.saveError())
                  }
                >
                  <ConsentStatus
                    agreed
                    nudged={false}
                    loading={terms.loading()}
                    saving={terms.saving()}
                    error={terms.saveError()}
                    repeated={failedSaves() > 1}
                    onRetry={() => void choose(lastChoice())}
                  />
                </Show>
                <Button
                  type="button"
                  size="lg"
                  class="w-full"
                  disabled={busy()}
                  data-testid="welcome-continue"
                  aria-busy={pressed("chat") ? "true" : "false"}
                  onClick={() => void choose("chat")}
                >
                  <Show when={pressed("chat")}>
                    <Loader2
                      class="mr-2 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  </Show>
                  <Show when={clickwrap()} fallback={<T>Continue</T>}>
                    <T>Agree and continue</T>
                  </Show>
                </Button>
                {/* Clickwrap: the agreement sits right under the button it
                    applies to. */}
                <Show when={clickwrap()}>
                  <p
                    class="text-center text-xs leading-5 text-muted-foreground"
                    data-testid="welcome-modal-clickwrap"
                  >
                    <T>
                      By continuing, you agree to the{" "}
                      <a
                        href={TERMS_OF_SERVICE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-medium text-foreground underline underline-offset-4"
                      >
                        Terms of Service
                      </a>{" "}
                      and{" "}
                      <a
                        href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-medium text-foreground underline underline-offset-4"
                      >
                        Privacy Policy
                      </a>
                      , confirm you're 18 or older, and consent to Ditto sending
                      your messages, uploads, voice data and relevant app
                      context to selected AI providers to provide the service.
                    </T>{" "}
                    <button
                      type="button"
                      class="font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-expanded={openPanel() === "ai" ? "true" : "false"}
                      aria-controls="welcome-ai-details"
                      onClick={() => toggle("ai")}
                    >
                      <T>What gets sent to AI providers</T>
                    </button>
                  </p>
                  <button
                    type="button"
                    class="mx-auto min-h-10 rounded-md px-3 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    disabled={terms.saving()}
                    onClick={terms.decline}
                  >
                    <T>Decline and sign out</T>
                  </button>
                </Show>
              </div>
            </ChatWelcomeScreen>
          </Portal>
        </Show>
      }
    >
      <Dialog
        open={props.open}
        onOpenChange={(open) => {
          // Consent cannot be dismissed past; everything else counts as seen.
          if (!open && !props.needsTerms) props.onDone("chat")
        }}
      >
        <DialogContent
          class="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[520px]"
          hideCloseButton={props.needsTerms}
          data-testid="welcome-modal"
          onOpenAutoFocus={(event) => {
            // Start at the top, on the heading: focusing the first control (the
            // consent box) scrolled a phone straight past the overview.
            event.preventDefault()
            title?.focus({ preventScroll: true })
          }}
          style={{
            "max-height":
              "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1.5rem)",
          }}
        >
          <div
            class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-7 pb-4 sm:px-8 sm:pt-9"
            style={{ "-webkit-overflow-scrolling": "touch" }}
          >
            <DialogHeader class="items-center text-center sm:text-center">
              <span class="welcome-modal-mark" role="img" aria-label="Ditto" />
              <DialogTitle
                ref={(element: HTMLElement) => (title = element)}
                tabIndex={-1}
                class="mt-3 text-2xl font-semibold tracking-tight focus:outline-none"
              >
                <T>Meet Ditto</T>
              </DialogTitle>
              <DialogDescription class="max-w-sm text-center text-sm leading-6">
                <T>
                  One assistant that remembers you, works with your other agents
                  and plugs into the apps you use.
                </T>
              </DialogDescription>
            </DialogHeader>

            <ul class="mt-7 space-y-5" role="list">
              <For each={POINTS}>
                {(point) => (
                  <li class="flex gap-4">
                    <span
                      class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40"
                      aria-hidden="true"
                    >
                      <point.icon class="h-5 w-5 text-foreground" />
                    </span>
                    <span class="min-w-0">
                      <span class="block text-sm font-semibold">
                        {t(point.title)}
                      </span>
                      <span class="mt-0.5 block text-sm leading-6 text-muted-foreground">
                        {t(point.body)}
                      </span>
                      <Show when={point.id === "apps"}>
                        <span class="mt-2 flex gap-1.5" aria-hidden="true">
                          <For each={APP_LOGOS}>
                            {(provider) => (
                              <span class="flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-background">
                                <ConnectorLogo
                                  provider={provider}
                                  size={14}
                                  decorative
                                />
                              </span>
                            )}
                          </For>
                        </span>
                      </Show>
                    </span>
                  </li>
                )}
              </For>
            </ul>

            <Show when={props.needsTerms}>
              <div
                ref={(element: HTMLDivElement) => (consentSection = element)}
                class="mt-7 space-y-2"
                data-testid="welcome-modal-consent"
              >
                {/* What the box in the footer agrees to, in full. The box itself
                    sits in the footer so it is never below the fold
                    (DITTO-2164); this stays here, where there is room for it. */}
                <div
                  id="welcome-consent-statement"
                  class="rounded-xl border border-border p-3.5 text-[13px] leading-5 text-muted-foreground"
                >
                  <T>
                    I agree to the Terms of Service and consent to Ditto sending
                    my messages, uploads, voice data, and relevant app context
                    to Ditto and selected AI providers to provide the service,
                    as described here.
                  </T>
                  <span class="mt-1 block">
                    <T>Continuing also confirms you're 18 or older.</T>
                  </span>
                </div>
                <Disclosure
                  id="welcome-full-terms"
                  label={<T>Read the full Terms of Service</T>}
                  open={openPanel() === "terms"}
                  onToggle={() => toggle("terms")}
                >
                  <Show
                    when={!terms.loading() && !terms.tos.error}
                    fallback={
                      <p class="p-4 text-sm text-muted-foreground">
                        <Show
                          when={terms.tos.error}
                          fallback={<T>Loading the Terms of Service…</T>}
                        >
                          <T>
                            The Terms of Service couldn't load. Check your
                            connection and try again.
                          </T>
                        </Show>
                      </p>
                    }
                  >
                    <div class="max-h-[min(40vh,22rem)] overflow-y-auto p-4 custom-scrollbar">
                      <MarkdownRenderer class="prose prose-sm dark:prose-invert max-w-none">
                        {terms.tos.tos?.content ?? ""}
                      </MarkdownRenderer>
                    </div>
                  </Show>
                </Disclosure>
                <Disclosure
                  id="welcome-ai-details"
                  label={<T>What gets sent to AI providers</T>}
                  open={openPanel() === "ai"}
                  onToggle={() => toggle("ai")}
                >
                  <div class="p-4">
                    <AIDataConsentDetails error={terms.saveError()} />
                  </div>
                </Disclosure>
                {/* Shown once the Terms status says this is a first acceptance; an
                  account re-accepting cannot record signup choices. */}
                <Show when={terms.tos.status && !updateOnly()}>
                  <Disclosure
                    id="welcome-email-choices"
                    label={<T>Emails from Ditto</T>}
                    open={openPanel() === "email"}
                    onToggle={() => toggle("email")}
                  >
                    <div class="px-4 pb-4">
                      <SignupEmailChoices
                        value={emailChoices()}
                        onChange={setEmailChoices}
                        disabled={terms.loading() || terms.saving()}
                      />
                    </div>
                  </Disclosure>
                </Show>
              </div>
            </Show>
          </div>

          <DialogFooter
            data-testid="welcome-modal-footer"
            class={cn(
              "shrink-0 flex-col gap-2 border-t bg-background px-5 pt-3 sm:flex-col sm:px-8 [@media(max-height:700px)]:gap-1.5 [@media(max-height:700px)]:pt-2"
            )}
            style={{
              "padding-bottom": "calc(1rem + env(safe-area-inset-bottom, 0px))",
            }}
          >
            {/* The modal isolates the shell, whose bell is the only other place
                to apply a waiting update. Without this, a bug in the modal kept
                people on the broken build after its fix shipped (DITTO-2140). */}
            <GateUpdateNotice class="w-full" />
            <Show when={props.needsTerms}>
              <div class="flex flex-col" data-testid="welcome-consent-row">
                <label
                  ref={(element: HTMLLabelElement) => (consentLabel = element)}
                  for="welcome-consent"
                  class={cn(
                    "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-1 py-1.5 text-[13px] leading-5 font-medium",
                    nudged() &&
                      !agreed() &&
                      "ring-2 ring-ring ring-offset-2 ring-offset-background"
                  )}
                >
                  <input
                    ref={(element: HTMLInputElement) => (consentBox = element)}
                    id="welcome-consent"
                    aria-describedby="welcome-consent-statement welcome-consent-status"
                    type="checkbox"
                    checked={agreed()}
                    onChange={(event) => {
                      terms.setSaveError(null)
                      setNudged(false)
                      setAgreed(event.currentTarget.checked)
                    }}
                    disabled={terms.loading() || terms.saving()}
                    class="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  />
                  <span>
                    <T>
                      I agree to the Terms of Service and to AI processing, and
                      I'm 18 or older.
                    </T>
                  </span>
                </label>
                <p class="flex flex-wrap gap-x-3 pl-8 text-xs leading-5 text-muted-foreground">
                  <button
                    type="button"
                    class="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={showTerms}
                  >
                    <T>Terms of Service</T>
                  </button>
                  <a
                    href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <T>Privacy Policy</T>
                  </a>
                </p>
              </div>
              <ConsentStatus
                agreed={agreed()}
                nudged={nudged()}
                loading={terms.loading()}
                saving={terms.saving()}
                error={terms.saveError()}
                repeated={failedSaves() > 1}
                onRetry={() => void choose(lastChoice())}
              />
            </Show>
            <Button
              type="button"
              size="lg"
              class="w-full aria-disabled:opacity-60"
              disabled={busy()}
              aria-disabled={needsAgreement() ? "true" : undefined}
              aria-describedby={
                props.needsTerms ? "welcome-consent-status" : undefined
              }
              data-testid="welcome-connect-apps"
              aria-busy={pressed("apps") ? "true" : "false"}
              onClick={() => void choose("apps")}
            >
              <Show when={pressed("apps")}>
                <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              </Show>
              <T>Connect apps</T>
            </Button>
            <Button
              type="button"
              size="lg"
              variant="secondary"
              class="w-full aria-disabled:opacity-60"
              disabled={busy()}
              aria-disabled={needsAgreement() ? "true" : undefined}
              aria-describedby={
                props.needsTerms ? "welcome-consent-status" : undefined
              }
              data-testid="welcome-start-chatting"
              aria-busy={pressed("chat") ? "true" : "false"}
              onClick={() => void choose("chat")}
            >
              <Show when={pressed("chat")}>
                <Loader2 class="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              </Show>
              <T>Start chatting</T>
            </Button>
            <Show when={props.needsTerms}>
              <button
                type="button"
                class="mx-auto min-h-10 rounded-md px-3 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                disabled={terms.saving()}
                onClick={terms.decline}
              >
                <T>Decline and sign out</T>
              </button>
            </Show>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Show>
  )
}

/**
 * The chat-first welcome's page: the whole screen, nothing of the app behind
 * it, its content centred in one narrow column that scrolls on a short
 * screen. It is a modal page, so it takes focus and covers the app for
 * assistive technology while it shows.
 */
function ChatWelcomeScreen(props: {
  onMount: (title: HTMLElement) => void
  coverApp: (screen: HTMLElement) => () => void
  children: JSX.Element
}) {
  let screen: HTMLDivElement | undefined
  let title: HTMLElement | undefined
  onSettled(() => {
    if (title) props.onMount(title)
    return screen ? props.coverApp(screen) : undefined
  })
  return (
    <div
      ref={(element: HTMLDivElement) => (screen = element)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      class="fixed inset-0 z-[400] flex overflow-y-auto overscroll-contain bg-background text-foreground"
      data-testid="welcome-modal"
      data-layout="screen"
      style={{
        "padding-top": "env(safe-area-inset-top, 0px)",
        "padding-bottom": "env(safe-area-inset-bottom, 0px)",
      }}
    >
      <div class="m-auto flex w-full max-w-sm flex-col items-center px-6 py-10 text-center">
        <span class="welcome-modal-mark" role="img" aria-label="Ditto" />
        <h1
          id="welcome-title"
          ref={(element: HTMLHeadingElement) => (title = element)}
          tabindex={-1}
          class="mt-4 text-3xl font-semibold tracking-tight focus:outline-none"
        >
          <T>Meet Ditto</T>
        </h1>
        <p class="mt-2 text-sm leading-6 text-muted-foreground">
          <T>One assistant that remembers you and works in the apps you use.</T>
        </p>
        {props.children}
      </div>
    </div>
  )
}

/**
 * One line between the consent box and the buttons that says what stands
 * between the person and the next screen: the box to tick after a press, the
 * save in progress, or a failed save with a way to try again. It lives in the
 * footer with the box, which never scrolls, because a toast can sit behind the
 * modal. Before any press it is empty: the box right above says it all.
 */
function ConsentStatus(props: {
  agreed: boolean
  nudged: boolean
  loading: boolean
  saving: boolean
  /** The hook's message: the toast shows it; the footer keeps to one line. */
  error: string | null
  /** A retry failed too: say what to check, not only to try again. */
  repeated: boolean
  onRetry: () => void
}) {
  return (
    // One line kept free: the line swaps between states (loading, the hint,
    // saving, a failed save) and the footer must not jump under a finger that
    // is already on its way to the buttons. Every state fits that line at a
    // phone's width, so nothing is reserved that the body would pay for.
    <div
      id="welcome-consent-status"
      class="flex min-h-5 flex-col items-center justify-center text-center text-xs leading-5"
    >
      <Switch>
        <Match when={props.saving || props.loading}>
          <p
            role="status"
            class="inline-flex items-center gap-2 text-muted-foreground"
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <Show when={props.saving} fallback={<T>Loading the Terms…</T>}>
              <T>Saving your agreement…</T>
            </Show>
          </p>
        </Match>
        <Match when={props.error}>
          {/*
            Message and Try again share one line. The hook's full message
            (with the VPN advice) wrapped to three lines on a phone and,
            stacked over a 40px button, grew the footer by up to 130px
            (DITTO-2166). The advice waits until a retry has failed too; the
            toast still carries the hook's message.
          */}
          <p
            role="alert"
            class="text-status-negative"
            data-testid="welcome-consent-error"
          >
            <Show
              when={props.repeated}
              fallback={<T>Couldn't save your agreement.</T>}
            >
              <T>
                Still couldn't save. Check your connection: a VPN or firewall
                can block Ditto.
              </T>
            </Show>{" "}
            {/* A 24px target; the negative margin keeps the line at 20px. */}
            <button
              type="button"
              class="-my-0.5 rounded-sm px-1 py-0.5 font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => props.onRetry()}
            >
              <T>Try again</T>
            </button>
          </p>
        </Match>
        <Match when={!props.agreed && props.nudged}>
          <p role="alert" class="font-medium text-foreground">
            <T>
              Tick the box above to agree to the Terms, then press the button
              again.
            </T>
          </p>
        </Match>
      </Switch>
    </div>
  )
}

/**
 * The welcome modal as HomeScreen's gate opens it: records that the account
 * has seen it and takes the person where they chose.
 */
export function WelcomeGateModal(props: {
  needsTerms: boolean
  /** Chat-first onboarding: see WelcomeModal's `chat`. */
  chat?: boolean
  onClosed: () => void
}) {
  const patch = usePatchOnboardingProfile()
  const surfaces = useSurfaceCoordinator()
  const compose = useComposeContext()
  const [open, setOpen] = createSignal(true)

  // Seen is seen: either button, Escape or the × finishes setup for good, so
  // the modal never comes back for this account on any device.
  const done = (choice: WelcomeChoice) => {
    setOpen(false)
    patch.mutate({
      completed: true,
      steps: {
        ...(props.needsTerms ? { terms: "completed" as const } : {}),
        // Marks the account as chat-onboarded, so the card-on-file step only
        // ever asks people who came through this flow.
        ...(props.chat ? { [CHAT_ONBOARDING_STEP]: "completed" as const } : {}),
        done: "completed",
      },
    })
    if (choice === "apps") {
      // Same destination as the sidebar's Connect apps card.
      surfaces.openSettings("apps")
    } else {
      surfaces.openMainAgent()
      queueMicrotask(() => compose.focusMainInput())
    }
    props.onClosed()
  }

  // With nothing to consent to, chat-first onboarding has no screen at all:
  // the person lands in Ditto's chat, which asks what to connect.
  if (props.chat && !props.needsTerms) {
    queueMicrotask(() => done("chat"))
    return null
  }

  return (
    <WelcomeModal
      open={open()}
      needsTerms={props.needsTerms}
      chat={props.chat}
      onDone={done}
    />
  )
}
