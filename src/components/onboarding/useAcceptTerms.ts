import { useNavigate } from "@solidjs/router"
import { createSignal, flush } from "solid-js"
import { toast } from "@/lib/toast"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  hasAcceptedCurrentTOS,
  type SignupEmailChoices,
  useTermsOfService,
} from "@/hooks/useTermsOfService"
import { msg, useT } from "@/i18n"
import {
  accountExistsLine,
  isAccountExistsError,
} from "@/lib/errors/accountExistsRefusal"
import { track } from "@/lib/analytics"
import { getErrorMessage } from "@/types/errors"
import { recordTermsAndAIConsent } from "./recordConsent"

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
      // The consent step is itself an open drawer dialog, and the hook runs
      // in WelcomeModal's body, outside that dialog, so no drawer context
      // marks this question as the step's own. Without priority it queues
      // behind the step until the step closes, which it never does, and
      // "Decline and sign out" does nothing (seen on /mcp under ConsentGate).
      drawerPriority: true,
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
    // The consent writes run as solid-query mutations, which are Solid
    // actions: state written in the same frame joins the action's transition
    // and is not painted until the action settles. A request that hangs, or a
    // mutation paused offline, never settles, so the busy state and even the
    // deadline's error stayed invisible (DITTO-2140). Commit them first.
    flush()
    try {
      // A retry does NOT wait on a save that outlived its deadline: a request
      // stuck behind a VPN may never settle, and the retry is how the person
      // gets through once the connection is fixed. If the old save lands
      // after all, the next press sees the Terms recorded and moves on.
      await withDeadline(
        // A save that outlived the deadline can still land (a paused
        // mutation resumes when the connection returns). Pressing Try again
        // must then move on rather than re-post the Terms, which the
        // backend refuses once they are recorded.
        recordTermsAndAIConsent({
          termsAccepted: () =>
            hasAcceptedCurrentTOS(tosService.status, tos, user()?.uid),
          acceptTerms: async () => {
            const hasEmail = Boolean(user()?.email?.trim())
            const ok = await tosService.acceptTOS(
              tos.id,
              true,
              options.updateOnly() || !hasEmail ? undefined : emailChoices
            )
            if (ok)
              track("tos_accepted", {
                new_account: options.updateOnly() ? "false" : "true",
              })
            return ok
          },
          aiAccepted: () => aiDataConsent.hasAccepted(),
          acceptAI: () =>
            aiDataConsent.acceptAIDataConsent("post_tos", { passive: true }),
        }),
        ACCEPT_TERMS_DEADLINE_MS
      )
      return true
    } catch (error) {
      // The cause stays in the console; the person gets what to do about it.
      console.error("Saving consent failed:", getErrorMessage(error))
      const message = isAccountExistsError(error)
        ? accountExistsLine(t)
        : t(
            msg(
              "We couldn't save your agreement. Try again. If it keeps failing, check your connection: a VPN or firewall can block Ditto."
            )
          )
      setSaveError(message)
      toast.error(message)
      return false
    } finally {
      setSaving(false)
      flush()
    }
  }

  return {
    tos: tosService,
    hasEmail: () => Boolean(user()?.email?.trim()),
    loading,
    saving,
    saveError,
    setSaveError,
    accept,
    decline,
  }
}
