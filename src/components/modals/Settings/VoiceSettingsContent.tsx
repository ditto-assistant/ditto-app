import {
  Brain,
  Check,
  Loader2,
  Pause,
  Play,
  Sparkles,
  Volume2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { Voice } from "@/api/voices"
import { requestVoicePreview } from "@/api/voicePreview"
import { useVoicePreference } from "@/hooks/useVoicePreference"
import {
  RealtimeModelPreference,
  useRealtimeModelPreference,
} from "@/hooks/useRealtimeModelPreference"
import { useVoices } from "@/hooks/useVoices"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/** Friendly display names for Chirp 3 HD voices */
const VOICE_META: Record<string, { label: string; description: string }> = {
  Aoede: { label: "Aoede", description: msg("Warm and expressive") },
  Charon: { label: "Charon", description: msg("Deep and calm") },
  Fenrir: { label: "Fenrir", description: msg("Bold and clear") },
  Kore: { label: "Kore", description: msg("Bright and natural") },
  Leda: { label: "Leda", description: msg("Soft and smooth") },
  Orus: { label: "Orus", description: msg("Rich and steady") },
  Puck: { label: "Puck", description: msg("Friendly and upbeat") },
  Zephyr: { label: "Zephyr", description: msg("Light and airy") },
  Achernar: { label: "Achernar", description: msg("Crisp and articulate") },
  Achird: { label: "Achird", description: msg("Gentle and warm") },
  Algenib: { label: "Algenib", description: msg("Strong and resonant") },
  Algieba: { label: "Algieba", description: msg("Mellow and soothing") },
  Alnilam: { label: "Alnilam", description: msg("Clear and confident") },
  Autonoe: { label: "Autonoe", description: msg("Elegant and poised") },
  Callirrhoe: { label: "Callirrhoe", description: msg("Melodic and flowing") },
  Despina: { label: "Despina", description: msg("Lively and cheerful") },
  Enceladus: { label: "Enceladus", description: msg("Composed and refined") },
  Erinome: { label: "Erinome", description: msg("Delicate and precise") },
  Gacrux: { label: "Gacrux", description: msg("Grounded and steady") },
  Iapetus: { label: "Iapetus", description: msg("Measured and thoughtful") },
  Laomedeia: { label: "Laomedeia", description: msg("Graceful and clear") },
  Pulcherrima: {
    label: "Pulcherrima",
    description: msg("Polished and radiant"),
  },
  Rasalgethi: {
    label: "Rasalgethi",
    description: msg("Warm and authoritative"),
  },
  Sadachbia: {
    label: "Sadachbia",
    description: msg("Friendly and reassuring"),
  },
  Sadaltager: { label: "Sadaltager", description: msg("Calm and inviting") },
  Schedar: { label: "Schedar", description: msg("Vivid and engaging") },
  Sulafat: { label: "Sulafat", description: msg("Smooth and relaxed") },
  Umbriel: { label: "Umbriel", description: msg("Quiet and contemplative") },
  Vindemiatrix: {
    label: "Vindemiatrix",
    description: msg("Bright and spirited"),
  },
  Zubenelgenubi: {
    label: "Zubenelgenubi",
    description: msg("Balanced and versatile"),
  },
}

const REALTIME_MODELS: Array<{
  id: RealtimeModelPreference
  name: string
  model: string
  description: string
  recommended?: boolean
}> = [
  {
    id: "fast",
    name: msg("Fast"),
    model: "Gemini 2.5 Flash Live",
    description: msg("Quick, natural conversation with proactive audio"),
  },
  {
    id: "smart",
    name: msg("Smart"),
    model: "Gemini 3.1 Flash Live",
    description: msg("Better reasoning, precision, and visual understanding"),
    recommended: true,
  },
]

/** Extract the short name from a voice ID like "en-US-Chirp3-HD-Charon" */
function shortName(voiceName: string): string {
  const parts = voiceName.split("-")
  return parts.length >= 5 ? parts.slice(4).join("-") : voiceName
}

function genderLabel(gender: string): string {
  return gender === "MALE"
    ? msg("Male")
    : gender === "FEMALE"
      ? msg("Female")
      : gender
}

const VoiceSettingsContent: Component = () => {
  const t = useT()
  const query = useVoices()
  const [retainedVoices, setRetainedVoices] = createStore<Voice[]>([])
  const { voice: selectedVoice, setVoice } = useVoicePreference()
  const {
    model: selectedRealtimeModel,
    setModel: setRealtimeModel,
    isPending: isRealtimeModelPending,
  } = useRealtimeModelPreference()

  const [previewingVoice, setPreviewingVoice] = createSignal<string | null>(
    null
  )
  const [previewLoading, setPreviewLoading] = createSignal<string | null>(null)
  let previewAudio: HTMLAudioElement | null = null
  let previewAbort: AbortController | null = null

  createEffect(() => {
    if (!query.isSuccess || !query.data) return
    setRetainedVoices(reconcile(query.data.voices, { key: "name" }))
  })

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
    const all = retainedVoices
    const chirp = all.filter((v) => v.name.includes("Chirp3-HD"))
    const groups: Record<string, Voice[]> = { Female: [], Male: [] }
    for (const v of chirp) {
      const g = v.ssmlGender === "MALE" ? "Male" : "Female"
      groups[g].push(v)
    }
    return groups
  })

  return (
    <div class="p-4 space-y-6">
      <div class="space-y-1">
        <h3 class="text-sm font-medium text-foreground">
          <T>Voice</T>
        </h3>
        <p class="text-xs text-muted-foreground">
          <T>Choose how Ditto sounds and responds in Live mode.</T>
        </p>
      </div>

      <section class="space-y-3" aria-labelledby="live-mode-model-heading">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h3
              id="live-mode-model-heading"
              class="text-sm font-medium text-foreground"
            >
              <T>Live mode model</T>
            </h3>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>Your choice applies when you start the next call.</T>
            </p>
          </div>
          <Show when={isRealtimeModelPending()}>
            <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 class="h-3.5 w-3.5 animate-spin" />
              <T>Saving</T>
            </span>
          </Show>
        </div>
        <div class="grid gap-2 sm:grid-cols-2" role="radiogroup">
          <For each={REALTIME_MODELS}>
            {(option) => {
              const isSelected = () => selectedRealtimeModel() === option.id
              return (
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected()}
                  class={cn(
                    "relative flex min-h-28 w-full flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors",
                    "hover:border-primary/50 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected()
                      ? "border-primary bg-primary/5"
                      : "border-border bg-background"
                  )}
                  onClick={() => setRealtimeModel(option.id)}
                >
                  <span class="flex w-full items-start gap-3">
                    <span
                      class={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                        isSelected()
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      <Show
                        when={option.id === "smart"}
                        fallback={<Sparkles class="h-4 w-4" />}
                      >
                        <Brain class="h-4 w-4" />
                      </Show>
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                        {t(option.name)}
                        <Show when={option.recommended}>
                          <span class="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                            <T>Recommended</T>
                          </span>
                        </Show>
                      </span>
                      <span class="mt-0.5 block text-xs text-muted-foreground">
                        {option.model}
                      </span>
                    </span>
                    <Show when={isSelected()}>
                      <Check class="h-4 w-4 shrink-0 text-primary" />
                    </Show>
                  </span>
                  <span class="text-xs leading-relaxed text-muted-foreground">
                    {t(option.description)}
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </section>

      <p class="text-xs text-muted-foreground">
        <T>
          Both models have the same audio rate. Smart uses more tokens for text
          and reasoning.
        </T>
      </p>

      <div class="border-t border-border/70 pt-5">
        <h3 class="text-sm font-semibold">
          <T>Read aloud voice</T>
        </h3>
        <p class="mt-1 text-xs text-muted-foreground">
          <T>Pick a voice for Ditto to read messages aloud.</T>
        </p>
      </div>

      <Show
        when={
          retainedVoices.length > 0 || (!query.isLoading && !query.isPending)
        }
        fallback={
          <div class="flex items-center justify-center py-8">
            <div class="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            <span class="ml-2 text-sm text-muted-foreground">
              <T>Loading voices...</T>
            </span>
          </div>
        }
      >
        <Show
          when={!query.isError || retainedVoices.length > 0}
          fallback={
            <p class="text-sm text-destructive">
              <T>Couldn't load voices. Try again later.</T>
            </p>
          }
        >
          <div class="space-y-5">
            <For each={Object.entries(voicesByGender())}>
              {([gender, genderVoices]) => (
                <Show when={genderVoices.length > 0}>
                  <div class="space-y-2">
                    <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      {gender === "Male" ? (
                        <T>Male voices</T>
                      ) : (
                        <T>Female voices</T>
                      )}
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
                                    {t(
                                      meta?.description ??
                                        genderLabel(v.ssmlGender)
                                    )}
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
                                  const desc = t(
                                    meta?.description ??
                                      genderLabel(v.ssmlGender)
                                  )
                                  playPreview(v.name, label, desc)
                                }}
                                aria-label={
                                  isPreviewing()
                                    ? t(msg("Stop {{name}} preview"), {
                                        name: meta?.label ?? name,
                                      })
                                    : t(msg("Preview {{name}} voice"), {
                                        name: meta?.label ?? name,
                                      })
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
