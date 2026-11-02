import { useNavigate } from "@solidjs/router"
import { createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  type SignupEmailChoices,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { getErrorMessage } from "@/types/errors"

/**
 * How long saving consent may take before the person is told it failed. The
 * requests have no timeout of their own, so behind a VPN or a firewall that
 * drops them a press would otherwise spin forever with every button disabled
 * (DITTO-2140). A late success still lands; pressing again simply re-records.
 */
export const ACCEPT_TERMS_DEADLINE_MS = 20_000

class ConsentDeadlineError extends Error {
  constructor() {
    super("Saving consent took longer than the deadline")
  }
}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ConsentDeadlineError()), ms)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

/**
 * Accepting (or declining) the Terms of Service together with the AI
 * processing notice. Shared by the welcome modal a new account meets and the
 * terms-only step an established account re-accepts a new version on, so both
 * record exactly the same consent.
 */
export function useAcceptTerms(options: {
  /** An established account re-accepting a new version, not a new account. */
  updateOnly: () => boolean
}) {
  const t = useT()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const tosService = useTermsOfService()
  const aiDataConsent = useAIDataConsent()
  const [saving, setSaving] = createSignal(false)
  const [saveError, setSaveError] = createSignal<string | null>(null)

  // Only the Terms themselves gate the controls. The AI-consent status is not
  // needed to record consent (accept() records it whenever it is not known to
  // be accepted), and a request for it that hangs must not disable the
  // checkbox and both buttons for good (DITTO-2140).
  const loading = () => tosService.tosLoading || tosService.statusLoading

  const decline = () => {
    track("tos_declined", {
      new_account: options.updateOnly() ? "false" : "true",
    })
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

  /** Resolves true once both consents are recorded. */
  const accept = async (
    emailChoices?: SignupEmailChoices
  ): Promise<boolean> => {
    const tos = tosService.tos
    if (!user()?.uid || !tos?.id) {
      const message = t(msg("Unable to save consent. Please try again."))
      setSaveError(message)
      toast.error(message)
      return false
    }
    setSaving(true)
    setSaveError(null)
    try {
      await withDeadline(
        (async () => {
          const ok = await tosService.acceptTOS(
            tos.id,
            true,
            options.updateOnly() ? undefined : emailChoices
          )
          if (!ok) throw new Error("Failed to record terms acceptance")
          track("tos_accepted", {
            new_account: options.updateOnly() ? "false" : "true",
          })
          if (!aiDataConsent.hasAccepted()) {
            await aiDataConsent.acceptAIDataConsent("post_tos", {
              passive: true,
            })
          }
        })(),
        ACCEPT_TERMS_DEADLINE_MS
      )
      return true
    } catch (error) {
      // The cause stays in the console; the person gets what to do about it.
      console.error("Saving consent failed:", getErrorMessage(error))
      const message = t(
        msg(
          "We couldn't save your agreement. Check your connection (a VPN or firewall can block Ditto) and try again."
        )
      )
      setSaveError(message)
      toast.error(message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    tos: tosService,
    loading,
    saving,
    saveError,
    setSaveError,
    accept,
    decline,
  }
}
