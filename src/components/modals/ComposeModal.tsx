import { PlaneTakeoff, X } from "lucide-solid"
import { createEffect, onCleanup, Show } from "solid-js"
import { createHotkey } from "@tanstack/solid-hotkeys"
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
import { msg, T, useT } from "@/i18n"
import { handleLineBoundaryKeyDown } from "@/lib/lineBoundaryKeys"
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
    focusMainInput,
  } = useComposeContext()
  const t = useT()
  const { isMobile, isMac } = getPlatformInfo()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textAreaRef: HTMLTextAreaElement | undefined
  let modalFocusTimer: number | undefined
  let returnFocusFrame: number | undefined
  let wasOpen = false

  const clearModalFocusTimer = () => {
    if (modalFocusTimer === undefined) return

    window.clearTimeout(modalFocusTimer)
    modalFocusTimer = undefined
  }

  const cancelReturnFocusFrame = () => {
    if (returnFocusFrame === undefined) return

    window.cancelAnimationFrame(returnFocusFrame)
    returnFocusFrame = undefined
  }

  const scheduleModalFocus = () => {
    clearModalFocusTimer()
    modalFocusTimer = window.setTimeout(() => {
      modalFocusTimer = undefined
      if (!isOpen() || !textAreaRef?.isConnected) return

      textAreaRef.focus()
    }, 50)
  }

  const scheduleMainInputFocus = () => {
    cancelReturnFocusFrame()
    returnFocusFrame = window.requestAnimationFrame(() => {
      returnFocusFrame = undefined
      if (isOpen()) return

      focusMainInput()
    })
  }

  const handleChange = (e: Event & { currentTarget: HTMLTextAreaElement }) => {
    setMessage(e.currentTarget.value)
  }

  // Apple platforms bind Home/End to document scrolling, so the keys page the
  // surface behind this modal instead of moving the caret. Claim them here too.
  const handleKeyDown = (e: KeyboardEvent) => {
    handleLineBoundaryKeyDown(e)
  }

  const handleFormSubmit = (e: SubmitEvent) => {
    e.preventDefault()
    if (message().trim()) {
      handleSubmit()
    }
    closeComposeModal()
  }

  // Handle keyboard shortcuts (Cmd/Ctrl+Enter) — only fires when modal textarea is focused
  createHotkey(
    "Mod+Enter",
    (e) => {
      // Only trigger if focus is on this modal's textarea
      if (document.activeElement !== textAreaRef) return
      e.preventDefault()
      if (message().trim()) {
        handleSubmit()
        closeComposeModal()
      }
    },
    () => ({ enabled: isOpen() && !isMobile, ignoreInputs: false })
  )

  // Focus the textarea when the modal opens and return focus after any close path.
  createEffect(() => {
    const open = isOpen()

    if (open) {
      wasOpen = true
      cancelReturnFocusFrame()
      scheduleModalFocus()
      onCleanup(clearModalFocusTimer)
      return
    }

    clearModalFocusTimer()
    if (wasOpen) {
      wasOpen = false
      scheduleMainInputFocus()
    }
  })

  onCleanup(() => {
    clearModalFocusTimer()
    cancelReturnFocusFrame()
  })

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
  }

  return (
    <Show when={isOpen()}>
      <Dialog open={isOpen()} onOpenChange={handleOpenChange}>
        <DialogContent
          hideCloseButton
          onOpenAutoFocus={(event) => {
            event.preventDefault()
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
          }}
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
              <span>
                <T>Close</T>
              </span>
            </DialogClose>
            <Button
              type="submit"
              form="compose-form"
              variant="default"
              size="default"
              class={cn("flex items-center gap-2", "h-10 px-6")}
              disabled={isWaitingForResponse() || !message().trim()}
            >
              <PlaneTakeoff class="h-5 w-5" />
              <span>
                <T>Send</T>
              </span>
              {!isMobile && (
                <span class="text-xs opacity-75">{isMac ? "⌘" : "Ctrl+"}↵</span>
              )}
            </Button>
            <DialogTitle class="sr-only">
              <T>Compose Message</T>
            </DialogTitle>
            <DialogDescription class="sr-only">
              <T>Type your message in the text area below and press Send.</T>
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
                value={message()}
                onInput={handleChange}
                onKeyDown={handleKeyDown}
                placeholder={t(msg("Message Ditto"))}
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
