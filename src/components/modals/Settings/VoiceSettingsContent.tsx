import { Check, Loader2, Pause, Play, Volume2 } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Voice } from "@/api/voices"
import { requestVoicePreview } from "@/api/voicePreview"
import { useVoicePreference } from "@/hooks/useVoicePreference"
import { useVoices } from "@/hooks/useVoices"
import { cn } from "@/lib/utils"

/** Friendly display names for Chirp 3 HD voices */
const VOICE_META: Record<string, { label: string; description: string }> = {
  Aoede: { label: "Aoede", description: "Warm and expressive" },
  Charon: { label: "Charon", description: "Deep and calm" },
  Fenrir: { label: "Fenrir", description: "Bold and clear" },
  Kore: { label: "Kore", description: "Bright and natural" },
  Leda: { label: "Leda", description: "Soft and smooth" },
  Orus: { label: "Orus", description: "Rich and steady" },
  Puck: { label: "Puck", description: "Friendly and upbeat" },
  Zephyr: { label: "Zephyr", description: "Light and airy" },
  Achernar: { label: "Achernar", description: "Crisp and articulate" },
  Achird: { label: "Achird", description: "Gentle and warm" },
  Algenib: { label: "Algenib", description: "Strong and resonant" },
  Algieba: { label: "Algieba", description: "Mellow and soothing" },
  Alnilam: { label: "Alnilam", description: "Clear and confident" },
  Autonoe: { label: "Autonoe", description: "Elegant and poised" },
  Callirrhoe: { label: "Callirrhoe", description: "Melodic and flowing" },
  Despina: { label: "Despina", description: "Lively and cheerful" },
  Enceladus: { label: "Enceladus", description: "Composed and refined" },
  Erinome: { label: "Erinome", description: "Delicate and precise" },
  Gacrux: { label: "Gacrux", description: "Grounded and steady" },
  Iapetus: { label: "Iapetus", description: "Measured and thoughtful" },
  Laomedeia: { label: "Laomedeia", description: "Graceful and clear" },
  Pulcherrima: { label: "Pulcherrima", description: "Polished and radiant" },
  Rasalgethi: { label: "Rasalgethi", description: "Warm and authoritative" },
  Sadachbia: { label: "Sadachbia", description: "Friendly and reassuring" },
  Sadaltager: { label: "Sadaltager", description: "Calm and inviting" },
  Schedar: { label: "Schedar", description: "Vivid and engaging" },
  Sulafat: { label: "Sulafat", description: "Smooth and relaxed" },
  Umbriel: { label: "Umbriel", description: "Quiet and contemplative" },
  Vindemiatrix: { label: "Vindemiatrix", description: "Bright and spirited" },
  Zubenelgenubi: {
    label: "Zubenelgenubi",
    description: "Balanced and versatile",
  },
}

/** Extract the short name from a voice ID like "en-US-Chirp3-HD-Charon" */
function shortName(voiceName: string): string {
  const parts = voiceName.split("-")
  return parts.length >= 5 ? parts.slice(4).join("-") : voiceName
}

function genderLabel(gender: string): string {
  return gender === "MALE" ? "Male" : gender === "FEMALE" ? "Female" : gender
}

const VoiceSettingsContent: Component = () => {
  const query = useVoices()
  const { voice: selectedVoice, setVoice } = useVoicePreference()

  const [previewingVoice, setPreviewingVoice] = createSignal<string | null>(
    null
  )
  const [previewLoading, setPreviewLoading] = createSignal<string | null>(null)
  let previewAudio: HTMLAudioElement | null = null
  let previewAbort: AbortController | null = null

  function stopPreview() {
    if (previewAudio) {
      if (previewAudio.src.startsWith("blob:")) {
        URL.revokeObjectURL(previewAudio.src)
      }
      previewAudio.pause()
      previewAudio.src = ""
      previewAudio = null
    }
    previewAbort?.abort()
    previewAbort = null
    setPreviewingVoice(null)
    setPreviewLoading(null)
  }

  async function playPreview(
    voiceName: string,
    label: string,
    description: string
  ) {
    const wasSame = previewingVoice() === voiceName
    stopPreview()
    if (wasSame) return

    setPreviewLoading(voiceName)
    const abort = new AbortController()
    previewAbort = abort

    try {
      const text = `${label}. ${description}.`
      const { audioUrl } = await requestVoicePreview(
        voiceName,
        text,
        abort.signal
      )

      if (abort.signal.aborted) return

      const audio = new Audio(audioUrl)
      previewAudio = audio
      setPreviewingVoice(voiceName)
      setPreviewLoading(null)

      audio.addEventListener("ended", () => {
        setPreviewingVoice(null)
      })
      audio.addEventListener("error", () => {
        setPreviewingVoice(null)
      })

      await audio.play()
    } catch (e) {
      if (!abort.signal.aborted) {
        console.error("Voice preview failed:", e)
      }
      setPreviewLoading(null)
      setPreviewingVoice(null)
    }
  }

  onCleanup(() => stopPreview())

  /** Only Chirp 3 HD voices, grouped by gender */
  const voicesByGender = createMemo(() => {
    if (query.isLoading || query.isPending) {
      return { Male: [] as Voice[], Female: [] as Voice[] }
    }
    const all = query.data?.voices ?? []
    const chirp = all.filter((v) => v.name.includes("Chirp3-HD"))
    const groups: Record<string, Voice[]> = { Female: [], Male: [] }
    for (const v of chirp) {
      const g = v.ssmlGender === "MALE" ? "Male" : "Female"
      groups[g].push(v)
    }
    return groups
  })

  return (
    <div
      class="p-4 space-y-6"
      data-settings-focus="voice.read-aloud"
      tabIndex={-1}
    >
      <div class="space-y-1">
        <h3 class="text-sm font-medium text-foreground">Read Aloud Voice</h3>
        <p class="text-xs text-muted-foreground">
          Pick a voice for Ditto to read messages aloud.
        </p>
      </div>

      <Show
        when={!query.isLoading && !query.isPending}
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
            <p class="text-sm text-destructive">
              Couldn't load voices. Try again later.
            </p>
          }
        >
          <div class="space-y-5">
            <For each={Object.entries(voicesByGender())}>
              {([gender, genderVoices]) => (
                <Show when={genderVoices.length > 0}>
                  <div class="space-y-2">
                    <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      {gender} voices
                    </h4>
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      <For each={genderVoices}>
                        {(v) => {
                          const name = shortName(v.name)
                          const meta = VOICE_META[name]
                          const isSelected = () => selectedVoice() === v.name
                          const isPreviewing = () =>
                            previewingVoice() === v.name
                          const isLoadingPreview = () =>
                            previewLoading() === v.name
                          return (
                            <div
                              class={cn(
                                "flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-all",
                                "hover:bg-accent/50",
                                isSelected()
                                  ? "border-primary bg-primary/5 shadow-sm"
                                  : "border-border"
                              )}
                            >
                              <button
                                class="flex items-center gap-3 min-w-0 flex-1"
                                onClick={() => setVoice(v.name)}
                                aria-pressed={isSelected()}
                              >
                                <div
                                  class={cn(
                                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                                    isSelected()
                                      ? "bg-primary text-primary-foreground"
                                      : "bg-muted text-muted-foreground"
                                  )}
                                >
                                  <Show
                                    when={isSelected()}
                                    fallback={<Volume2 class="h-4 w-4" />}
                                  >
                                    <Check class="h-4 w-4" />
                                  </Show>
                                </div>
                                <div class="min-w-0">
                                  <div class="text-sm font-medium truncate">
                                    {meta?.label ?? name}
                                  </div>
                                  <div class="text-[11px] text-muted-foreground truncate">
                                    {meta?.description ??
                                      genderLabel(v.ssmlGender)}
                                  </div>
                                </div>
                              </button>
                              <button
                                class={cn(
                                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors",
                                  isPreviewing()
                                    ? "bg-primary text-primary-foreground"
                                    : "hover:bg-accent text-muted-foreground hover:text-foreground"
                                )}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  const label = meta?.label ?? name
                                  const desc =
                                    meta?.description ??
                                    genderLabel(v.ssmlGender)
                                  playPreview(v.name, label, desc)
                                }}
                                aria-label={
                                  isPreviewing()
                                    ? `Stop ${meta?.label ?? name} preview`
                                    : `Preview ${meta?.label ?? name} voice`
                                }
                                disabled={isLoadingPreview()}
                              >
                                <Show
                                  when={!isLoadingPreview()}
                                  fallback={
                                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                                  }
                                >
                                  <Show
                                    when={!isPreviewing()}
                                    fallback={<Pause class="h-3.5 w-3.5" />}
                                  >
                                    <Play class="h-3.5 w-3.5" />
                                  </Show>
                                </Show>
                              </button>
                            </div>
                          )
                        }}
                      </For>
                    </div>
                  </div>
                </Show>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

export default VoiceSettingsContent
