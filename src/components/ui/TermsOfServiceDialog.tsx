import { useNavigate } from "@solidjs/router"
import { Accessor, createSignal } from "solid-js"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAuth } from "@/hooks/useAuth"
import {
  accountExistsLine,
  isAccountExistsError,
} from "@/lib/errors/accountExistsRefusal"
import { msg, T, useT } from "@/i18n"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useTermsOfService } from "@/hooks/useTermsOfService"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import MarkdownRenderer from "../MarkdownRenderer"
import SignupEmailChoices, {
  initialSignupEmailChoices,
} from "@/components/onboarding/SignupEmailChoices"

export interface TermsOfServiceProps {
  open: Accessor<boolean> | boolean
  onOpenChange: (open: boolean) => void
  isNewAccount?: boolean
  requiresAcceptance?: boolean
  onAccept?: () => void
  // Used when fetching from backend (future implementation)
  tosVersion?: string
  tosContent?: string
}

export default function TermsOfServiceDialog(props: TermsOfServiceProps) {
  const t = useT()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [ageAcknowledged, setAgeAcknowledged] = createSignal(false)
  const [accepting, setAccepting] = createSignal(false)
  const [emailChoices, setEmailChoices] = createSignal(
    initialSignupEmailChoices()
  )

  // Helper to get open value (handles both Accessor and boolean)
  const isOpen = () =>
    typeof props.open === "function" ? props.open() : props.open
  const requiresAcceptance = () =>
    props.requiresAcceptance ?? props.isNewAccount ?? false

  // Don't destructure tos/tosLoading/statusLoading/error - access via object to maintain getter reactivity
  const tosService = useTermsOfService(props.tosVersion)
  const { acceptTOS } = tosService

  // Use provided content or the content from the backend
  const content = () =>
    props.tosContent || (tosService.tos ? tosService.tos.content : "")
  const isLoading = () => tosService.tosLoading || tosService.statusLoading
  const hasError = () => tosService.error

  const handleAccept = async () => {
    if (accepting()) return
    if (!ageAcknowledged()) {
      toast.error(t(msg("Please confirm that you are at least 18 years old.")))
      return
    }

    const currentUser = user()
    if (!currentUser?.uid) {
      console.error("Missing user ID")
      toast.error(
        t(msg("Unable to accept terms of service. Please try again."))
      )
      return
    }

    if (!tosService.tos?.id) {
      console.error("Missing TOS ID")
      toast.error(
        t(msg("Unable to accept terms of service. Please try again."))
      )
      return
    }

    setAccepting(true)
    try {
      const hasEmail = Boolean(currentUser.email?.trim())
      const success = await acceptTOS(
        tosService.tos.id,
        ageAcknowledged(),
        props.isNewAccount && hasEmail ? emailChoices() : undefined
      )

      if (success) {
        track("tos_accepted", {
          new_account: props.isNewAccount ? "true" : "false",
        })

        if (props.isNewAccount) {
          // Set hasSeenTOS in localStorage when accepting during account creation
          localStorage.setItem("hasSeenTOS", "true")

          // Call the onAccept callback if provided (for sign-up process)
          if (props.onAccept) {
            props.onAccept()
          }
        }

        setAgeAcknowledged(false)
        setEmailChoices(initialSignupEmailChoices())
        props.onOpenChange(false)
      } else {
        toast.error(t(msg("Failed to record terms acceptance")))
      }
    } catch (error) {
      console.error("Error accepting TOS:", error)
      toast.error(
        isAccountExistsError(error)
          ? accountExistsLine(t)
          : t(msg("Failed to accept terms of service. Please try again."))
      )
    } finally {
      setAccepting(false)
    }
  }

  const handleDecline = async () => {
    track("tos_declined", {
      new_account: props.isNewAccount ? "true" : "false",
    })

    if (requiresAcceptance()) {
      showConfirmationDialog({
        drawerPriority: true,
        title: t(msg("Sign out")),
        content: t(
          msg(
            "You need to accept the Terms of Service to keep using Ditto. You can sign out instead."
          )
        ),
        confirmLabel: t(msg("Sign out")),
        cancelLabel: t(msg("Keep reviewing")),
        variant: "destructive",
        onConfirm: async () => {
          await signOut()
          // Clear local storage after Firebase has completed sign-out.
          localStorage.clear()
          // Navigate to login page
          navigate("/login")
        },
        onCancel: () => {
          // Do nothing, keeping the Terms of Service dialog open
        },
      })
    } else {
      props.onOpenChange(false)
    }
  }

  return (
    <Dialog
      open={isOpen()}
      onOpenChange={requiresAcceptance() ? () => {} : props.onOpenChange}
      modal
    >
      <DialogContent class="max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle class="text-xl font-bold">
            <T>Terms of Service</T>
            {tosService.tos?.version && (
              <span class="ml-2 text-sm font-normal text-muted-foreground">
                v{tosService.tos.version}
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {isLoading() ? (
          <div class="flex items-center justify-center py-16">
            <div class="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full"></div>
          </div>
        ) : hasError() ? (
          <div class="p-4 text-destructive">
            <p>
              <T>
                There was an error loading the Terms of Service. Please try
                again later.
              </T>
            </p>
            <p class="text-xs mt-2">{hasError()}</p>
          </div>
        ) : (
          // Use a native scrolling container
          <div
            class="flex-1 rounded border my-4 overflow-y-auto custom-scrollbar"
            style={{
              "-webkit-overflow-scrolling": "touch", // For smoother iOS scrolling
            }}
          >
            <div class="p-4">
              <MarkdownRenderer
                class={cn(
                  "prose dark:prose-invert max-w-none",
                  "prose-headings:text-primary prose-headings:font-semibold",
                  "prose-h1:text-2xl prose-h2:text-xl prose-h3:text-lg",
                  "prose-p:text-foreground/90 prose-p:my-3",
                  "prose-strong:text-foreground prose-strong:font-semibold",
                  "prose-a:text-primary prose-a:no-underline hover:prose-a:underline",
                  "prose-li:text-foreground/90 prose-ul:my-3 prose-ol:my-3"
                )}
              >
                {content()}
              </MarkdownRenderer>
            </div>
          </div>
        )}

        {requiresAcceptance() && !isLoading() && !hasError() && (
          <label
            for="tos-age-acknowledgement"
            class={cn(
              "flex items-start gap-3 rounded border bg-muted/30 p-3",
              "text-sm leading-5 text-foreground/90"
            )}
          >
            <input
              id="tos-age-acknowledgement"
              type="checkbox"
              checked={ageAcknowledged()}
              disabled={accepting()}
              onChange={(event) =>
                setAgeAcknowledged(event.currentTarget.checked)
              }
              class="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            <span>
              <T>
                I confirm that I am at least 18 years old and agree to the Terms
                of Service.
              </T>
            </span>
          </label>
        )}

        {props.isNewAccount &&
          Boolean(user()?.email?.trim()) &&
          !isLoading() &&
          !hasError() && (
            <SignupEmailChoices
              value={emailChoices()}
              onChange={setEmailChoices}
              disabled={isLoading() || accepting()}
            />
          )}
        <DialogFooter class="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
          {requiresAcceptance() ? (
            <>
              <Button
                variant="destructive"
                onClick={handleDecline}
                disabled={isLoading() || accepting()}
              >
                <T>Decline</T>
              </Button>
              <Button
                variant="default"
                onClick={handleAccept}
                disabled={
                  isLoading() ||
                  accepting() ||
                  !tosService.tos ||
                  !ageAcknowledged()
                }
              >
                <T>Accept</T>
              </Button>
            </>
          ) : (
            <Button
              variant="default"
              onClick={handleDecline}
              disabled={isLoading()}
            >
              <T>Close</T>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
