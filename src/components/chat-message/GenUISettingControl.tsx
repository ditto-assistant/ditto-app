import { Check, Loader2, X } from "@/components/shell/AppIcons"
import {
  type Component,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import type { UserPreferencesUpdate } from "@/api/userPreferences"
import { useAppearance } from "@/components/appearance-provider"
import { ModelPicker } from "@/components/model-preferences/ModelPicker"
import { Button } from "@/components/ui/button"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useUser, useUserPreferences } from "@/hooks/useUser"
import { useVoices } from "@/hooks/useVoices"
import { queryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import type { GenUISettingControl as GenUISettingControlValue } from "./genUIProtocol"

export function settingPatchFor(
  key: GenUISettingControlValue["key"],
  value: string
): UserPreferencesUpdate | null {
  switch (key) {
    case "theme": {
      // "sepia" is a real value of the app's own Theme type (lib/appearance.ts)
      // that this list had not caught up to — the same drift class the wire
      // enum itself was fixed for elsewhere.
      if (
        ![
          "system",
          "light",
          "dark",
          "sepia",
          "high-contrast",
          "midnight",
        ].includes(value)
      )
        return null
      const theme = value as
        | "system"
        | "light"
        | "dark"
        | "sepia"
        | "high-contrast"
        | "midnight"
      return {
        appearance: { theme },
        ...(theme === "system" || theme === "light" || theme === "dark"
          ? { theme }
          : {}),
      }
    }
    case "main_model":
      return value ? { preferredModels: { mainModel: value } } : null
    case "read_aloud_voice":
      return value ? { voice: { readAloudVoice: value } } : null
    case "reasoning_effort":
      if (value === "auto") return { reasoningEffort: "" }
      return ["minimal", "low", "medium", "high", "xhigh"].includes(value)
        ? {
            reasoningEffort: value as
              | "minimal"
              | "low"
              | "medium"
              | "high"
              | "xhigh",
          }
        : null
    case "enter_key_behavior":
      return value === "send" || value === "newline"
        ? { enterKeyBehavior: value }
        : null
    case "interface_font":
      return ["system", "serif", "mono"].includes(value)
        ? {
            appearance: {
              fontFamily: value as "system" | "serif" | "mono",
            },
          }
        : null
    case "font_size":
      return ["small", "medium", "large"].includes(value)
        ? {
            appearance: {
              fontSize: value as "small" | "medium" | "large",
            },
          }
        : null
    case "text_spacing":
      return ["tight", "normal", "relaxed"].includes(value)
        ? {
            appearance: {
              textSpacing: value as "tight" | "normal" | "relaxed",
            },
          }
        : null
    case "layout_density":
      return ["comfortable", "compact"].includes(value)
        ? {
            appearance: {
              density: value as "comfortable" | "compact",
            },
          }
        : null
    case "corner_radius":
      return ["sharp", "default", "rounded"].includes(value)
        ? {
            appearance: {
              radius: value as "sharp" | "default" | "rounded",
            },
          }
        : null
  }
}

function voiceLabel(value: string): string {
  const pieces = value.split("-")
  return pieces.length >= 5 ? pieces.slice(4).join(" ") : value
}

export const GenUISettingControl: Component<{
  control: GenUISettingControlValue
}> = (props) => {
  const preferences = useUserPreferences()
  const userQuery = useUser()
  const appearance = useAppearance()
  const enterKey = useEnterKeyBehavior()
  const voices = useVoices()
  // A backend-authored card bakes in the real current value. A client-built
  // one (a2ui/providers/settings.ts) deliberately leaves it blank — that used
  // to be resolved by a component this replaced, so appearance/behaviour keys
  // are read live here instead, and so is `main_model`. `read_aloud_voice` /
  // `reasoning_effort` have no local reader in this component, so those still
  // trust whatever the card supplied.
  const liveCurrent = createMemo((): string => {
    const a = appearance.appearance()
    switch (props.control.key) {
      case "theme":
        return a.theme
      case "interface_font":
        return a.fontFamily
      case "font_size":
        return a.fontSize
      case "text_spacing":
        return a.textSpacing
      case "layout_density":
        return a.density
      case "corner_radius":
        return a.radius
      case "enter_key_behavior":
        return enterKey.enterKeyBehavior()
      case "main_model":
        return (
          (userQuery.isPending
            ? undefined
            : queryData(userQuery)?.preferences?.preferredModels?.mainModel) ||
          props.control.current
        )
      default:
        return props.control.current
    }
  })
  // Only what the person changed. Until then the card follows the value in use, which
  // can load after the card is shown.
  const [draft, setSelected] = createSignal<string>()
  const selected = () => draft() ?? liveCurrent()
  const [status, setStatus] = createSignal<
    "editing" | "applying" | "applied" | "dismissed" | "error"
  >("editing")
  const [error, setError] = createSignal("")

  const voiceOptions = createMemo(() => {
    if (voices.isPending) return []
    return (voices.data?.voices ?? [])
      .filter((voice) => voice.name.includes("Chirp3-HD"))
      .map((voice) => ({
        value: voice.name,
        label: voiceLabel(voice.name),
        description:
          voice.ssmlGender === "MALE" ? "Male voice" : "Female voice",
      }))
  })

  const options = createMemo(() =>
    props.control.key === "read_aloud_voice"
      ? voiceOptions()
      : props.control.options
  )

  const apply = () => {
    const patch = settingPatchFor(props.control.key, selected())
    if (!patch) {
      setError("That value is not available for this setting.")
      setStatus("error")
      return
    }
    setStatus("applying")
    setError("")
    if (patch.appearance) {
      // AppearanceProvider owns optimistic rendering, persistence, the legacy
      // theme mirror, and its debounced backend sync. Calling the generic
      // preferences mutation as well would PATCH the same setting twice.
      appearance.setAppearance(patch.appearance)
      setStatus("applied")
      return
    }
    void preferences.mutate(patch).then(
      () => {
        setStatus("applied")
      },
      (cause: unknown) => {
        setError(
          cause instanceof Error
            ? cause.message
            : "Ditto could not update that setting."
        )
        setStatus("error")
      }
    )
  }

  return (
    <section
      class="gen-ui-setting-control"
      aria-label={`${props.control.label} setting`}
    >
      <Switch>
        <Match when={status() === "applied"}>
          <div class="gen-ui-setting-receipt" role="status">
            <span class="gen-ui-setting-receipt-icon" aria-hidden="true">
              <Check />
            </span>
            <span>
              <strong>{props.control.label} updated</strong>
              <small>{selected()}</small>
            </span>
            <button type="button" onClick={() => setStatus("editing")}>
              Change
            </button>
          </div>
        </Match>
        <Match when={status() === "dismissed"}>
          <div class="gen-ui-setting-receipt" role="status">
            <span class="gen-ui-setting-receipt-icon" aria-hidden="true">
              <X />
            </span>
            <span>
              <strong>No change made</strong>
              <small>{props.control.label} stayed the same</small>
            </span>
            <button type="button" onClick={() => setStatus("editing")}>
              Reopen
            </button>
          </div>
        </Match>
        <Match when={true}>
          <Show
            when={props.control.key !== "main_model"}
            fallback={
              <ModelPicker
                value={selected()}
                savedValue={liveCurrent()}
                // "" is the picker's "Reset to default". The card saves a model, so
                // the default is named, and can be applied like any other.
                onSelect={(name) =>
                  setSelected(name || DEFAULT_PREFERENCES.mainModel)
                }
                defaultLabel="Ditto default"
                hideSelectedSummary
              />
            }
          >
            <Show
              when={
                props.control.key !== "read_aloud_voice" ||
                (!voices.isPending && !voices.isError)
              }
              fallback={
                <div class="gen-ui-setting-loading">
                  <Loader2 aria-hidden="true" /> Loading choices…
                </div>
              }
            >
              <div
                class="gen-ui-setting-options"
                role="radiogroup"
                aria-label={props.control.label}
              >
                <For each={options()}>
                  {(option) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={
                        selected() === option.value ? "true" : "false"
                      }
                      class={cn(
                        "gen-ui-setting-option",
                        selected() === option.value && "is-selected"
                      )}
                      onClick={() => setSelected(option.value)}
                    >
                      <span>
                        <strong>{option.label}</strong>
                        <Show when={option.description}>
                          <small>{option.description}</small>
                        </Show>
                      </span>
                      <Show when={selected() === option.value}>
                        <Check aria-hidden="true" />
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          <Show when={status() === "error"}>
            <p class="gen-ui-error" role="alert">
              {error()}
            </p>
          </Show>

          <div class="gen-ui-setting-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => setStatus("dismissed")}
              disabled={status() === "applying"}
            >
              Dismiss
            </Button>
            <Button
              type="button"
              onClick={apply}
              disabled={
                status() === "applying" ||
                !selected() ||
                selected() === liveCurrent()
              }
            >
              <Show when={status() === "applying"} fallback="Apply">
                <Loader2 aria-hidden="true" /> Applying…
              </Show>
            </Button>
          </div>
        </Match>
      </Switch>
    </section>
  )
}
