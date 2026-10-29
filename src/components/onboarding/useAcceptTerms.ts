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

  const loading = () =>
    tosService.tosLoading ||
    tosService.statusLoading ||
    aiDataConsent.isLoading()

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
      toast.error(t(msg("Unable to save consent. Please try again.")))
      return false
    }
    setSaving(true)
    setSaveError(null)
    try {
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
        await aiDataConsent.acceptAIDataConsent("post_tos", { passive: true })
      }
      return true
    } catch (error) {
      const message = getErrorMessage(error)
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
