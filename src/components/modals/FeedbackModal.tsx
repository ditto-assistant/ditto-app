import { Bug, ExternalLink, Lightbulb } from "lucide-solid"
import { createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { BASE_URL } from "@/firebaseConfig"
import { useAuth, useAuthToken } from "@/hooks/useAuth"
import { useModal } from "@/hooks/useModal"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import { cn } from "@/lib/utils"
import { Button } from "../ui/button"
import SocialLinks from "../ui/links/SocialLinks"
import { LoadingSpinner } from "../ui/loading/LoadingSpinner"
import { Separator } from "../ui/separator"
import { Textarea } from "../ui/textarea"
import Modal from "./Modal"

type FeedbackType = "bug" | "feature-request"

export default function FeedbackModal() {
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler("feedback")
  const [selectedType, setSelectedType] = createSignal<FeedbackType>("bug")
  const [feedback, setFeedback] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)
  const auth = useAuth()
  const token = useAuthToken()

  const handleSubmit = async (
    e: SubmitEvent & { currentTarget: HTMLFormElement }
  ) => {
    e.preventDefault()
    if (!feedback().trim()) return

    setIsSubmitting(true)

    try {
      const formData = new FormData()
      const currentUser = auth.user()
      formData.append("userID", currentUser?.uid || "")
      formData.append("deviceID", getDeviceID())
      formData.append("version", APP_VERSION)
      formData.append("type", selectedType())
      formData.append("feedback", feedback())

      const response = await fetch(`${BASE_URL}/v1/feedback`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token()}`,
        },
        body: formData,
      })

      if (response.status === 201) {
        toast.success("Feedback submitted successfully!")
        setFeedback("")
        closeModal()
      } else {
        const error = await response.text()
        toast.error(error || "Failed to submit feedback")
      }
    } catch (error) {
      console.error("Error submitting feedback:", error)
      toast.error("Failed to submit feedback. Please try again later.")
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Modal id="feedback" title="Send Feedback">
      {/* Auth loading state - shown inside modal for instant open */}
      <Show when={auth.isLoading || token.state !== "ready"}>
        <div class="px-4 py-8 flex items-center justify-center">
          <LoadingSpinner />
        </div>
      </Show>

      {/* Auth error state */}
      <Show when={!auth.isLoading && (auth.error || token.state === "errored")}>
        <div class="px-4 py-4">
          <div class="bg-destructive/10 text-destructive p-3 rounded-md border border-destructive/20 text-sm">
            Authentication required
          </div>
        </div>
      </Show>

      {/* Main content - shown when auth is ready */}
      <Show
        when={
          !auth.isLoading &&
          token.state === "ready" &&
          !auth.error &&
          token.state !== "errored"
        }
      >
        <form onSubmit={handleSubmit} class="px-4 py-2 flex flex-col gap-6">
          <div class="space-y-3">
            <label class="text-sm font-medium">Feedback Type</label>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setSelectedType("bug")}
                class={cn(
                  "h-12 relative overflow-hidden transition-all duration-200 active:scale-95 cursor-pointer",
                  selectedType() === "bug"
                    ? "bg-red-500 dark:bg-gradient-to-r dark:from-red-950/70 dark:to-red-900/50 border border-red-600 dark:border-red-500/30 text-white"
                    : "border border-border/50 hover:bg-background/80 hover:border-border/70"
                )}
              >
                <div class="flex items-center justify-center gap-2">
                  <Bug
                    class={cn(
                      "h-5 w-5 transition-colors duration-200",
                      selectedType() === "bug"
                        ? "text-white dark:text-red-400"
                        : "text-muted-foreground group-hover:text-red-400/70"
                    )}
                  />
                  <span>Report Bug</span>
                </div>
                <Show when={selectedType() === "bug"}>
                  <div class="absolute inset-0 bg-gradient-to-r from-red-600/30 to-red-500/20 dark:from-red-600/10 dark:to-red-400/5 pointer-events-none" />
                </Show>
              </Button>

              <Button
                type="button"
                variant="ghost"
                onClick={() => setSelectedType("feature-request")}
                class={cn(
                  "h-12 relative overflow-hidden transition-all duration-200 active:scale-95 cursor-pointer",
                  selectedType() === "feature-request"
                    ? "bg-gradient-to-r from-amber-950/70 to-amber-900/50 border border-amber-500/30 text-white"
                    : "border border-border/50 hover:bg-background/80 hover:border-border/70"
                )}
              >
                <div class="flex items-center justify-center gap-2">
                  <Lightbulb
                    class={cn(
                      "h-5 w-5 transition-colors duration-200",
                      selectedType() === "feature-request"
                        ? "text-amber-300"
                        : "text-muted-foreground group-hover:text-amber-300/70"
                    )}
                  />
                  <span>Suggest Idea</span>
                </div>
                <Show when={selectedType() === "feature-request"}>
                  <div class="absolute inset-0 bg-gradient-to-r from-amber-600/10 to-amber-400/5 pointer-events-none" />
                </Show>
              </Button>
            </div>
          </div>

          <div class="space-y-2">
            <label for="feedback" class="text-sm font-medium">
              Your Feedback
            </label>
            <Textarea
              id="feedback"
              value={feedback()}
              onInput={(
                e: InputEvent & { currentTarget: HTMLTextAreaElement }
              ) => setFeedback(e.currentTarget.value)}
              placeholder="Please share your thoughts, suggestions, or report any issues..."
              required
              class="min-h-[150px] bg-background/50 border-border/60 focus-visible:border-primary/50"
            />
          </div>

          <Button
            type="submit"
            disabled={isSubmitting() || !feedback().trim()}
            class="w-full bg-primary/90 hover:bg-primary text-primary-foreground h-11 transition-all duration-200 hover:shadow-[0_0_15px_rgba(29,78,216,0.2)] active:scale-[0.98] cursor-pointer"
          >
            {isSubmitting() ? "Submitting..." : "Submit Feedback"}
          </Button>

          <Separator class="bg-border/40" />

          <div class="flex flex-col items-center text-center space-y-3">
            <p class="text-sm text-foreground/80">
              Want to help us improve Ditto even more?
            </p>
            <Button
              as="a"
              variant="outline"
              size="sm"
              class="gap-2 bg-secondary/40 hover:bg-secondary/60 border-secondary/50 text-secondary-foreground transition-all duration-200 hover:shadow-[0_0_15px_rgba(148,163,184,0.2)] active:scale-95 cursor-pointer"
              href="https://docs.google.com/forms/d/e/1FAIpQLSeG3aEOYCgcLHTNQUN1DT9c0_-cghIvG-PWfw7AIFweELMubQ/viewform"
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink class="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:translate-y-[-0.5px]" />
              Take our User Survey
            </Button>
          </div>

          <div class="mt-4">
            <h3 class="text-sm font-medium mb-2 text-foreground/90">
              Connect with us
            </h3>
            <SocialLinks />
          </div>
        </form>
      </Show>
    </Modal>
  )
}
