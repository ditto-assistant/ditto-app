import { Sparkles, X } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import { MAX_FUSION_PANEL_MODELS, ModelPolicy } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { getModelIcon } from "@/lib/vendor-utils"
import { findModelBySlug, findPolicyModel } from "./model-picker-utils"

export interface FusionPanelProps {
  policy: ModelPolicy
  /** Loaded catalog, used to label slugs. */
  models: readonly LLMModel[]
  onRemove: (slug: string) => void
  disabled?: boolean
  class?: string
}

/**
 * The fusion panel: up to five panel chips plus the synthesizer chip. Shown
 * under the header while the policy is in fusion mode.
 */
export const FusionPanel: Component<FusionPanelProps> = (props) => {
  const t = useT()
  const synthesizer = () => findPolicyModel(props.models, props.policy.model)
  const labelFor = (slug: string) =>
    findModelBySlug(props.models, slug)?.displayName ?? slug

  return (
    <div
      class={cn("flex flex-col gap-1.5", props.class)}
      data-fusion-panel="true"
      role="group"
      aria-label={t("Fusion panel")}
    >
      <div class="flex items-center justify-between text-xs text-muted-foreground">
        <span class="inline-flex items-center gap-1 font-medium">
          <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
          {t(msg("Panel {{count}}/{{max}}"), {
            count: props.policy.fusionModels.length,
            max: MAX_FUSION_PANEL_MODELS,
          })}
        </span>
        <Show when={synthesizer()}>
          {(model) => (
            <span
              class="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
              data-fusion-synthesizer={model().name}
            >
              <span class="h-3 w-3" aria-hidden="true">
                {getModelIcon(model().name, model().provider)}
              </span>
              {model().displayName}
              <span class="text-muted-foreground">· {t("Synthesizer")}</span>
            </span>
          )}
        </Show>
      </div>
      <Show
        when={props.policy.fusionModels.length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            {t(
              "Add up to five models to the panel; the selected model synthesizes their answers."
            )}
          </p>
        }
      >
        <div class="flex flex-wrap gap-1.5">
          <For each={props.policy.fusionModels}>
            {(slug) => (
              <span
                class="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-background pl-2 pr-1 text-xs"
                data-fusion-panel-chip={slug}
              >
                <span class="max-w-[10rem] truncate">{labelFor(slug)}</span>
                <button
                  type="button"
                  class="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  aria-label={t(msg("Remove {{name}} from panel"), {
                    name: labelFor(slug),
                  })}
                  disabled={props.disabled}
                  onClick={() => props.onRemove(slug)}
                >
                  <X class="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
