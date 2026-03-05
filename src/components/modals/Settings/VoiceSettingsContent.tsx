import { Check, Volume2 } from "lucide-solid"
import { Component, createMemo, For, Show } from "solid-js"
import { Voice } from "@/api/voices"
import { Button } from "@/components/ui/button"
import { useVoicePreference } from "@/hooks/useVoicePreference"
import { useVoices } from "@/hooks/useVoices"
import { cn } from "@/lib/utils"

/** Extract a friendly display name from a GCP voice ID like "en-US-Chirp3-HD-Charon" */
function displayName(voiceName: string): string {
  const parts = voiceName.split("-")
  // Last segment is the name, e.g. "Charon"
  if (parts.length >= 4) return parts.slice(3).join("-")
  return voiceName
}

/** Extract the tier from a voice name, e.g. "Chirp3-HD", "Neural2", "WaveNet" */
function voiceTier(voiceName: string): string {
  const parts = voiceName.split("-")
  if (parts.length >= 4) return parts.slice(2, -1).join("-")
  if (parts.length === 3) return parts[2]
  return "Standard"
}

function genderLabel(gender: string): string {
  switch (gender) {
    case "MALE":
      return "Male"
    case "FEMALE":
      return "Female"
    default:
      return gender
  }
}

const VoiceSettingsContent: Component = () => {
  const query = useVoices()
  const { voice: selectedVoice, setVoice } = useVoicePreference()

  const voices = createMemo((): Voice[] => {
    if (query.isLoading) return []
    return query.data?.voices ?? []
  })

  /** Group voices by tier, sorted so Chirp3-HD comes first */
  const groupedVoices = createMemo(() => {
    const groups: Record<string, Voice[]> = {}
    for (const v of voices()) {
      const tier = voiceTier(v.name)
      if (!groups[tier]) groups[tier] = []
      groups[tier].push(v)
    }
    // Sort tiers: Chirp3-HD first, then Neural2, then others
    const tierOrder = ["Chirp3-HD", "Neural2", "WaveNet", "Standard"]
    const sorted = Object.entries(groups).sort(([a], [b]) => {
      const ai = tierOrder.indexOf(a)
      const bi = tierOrder.indexOf(b)
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
    })
    return sorted
  })

  return (
    <div class="p-4 space-y-6">
      <div class="space-y-1">
        <h3 class="text-sm font-medium text-foreground">Read Aloud Voice</h3>
        <p class="text-xs text-muted-foreground">
          Choose a voice for the read aloud feature. Chirp 3 HD voices offer the
          highest quality.
        </p>
      </div>

      <Show
        when={!query.isLoading}
        fallback={
          <div class="flex items-center justify-center py-8">
            <div class="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            <span class="ml-2 text-sm text-muted-foreground">
              Loading voices...
            </span>
          </div>
        }
      >
        <Show
          when={!query.isError}
          fallback={
            <p class="text-sm text-destructive">Failed to load voices.</p>
          }
        >
          <div class="space-y-6">
            <For each={groupedVoices()}>
              {([tier, tierVoices]) => (
                <div class="space-y-2">
                  <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    {tier}
                  </h4>
                  <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <For each={tierVoices}>
                      {(v) => {
                        const isSelected = () => selectedVoice() === v.name
                        return (
                          <Button
                            variant={isSelected() ? "default" : "outline"}
                            class={cn(
                              "h-auto py-2 px-3 justify-start gap-2",
                              isSelected() &&
                                "ring-2 ring-primary ring-offset-1"
                            )}
                            onClick={() => setVoice(v.name)}
                            aria-pressed={isSelected()}
                          >
                            <Show
                              when={isSelected()}
                              fallback={
                                <Volume2 class="h-4 w-4 shrink-0 opacity-50" />
                              }
                            >
                              <Check class="h-4 w-4 shrink-0" />
                            </Show>
                            <div class="flex flex-col items-start text-left">
                              <span class="text-sm font-medium">
                                {displayName(v.name)}
                              </span>
                              <span class="text-[10px] opacity-60">
                                {genderLabel(v.ssmlGender)}
                              </span>
                            </div>
                          </Button>
                        )
                      }}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

export default VoiceSettingsContent
