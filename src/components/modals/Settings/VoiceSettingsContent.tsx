import { deepData, queryData } from "@/lib/queryData"
import {
  Check,
  Loader2,
  Pause,
  Play,
  Volume2,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { Voice } from "@/api/voices"
import { requestVoicePreview } from "@/api/voicePreview"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useVoicePreference } from "@/hooks/useVoicePreference"
import { useVoices } from "@/hooks/useVoices"
import { WakeWordSettings } from "./WakeWordSettings"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  SettingsEmpty,
  SettingsGroup,
  SettingsIntro,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"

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

  const [previewingVoice, setPreviewingVoice] = createSignal<string | null>(
    null
  )
  const [previewLoading, setPreviewLoading] = createSignal<string | null>(null)
  const [previewError, setPreviewError] = createSignal<string | null>(null)
  const [voiceSearch, setVoiceSearch] = createSignal("")
  let previewAudio: HTMLAudioElement | null = null
  let previewAbort: AbortController | null = null

  createEffect(
    () => deepData(queryData(query)),
    (data) => {
      if (data) setRetainedVoices(reconcile(data.voices, "name"))
    }
  )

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
    setPreviewError(null)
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
        setPreviewLoading(null)
        setPreviewError(voiceName)
      })

      await audio.play()
    } catch (e) {
      if (!abort.signal.aborted) {
        console.error("Voice preview failed:", e)
        setPreviewError(voiceName)
      }
      setPreviewLoading(null)
      setPreviewingVoice(null)
    }
  }

  onCleanup(() => stopPreview())

  /** Only Chirp 3 HD voices, grouped by gender */
  const voicesByGender = createMemo(() => {
    const queryText = voiceSearch().trim().toLocaleLowerCase()
    const chirp = retainedVoices.filter((voice) => {
      if (!voice.name.includes("Chirp3-HD")) return false
      if (!queryText) return true
      const name = shortName(voice.name)
      const meta = VOICE_META[name]
      return (
        [
          voice.name,
          name,
          meta?.label ?? "",
          meta ? t(meta.description) : "",
        ].some((value) => value.toLocaleLowerCase().includes(queryText)) ||
        t(genderLabel(voice.ssmlGender))
          .toLocaleLowerCase()
          .startsWith(queryText) ||
        voice.ssmlGender.toLocaleLowerCase().startsWith(queryText)
      )
    })
    const groups: Record<string, Voice[]> = { Female: [], Male: [] }
    for (const v of chirp) {
      const g = v.ssmlGender === "MALE" ? "Male" : "Female"
      groups[g].push(v)
    }
    return groups
  })

  createEffect(
    () => {
      // An empty refresh leaves no catalog to compare with. Keep the preview
      // unless a search hides its voice.
      if (!voiceSearch().trim() && retainedVoices.length === 0) return false
      const visibleNames = new Set(
        Object.values(voicesByGender())
          .flat()
          .map((voice) => voice.name)
      )
      const pendingOrPlaying = previewLoading() ?? previewingVoice()
      return !!pendingOrPlaying && !visibleNames.has(pendingOrPlaying)
    },
    (hidden) => {
      if (hidden) {
        stopPreview()
      }
    }
  )

  return (
    <SettingsPage>
      <SettingsIntro
        title={<T>Voice</T>}
        description={<T>Choose how Ditto sounds and responds in Live mode.</T>}
      />

      <WakeWordSettings />

      <div>
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 class="text-sm font-semibold">
            <T>Read aloud voice</T>
          </h3>
          <p class="text-xs text-muted-foreground">
            {t(msg("Current voice"))}: {shortName(selectedVoice())}
          </p>
        </div>
        <div class="mt-3">
          <Input
            type="search"
            value={voiceSearch()}
            onInput={(event) => setVoiceSearch(event.currentTarget.value)}
            placeholder={t(msg("Search voices"))}
            aria-label={t(msg("Search voices"))}
            class="min-h-11"
          />
        </div>
      </div>

      <Show
        when={retainedVoices.length > 0 || !query.isPending}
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
            <SettingsEmpty
              title={t(msg("Couldn't load voices"))}
              description={t(
                msg("Check your connection, then reload the voice list.")
              )}
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void query.refetch()}
                >
                  <T>Reload voices</T>
                </Button>
              }
            />
          }
        >
          <div class="settings-stack">
            <Show
              when={
                voicesByGender().Female.length + voicesByGender().Male.length >
                0
              }
              fallback={
                <Show
                  when={
                    voiceSearch().trim() &&
                    retainedVoices.some((voice) =>
                      voice.name.includes("Chirp3-HD")
                    )
                  }
                  fallback={
                    <SettingsEmpty
                      title={t(msg("No supported voices are available"))}
                      description={t(
                        msg(
                          "Try reloading the voice list. If it stays empty, contact support."
                        )
                      )}
                      action={
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void query.refetch()}
                        >
                          <T>Reload voices</T>
                        </Button>
                      }
                    />
                  }
                >
                  <SettingsEmpty
                    title={t(msg("No matching voices"))}
                    description={t(
                      msg("Try another name or clear your search.")
                    )}
                  />
                </Show>
              }
            >
              <For each={Object.entries(voicesByGender())}>
                {([gender, genderVoices]) => (
                  <Show when={genderVoices.length > 0}>
                    <SettingsGroup
                      title={
                        gender === "Male" ? (
                          <T>Male voices</T>
                        ) : (
                          <T>Female voices</T>
                        )
                      }
                    >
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
                            <>
                              <div
                                class={cn(
                                  "settings-row text-left transition-colors",
                                  "hover:bg-accent/50",
                                  isSelected()
                                    ? "bg-primary/5"
                                    : "bg-transparent"
                                )}
                              >
                                <button
                                  class="voice-choice flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
                                  onClick={() => setVoice(v.name)}
                                  aria-pressed={isSelected() ? "true" : "false"}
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
                                    <div class="voice-choice-detail text-[11px] truncate">
                                      {t(
                                        meta?.description ??
                                          genderLabel(v.ssmlGender)
                                      )}
                                    </div>
                                  </div>
                                </button>
                                <button
                                  class={cn(
                                    "flex h-11 w-11 shrink-0 items-center justify-center rounded-md transition-colors",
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
                              <Show when={previewError() === v.name}>
                                <p
                                  class="px-3 pb-2 text-xs text-destructive"
                                  role="status"
                                >
                                  {t(
                                    msg(
                                      "Couldn't play this voice preview. Try again."
                                    )
                                  )}
                                </p>
                              </Show>
                            </>
                          )
                        }}
                      </For>
                    </SettingsGroup>
                  </Show>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </Show>
    </SettingsPage>
  )
}

export default VoiceSettingsContent
