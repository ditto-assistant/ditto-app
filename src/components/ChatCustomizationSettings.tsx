import { MessageSquareMore, WandSparkles } from "lucide-solid"
import { createSignal } from "solid-js"
import { Button } from "@/components/ui/button"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useDevicePreferences } from "@/hooks/useDevicePreferences"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ChatCustomizationDialog } from "./ChatCustomizationDialog"

export function ChatCustomizationSettings() {
  const [open, setOpen] = createSignal(false)
  const preferences = useDevicePreferences()
  const { info: cameraInfo } = useCameraAvailability()
  const isDesktop = useMediaQuery("(min-width: 1024px)")

  const pinned = () =>
    preferences.getComposerShortcutIds({
      hasCamera: cameraInfo().hasCamera,
      isDesktop: isDesktop() ?? false,
    })

  const actions = () => preferences.getInlineMessageActionIds()

  return (
    <>
      <div class="space-y-3 rounded-xl border p-4">
        <div class="flex items-start gap-3">
          <div class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500/10 text-blue-500">
            <WandSparkles class="h-4 w-4" />
          </div>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="font-medium">Chat controls</div>
            <p class="text-sm text-muted-foreground">
              Customize the composer shortcuts and which message actions stay
              inline.
            </p>
          </div>
        </div>

        <div class="grid gap-3 text-sm text-muted-foreground sm:grid-cols-2">
          <div class="rounded-lg bg-muted/40 p-3">
            <div class="font-medium text-foreground">Pinned shortcuts</div>
            <div>
              {pinned()
                .map((shortcut) => shortcut.replaceAll("_", " "))
                .join(" • ")}
            </div>
          </div>
          <div class="rounded-lg bg-muted/40 p-3">
            <div class="font-medium text-foreground">
              Inline message actions
            </div>
            <div>
              {actions()
                .map((action) => action.replaceAll("_", " "))
                .join(" • ")}
            </div>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          class="w-full"
          onClick={() => setOpen(true)}
        >
          <MessageSquareMore class="h-4 w-4" />
          Customize chat controls
        </Button>
      </div>

      <ChatCustomizationDialog open={open()} onOpenChange={setOpen} />
    </>
  )
}
