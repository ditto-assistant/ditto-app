import { useNavigate } from "@solidjs/router"
import {
  Ban,
  ChevronDown,
  DoorOpen,
  FileText,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { toast } from "@/lib/toast"
import { AI_DATA_CONSENT_PRIVACY_POLICY_URL } from "@/api/aiDataConsent"
import { AIDataConsentDetails } from "@/components/AIDataConsentDialog"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import StepFrame from "@/components/onboarding/StepFrame"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "@/components/onboarding/SignupEmailChoices"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useTermsOfService } from "@/hooks/useTermsOfService"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/types/errors"
import type { JSX } from "@solidjs/web"

type Point = {
  icon: (props: { class?: string }) => JSX.Element
  title: ReturnType<typeof msg>
  body: ReturnType<typeof msg>
}

/**
 * Plain-language reading of the Terms of Service (v2.0, sections 1, 3, 4, 5, 7
 * and 10) and the AI processing notice. It summarizes; it never replaces the
 * full text, which is one tap away and is what the checkbox agrees to. Keep
 * each line traceable to a section — if the terms change, change this too.
 */
const POINTS: Point[] = [
  {
    icon: ShieldCheck,
    title: msg("You're 18 or older"),
    body: msg(
      "Ditto is for adults. Continuing confirms you're at least 18 and can accept these terms for yourself."
    ),
  },
  {
    icon: FileText,
    title: msg("What you make stays yours"),
    body: msg(
      "You keep the rights to what you put in and to what Ditto writes for you. Ditto stores it so it can remember you."
    ),
  },
  {
    icon: Sparkles,
    title: msg("AI can be wrong"),
    body: msg(
      "Check what Ditto writes before you rely on it, and confirm anything important before an agent acts for you."
    ),
  },
  {
    icon: Send,
    title: msg("AI providers handle your requests"),
    body: msg(
      "To answer, Ditto sends the messages, files and context a request needs to the AI provider serving it."
    ),
  },
  {
    icon: Ban,
    title: msg("No abuse, fraud or illegal use"),
    body: msg(
      "Accounts that harm people or break the law can be suspended. Automated high-stakes decisions about people are not allowed."
    ),
  },
  {
    icon: DoorOpen,
    title: msg("Leave whenever you want"),
    body: msg(
      "You can stop using Ditto and ask us to delete your data. Some records stay briefly in backups and security logs."
    ),
  },
]

function Disclosure(props: {
  id: string
  label: JSX.Element
  open: boolean
  onToggle: () => void
  children: JSX.Element
}) {
  return (
    <div class="overflow-hidden rounded-xl border border-border">
      <button
        type="button"
        class="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-sm font-medium hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-expanded={props.open ? "true" : "false"}
        aria-controls={props.id}
        onClick={() => props.onToggle()}
      >
        {props.label}
        <ChevronDown
          class={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            props.open && "rotate-180"
          )}
          aria-hidden="true"
        />
      </button>
      <Show when={props.open}>
        <div id={props.id} class="border-t border-border bg-muted/15">
          {props.children}
        </div>
      </Show>
    </div>
  )
}

export default function TermsStep(props: {
  eyebrow: JSX.Element
  /** An established account re-accepting a new version, not a new account. */
  updateOnly: boolean
  accepted: boolean
  onAccepted: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const tosService = useTermsOfService()
  const aiDataConsent = useAIDataConsent()
  const [agreed, setAgreed] = createSignal(false)
  const [emailChoices, setEmailChoices] = createSignal(
    initialSignupEmailChoices()
  )
  const [saving, setSaving] = createSignal(false)
  const [saveError, setSaveError] = createSignal<string | null>(null)
  const [openPanel, setOpenPanel] = createSignal<"terms" | "ai" | null>(null)

  const loading = () =>
    tosService.tosLoading ||
    tosService.statusLoading ||
    aiDataConsent.isLoading()

  const toggle = (panel: "terms" | "ai") =>
    setOpenPanel((current) => (current === panel ? null : panel))

  const decline = () => {
    track("tos_declined", { new_account: props.updateOnly ? "false" : "true" })
    showConfirmationDialog({
      title: t(msg("Sign out?")),
      content: t(
        msg(
          "Ditto needs you to accept the Terms of Service before you can use it. You can sign out instead and come back any time."
        )
      ),
      confirmLabel: t(msg("Sign out")),
      cancelLabel: t(msg("Keep reviewing")),
      variant: "destructive",
      onConfirm: async () => {
        await signOut()
        localStorage.clear()
        navigate("/login")
      },
    })
  }

  const accept = async () => {
    const tos = tosService.tos
    if (!user()?.uid || !tos?.id) {
      toast.error(t(msg("Unable to save consent. Please try again.")))
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const ok = await tosService.acceptTOS(
        tos.id,
        true,
        props.updateOnly ? undefined : emailChoices()
      )
      if (!ok) throw new Error("Failed to record terms acceptance")
      track("tos_accepted", {
        new_account: props.updateOnly ? "false" : "true",
      })
      if (!aiDataConsent.hasAccepted()) {
        await aiDataConsent.acceptAIDataConsent("post_tos", { passive: true })
      }
      props.onAccepted()
    } catch (error) {
      const message = getErrorMessage(error)
      setSaveError(message)
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={
        props.updateOnly ? (
          <T>We've updated our Terms</T>
        ) : (
          <T>Welcome to Ditto</T>
        )
      }
      lede={
        props.updateOnly ? (
          <T>
            Here's what they mean in plain words. Agree to keep using Ditto.
          </T>
        ) : (
          <T>
            Before you start, here's what you're agreeing to — in plain words,
            with the full terms one tap away.
          </T>
        )
      }
      primary={
        props.accepted
          ? { label: <T>Continue</T>, onClick: props.onAccepted }
          : {
              label: <T>Agree and continue</T>,
              onClick: () => void accept(),
              disabled: loading() || !agreed(),
              busy: saving(),
              testId: "onboarding-terms-accept",
            }
      }
      secondary={
        props.accepted
          ? undefined
          : {
              label: <T>Decline</T>,
              onClick: decline,
              disabled: saving(),
              variant: "ghost",
            }
      }
    >
      <ul class="grid gap-x-8 gap-y-6 sm:grid-cols-2" role="list">
        <For each={POINTS}>
          {(point) => (
            <li class="flex gap-4">
              <span
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-muted/40"
                aria-hidden="true"
              >
                <point.icon class="h-5 w-5 text-foreground" />
              </span>
              <span>
                <span class="block text-sm font-semibold">
                  {t(point.title)}
                </span>
                <span class="mt-1 block text-sm leading-6 text-muted-foreground">
                  {t(point.body)}
                </span>
              </span>
            </li>
          )}
        </For>
      </ul>

      <div class="mt-8 space-y-3">
        <Disclosure
          id="onboarding-full-terms"
          label={<T>Read the full Terms of Service</T>}
          open={openPanel() === "terms"}
          onToggle={() => toggle("terms")}
        >
          <Show
            when={!loading() && !tosService.error}
            fallback={
              <p class="p-4 text-sm text-muted-foreground">
                <Show
                  when={tosService.error}
                  fallback={<T>Loading the Terms of Service…</T>}
                >
                  <T>
                    The Terms of Service couldn't load. Check your connection
                    and try again.
                  </T>
                </Show>
              </p>
            }
          >
            <div class="max-h-[min(50vh,28rem)] overflow-y-auto p-4 custom-scrollbar">
              <MarkdownRenderer class="prose prose-sm dark:prose-invert max-w-none">
                {tosService.tos?.content ?? ""}
              </MarkdownRenderer>
            </div>
          </Show>
        </Disclosure>
        <Disclosure
          id="onboarding-ai-details"
          label={<T>What gets sent to AI providers</T>}
          open={openPanel() === "ai"}
          onToggle={() => toggle("ai")}
        >
          <div class="p-4">
            <AIDataConsentDetails error={saveError()} />
          </div>
        </Disclosure>
      </div>

      <Show when={!props.updateOnly && !props.accepted}>
        <SignupEmailChoices
          value={emailChoices()}
          onChange={setEmailChoices}
          disabled={loading() || saving()}
        />
      </Show>
      <Show
        when={!props.accepted}
        fallback={
          <p class="mt-8 flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheck class="h-4 w-4" aria-hidden="true" />
            <T>You've accepted the current Terms of Service.</T>
          </p>
        }
      >
        <label
          for="onboarding-combined-acknowledgement"
          class="mt-8 flex cursor-pointer gap-3 rounded-xl border border-border p-4 text-sm leading-6 has-[:checked]:border-foreground/40 has-[:checked]:bg-muted/30"
        >
          <input
            id="onboarding-combined-acknowledgement"
            type="checkbox"
            checked={agreed()}
            onChange={(event) => {
              setSaveError(null)
              setAgreed(event.currentTarget.checked)
            }}
            disabled={loading() || saving()}
            class="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
          <span>
            <T>
              I agree to the Terms of Service and consent to Ditto sending my
              messages, uploads, voice data, and relevant app context to Ditto
              and selected AI providers to provide the service, as described
              here.
            </T>{" "}
            <a
              href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-foreground underline underline-offset-4"
            >
              <T>Privacy Policy</T>
            </a>
          </span>
        </label>
      </Show>
    </StepFrame>
  )
}
