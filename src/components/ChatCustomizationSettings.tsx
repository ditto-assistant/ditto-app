import { AppWindowMac, MessageSquareMore, WandSparkles } from "lucide-solid"
import { createSignal } from "solid-js"
import { Button } from "@/components/ui/button"
import { ChatCustomizationDialog } from "./ChatCustomizationDialog"

export function ChatCustomizationSettings() {
  const [open, setOpen] = createSignal(false)

  return (
    <>
      <div class="space-y-4 rounded-2xl border border-border/60 bg-linear-to-br from-card via-card to-card/80 p-5 shadow-sm">
        <div class="flex items-start gap-3">
          <div class="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-500">
            <WandSparkles class="h-4 w-4" />
          </div>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="font-medium">Chat controls</div>
            <p class="text-sm text-muted-foreground">
              Open the full-screen editor to arrange your bottom bar and message
              actions like a homescreen dock.
            </p>
          </div>
        </div>

        <div class="rounded-xl border border-border/60 bg-muted/25 p-4 text-sm text-muted-foreground">
          <div class="flex items-center gap-2 font-medium text-foreground">
            <AppWindowMac class="h-4 w-4" />
            Whole-screen editor
          </div>
          <p class="mt-2 leading-6">
            Drag actions into the dock, pull them back out, and tune what stays
            inline on each message.
          </p>
        </div>

        <Button
          type="button"
          variant="default"
          class="w-full"
          onClick={() => setOpen(true)}
        >
          <MessageSquareMore class="h-4 w-4" />
          Open chat dock editor
        </Button>
      </div>

      <ChatCustomizationDialog open={open()} onOpenChange={setOpen} />
    </>
  )
}
