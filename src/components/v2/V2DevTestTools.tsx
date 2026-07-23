import { FlaskConical, Play, RotateCcw, Square } from "lucide-solid"
import { Show } from "solid-js"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  activateV2OnboardingDevMode,
  deactivateV2OnboardingDevMode,
  v2OnboardingDevEnabled,
} from "@/components/v2/v2OnboardingDevState"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export default function V2DevTestTools() {
  const surfaces = useSurfaceCoordinator()

  const startPreview = (): void => {
    surfaces.openNewChat()
    activateV2OnboardingDevMode()
  }

  return (
    <Show when={import.meta.env.DEV}>
      <section
        class="flex flex-col gap-4 border-b border-border pb-6"
        aria-labelledby="v2-dev-test-tools-title"
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div class="space-y-1">
            <div class="flex items-center gap-2">
              <FlaskConical class="h-5 w-5 text-primary" />
              <h3 class="text-base font-semibold" id="v2-dev-test-tools-title">
                Experience tests
              </h3>
            </div>
            <p class="max-w-2xl text-sm text-muted-foreground">
              Exercise local-only product states without changing stored account
              data.
            </p>
          </div>
          <Badge variant={v2OnboardingDevEnabled() ? "success" : "outline"}>
            {v2OnboardingDevEnabled() ? "Preview active" : "Inactive"}
          </Badge>
        </div>

        <div class="flex flex-col gap-3 rounded-md border border-border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0 space-y-1">
            <p class="text-sm font-medium">New-user onboarding</p>
            <p class="text-xs text-muted-foreground">
              Opens the V2 shell with a visually empty workspace. Existing
              chats, files, people, and connections remain untouched.
            </p>
          </div>
          <div class="flex shrink-0 flex-wrap gap-2">
            <Button onClick={startPreview}>
              <Show
                when={v2OnboardingDevEnabled()}
                fallback={<Play class="h-4 w-4" />}
              >
                <RotateCcw class="h-4 w-4" />
              </Show>
              {v2OnboardingDevEnabled() ? "Restart preview" : "Start preview"}
            </Button>
            <Show when={v2OnboardingDevEnabled()}>
              <Button variant="outline" onClick={deactivateV2OnboardingDevMode}>
                <Square class="h-4 w-4" />
                Stop preview
              </Button>
            </Show>
          </div>
        </div>
      </section>
    </Show>
  )
}
