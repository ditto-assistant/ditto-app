import { useNavigate } from "@solidjs/router"
import { Bot, ChevronDown, FileText, ShieldCheck } from "lucide-solid"
import { Accessor, createEffect, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { AIDataConsentDetails } from "@/components/AIDataConsentDialog"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useTermsOfService } from "@/hooks/useTermsOfService"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/types/errors"

type ConsentSection = "terms" | "ai"

interface OnboardingConsentDialogProps {
  open: Accessor<boolean> | boolean
  onOpenChange: (open: boolean) => void
}

export default function OnboardingConsentDialog(
  props: OnboardingConsentDialogProps
) {
  const t = useT()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
  const { showConfirmationDialog } = useConfirmationDialog()
  const tosService = useTermsOfService()
  const aiDataConsent = useAIDataConsent()
  const [openSection, setOpenSection] = createSignal<ConsentSection>("ai")
  const [combinedAcknowledged, setCombinedAcknowledged] = createSignal(false)
  const [isSaving, setIsSaving] = createSignal(false)
  const [saveError, setSaveError] = createSignal<string | null>(null)

  const isOpen = () =>
    typeof props.open === "function" ? props.open() : props.open
  const isLoading = () =>
    tosService.tosLoading ||
    tosService.statusLoading ||
    aiDataConsent.isLoading()
  const canContinue = () =>
    !isLoading() && !isSaving() && combinedAcknowledged()
  const tosContent = () => tosService.tos?.content ?? ""
  let dialogContentRef: HTMLDivElement | undefined
  let wasOpen = false

  createEffect(() => {
    const open = isOpen()
    if (open && !wasOpen) {
      setOpenSection("ai")
      setCombinedAcknowledged(false)
      setSaveError(null)
    }
    wasOpen = open
  })

  const handleCombinedAcknowledgement = (checked: boolean) => {
    setSaveError(null)
    setCombinedAcknowledged(checked)
  }

  const toggleSection = (section: ConsentSection) => {
    setOpenSection(
      openSection() === section
        ? section === "terms"
          ? "ai"
          : "terms"
        : section
    )
  }

  const handleDecline = async () => {
    track("tos_declined", { new_account: "false" })

    showConfirmationDialog({
      title: t(msg("Sign Out")),
      content: t(
        msg(
          "You need to accept the Terms of Service to keep using Ditto. You can sign out instead."
        )
      ),
      confirmLabel: t(msg("Sign Out")),
      cancelLabel: t(msg("Keep Reviewing")),
      variant: "destructive",
      onConfirm: async () => {
        await signOut()
        localStorage.clear()
        navigate("/login")
      },
    })
  }

  const handleContinue = async () => {
    const currentUser = user()
    const tos = tosService.tos

    if (!currentUser?.uid || !tos?.id) {
      toast.error(t(msg("Unable to save consent. Please try again.")))
      return
    }
    if (!combinedAcknowledged()) {
      toast.error(
        t(msg("Please agree to the Terms of Service and AI consent first."))
      )
      return
    }

    setIsSaving(true)
    setSaveError(null)
    try {
      const acceptedTOS = await tosService.acceptTOS(tos.id, true)
      if (!acceptedTOS) {
        throw new Error("Failed to record terms acceptance")
      }

      track("tos_accepted", { new_account: "false" })

      if (!aiDataConsent.hasAccepted()) {
        await aiDataConsent.acceptAIDataConsent("post_tos", { passive: true })
      }

      props.onOpenChange(false)
    } catch (error) {
      const message = getErrorMessage(error)
      setSaveError(message)
      toast.error(message)
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Dialog open={isOpen()} onOpenChange={() => {}} modal>
      <DialogContent
        ref={(element: HTMLDivElement) => {
          dialogContentRef = element
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          dialogContentRef?.focus({ preventScroll: true })
        }}
        class="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        hideCloseButton
        style={{
          "max-height":
            "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1.5rem)",
        }}
      >
        <DialogHeader class="shrink-0 px-5 pb-3 pt-5 text-left sm:px-6 sm:pt-6">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-muted/50">
              <ShieldCheck class="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <DialogTitle>
              <T>Review before continuing</T>
            </DialogTitle>
          </div>
          <DialogDescription class="sr-only">
            <T>
              Confirm the required account terms and AI processing notice before
              choosing your Ditto handle.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div
          class="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-4 sm:px-6"
          style={{ "-webkit-overflow-scrolling": "touch" }}
        >
          <section class="overflow-hidden rounded-lg border bg-background">
            <div class="flex items-start gap-3 p-3">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start justify-between gap-3 rounded-md text-left text-sm leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={
                  openSection() === "terms"
                    ? t(msg("Collapse Terms of Service"))
                    : t(msg("Expand Terms of Service"))
                }
                aria-expanded={openSection() === "terms"}
                onClick={() => toggleSection("terms")}
              >
                <span class="min-w-0 flex-1">
                  <span
                    id="onboarding-tos-label"
                    class="flex items-center gap-2 font-medium"
                  >
                    <FileText
                      class="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <T>Terms of Service</T>
                  </span>
                  <span class="mt-0.5 block text-xs text-muted-foreground">
                    <T>
                      Review Ditto's account terms, including age and use
                      requirements.
                    </T>
                  </span>
                </span>
                <span class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  <ChevronDown
                    class={cn(
                      "h-4 w-4 transition-transform duration-200",
                      openSection() === "terms" && "rotate-180"
                    )}
                    aria-hidden="true"
                  />
                </span>
              </button>
            </div>

            <Show when={openSection() === "terms"}>
              <div class="border-t bg-muted/10">
                <Show
                  when={!isLoading() && !tosService.error}
                  fallback={
                    <div class="p-4 text-sm text-muted-foreground">
                      <Show
                        when={tosService.error}
                        fallback={<T>Loading Terms of Service...</T>}
                      >
                        <T>
                          There was an error loading the Terms of Service.
                          Please try again later.
                        </T>
                      </Show>
                    </div>
                  }
                >
                  <div
                    class="max-h-[min(42vh,24rem)] overflow-y-auto custom-scrollbar p-4"
                    style={{ "-webkit-overflow-scrolling": "touch" }}
                  >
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
                      {tosContent()}
                    </MarkdownRenderer>
                  </div>
                </Show>
              </div>
            </Show>
          </section>

          <section class="overflow-hidden rounded-lg border bg-background">
            <div class="flex items-start gap-3 p-3">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start justify-between gap-3 rounded-md text-left text-sm leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                aria-label={
                  openSection() === "ai"
                    ? t(msg("Collapse AI privacy notice"))
                    : t(msg("Expand AI privacy notice"))
                }
                aria-expanded={openSection() === "ai"}
                onClick={() => toggleSection("ai")}
              >
                <span class="min-w-0 flex-1">
                  <span
                    id="onboarding-ai-label"
                    class="flex items-center gap-2 font-medium"
                  >
                    <Bot
                      class="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <T>AI privacy notice</T>
                  </span>
                  <span class="mt-0.5 block text-xs text-muted-foreground">
                    <T>
                      Ditto sends selected data to AI services so it can
                      respond, transcribe, speak, and use live voice.
                    </T>
                  </span>
                </span>
                <span class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                  <ChevronDown
                    class={cn(
                      "h-4 w-4 transition-transform duration-200",
                      openSection() === "ai" && "rotate-180"
                    )}
                    aria-hidden="true"
                  />
                </span>
              </button>
            </div>

            <Show when={openSection() === "ai"}>
              <div id="onboarding-ai-details" class="border-t bg-muted/10 p-4">
                <AIDataConsentDetails error={saveError()} />
              </div>
            </Show>
          </section>
        </div>

        <DialogFooter
          class={cn(
            "shrink-0 border-t bg-background px-5 pb-4 pt-3 sm:px-6",
            "sm:flex-row sm:justify-end"
          )}
          style={{
            "padding-bottom": "calc(1rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          <div class="flex w-full flex-col gap-3">
            <label
              for="onboarding-combined-acknowledgement"
              class="flex gap-3 text-left text-sm leading-5 text-foreground/90"
            >
              <input
                id="onboarding-combined-acknowledgement"
                type="checkbox"
                checked={combinedAcknowledged()}
                onChange={(event) =>
                  handleCombinedAcknowledgement(event.currentTarget.checked)
                }
                disabled={isLoading() || isSaving()}
                class="mt-0.5 h-4 w-4 shrink-0 accent-primary focus:outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              />
              <span class="italic">
                <T>
                  I agree to the Terms of Service and consent to Ditto sending
                  my messages, uploads, voice data, and relevant app context to
                  Ditto and selected AI providers to provide the service, as
                  described here.
                </T>
              </span>
            </label>
            <div class="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="destructive"
                onClick={handleDecline}
                disabled={isSaving()}
                class={cn(
                  "w-full transition-none sm:w-[5.5rem]",
                  "disabled:!bg-destructive disabled:!text-destructive-foreground disabled:!opacity-100"
                )}
              >
                <T>Decline</T>
              </Button>
              <Button
                type="button"
                onClick={handleContinue}
                disabled={!canContinue()}
                class={cn(
                  "w-full transition-none sm:w-[10.75rem]",
                  isSaving()
                    ? "disabled:!bg-primary disabled:!text-primary-foreground disabled:!opacity-100"
                    : "disabled:!bg-primary/60 disabled:!text-primary-foreground/80 disabled:!opacity-100"
                )}
              >
                {isSaving() ? <T>Saving...</T> : <T>Agree and Continue</T>}
              </Button>
            </div>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
