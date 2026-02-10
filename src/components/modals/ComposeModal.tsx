import { PlaneTakeoff, X } from "lucide-solid"
import { createEffect, onCleanup, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { useComposeContext } from "@/contexts/ComposeContext"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

// Modal component for fullscreen compose using ShadCN Dialog
export default function ComposeModal() {
  const {
    message,
    setMessage,
    handleSubmit,
    isWaitingForResponse,
    isOpen,
    setIsOpen,
    closeComposeModal,
  } = useComposeContext()
  const { isMobile, isMac } = getPlatformInfo()
  let textAreaRef: HTMLTextAreaElement | undefined

  const handleChange = (e: Event & { currentTarget: HTMLTextAreaElement }) => {
    setMessage(e.currentTarget.value)
  }

  const handleFormSubmit = (e: SubmitEvent) => {
    e.preventDefault()
    if (message().trim()) {
      handleSubmit()
    }
    closeComposeModal()
  }

  // Handle keyboard shortcuts (Cmd/Ctrl+Enter)
  createEffect(() => {
    if (!isOpen()) return // Only listen when modal is open

    const handleKeyDown = (e: KeyboardEvent) => {
      // Only trigger if focus is on this modal's textarea
      if (document.activeElement !== textAreaRef) return

      if (!isMobile && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault()
        if (message().trim()) {
          handleSubmit()
          closeComposeModal()
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    onCleanup(() => window.removeEventListener("keydown", handleKeyDown))
  })

  // Focus the textarea when the modal opens and place cursor at the end
  createEffect(() => {
    if (isOpen() && textAreaRef) {
      // Small delay to ensure modal is fully rendered
      setTimeout(() => {
        if (textAreaRef) {
          textAreaRef.focus()
          // Move cursor to end of existing text
          const length = textAreaRef.value.length
          textAreaRef.setSelectionRange(length, length)
        }
      }, 50)
    }
  })

  return (
    <Show when={isOpen()}>
      <Dialog open={isOpen()} onOpenChange={setIsOpen}>
        <DialogContent
          hideCloseButton
          class={cn(
            "bg-background flex flex-col overflow-hidden gap-0",
            isMobile
              ? "fixed inset-0 h-[100dvh] w-screen max-w-none rounded-none border-none p-0 translate-x-0 translate-y-0"
              : "h-[80vh] max-h-[80vh] w-[90vw] max-w-4xl border rounded-lg shadow-lg mx-auto"
          )}
          style={{
            "padding-top": "env(safe-area-inset-top)",
            "padding-bottom": "env(safe-area-inset-bottom)",
            "padding-left": "env(safe-area-inset-left)",
            "padding-right": "env(safe-area-inset-right)",
          }}
        >
          {/* Accessibility additions */}
          <DialogHeader class="border-b flex flex-row items-center justify-center gap-3 p-4 select-none sticky top-0 z-10 bg-background">
            <DialogClose
              as={Button}
              variant="outline"
              size="default"
              class="h-10 px-4 flex items-center gap-2"
            >
              <X class="h-5 w-5" />
              <span>Close</span>
            </DialogClose>
            <Button
              type="submit"
              form="compose-form"
              variant="default"
              size="default"
              class={cn(
                "bg-linear-to-r from-primary to-blue-400",
                "flex items-center gap-2",
                "h-10 px-6"
              )}
              disabled={isWaitingForResponse() || !message().trim()}
            >
              <PlaneTakeoff class="h-5 w-5" />
              <span>Send</span>
              {!isMobile && (
                <span class="text-xs opacity-75">{isMac ? "⌘" : "Ctrl+"}↵</span>
              )}
            </Button>
            <DialogTitle class="sr-only">Compose Message</DialogTitle>
            <DialogDescription class="sr-only">
              Type your message in the text area below and press Send.
            </DialogDescription>
          </DialogHeader>

          {/* Body with form */}
          <div class="flex flex-col flex-1 min-h-0 h-full w-full">
            <form
              id="compose-form"
              class="flex flex-col flex-1 min-h-0 h-full w-full"
              onSubmit={handleFormSubmit}
            >
              <Textarea
                ref={textAreaRef}
                autofocus
                value={message()}
                onInput={handleChange}
                placeholder="Message Ditto"
                spellcheck={true}
                class="text-foreground placeholder:text-muted-foreground/70 resize-none border-none focus-visible:ring-0 p-4 overflow-y-auto overscroll-contain flex-1 min-h-0 w-full"
              />
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </Show>
  )
}
