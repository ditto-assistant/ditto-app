import { removesListItem } from "@/lib/doubleClick"
import { For, Show } from "solid-js"
import type { LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { msg, T, useT } from "@/i18n"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { providerCatalogLabel } from "@/lib/provider-catalogs"

interface ModelComparisonProps {
  models: LLMModel[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onRemove: (model: LLMModel) => void
  returnFocusTo?: HTMLElement
  /** A blended answer goes to several providers: no model's data policy holds. */
  fusionEnabled?: boolean
}

export function ModelComparison(props: ModelComparisonProps) {
  const t = useT()
  const price = (model: LLMModel, direction: "input" | "output") => {
    if (
      model.hasCatalogPricing === false ||
      (model.hasCatalogPricing !== true &&
        model.modelFlavor !== "Free" &&
        model.costPerMillionInputTokens === 0 &&
        model.costPerMillionOutputTokens === 0)
    )
      return t(msg("Unavailable"))
    const cost =
      direction === "input"
        ? model.costPerMillionInputTokens
        : model.costPerMillionOutputTokens
    return Number.isFinite(cost)
      ? new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 4,
        }).format(cost)
      : t(msg("Unavailable"))
  }
  const inputs = (model: LLMModel) => {
    const modalities = model.inputModalities ?? [
      "text",
      ...(model.attachableImageCount ? ["image"] : []),
      ...(model.attachableAudioFiles ? ["audio"] : []),
      ...(model.attachableFileCount ? ["file"] : []),
    ]
    const labels: Record<string, string> = {
      text: t(msg("Text")),
      image: t(msg("Images")),
      audio: t(msg("Audio")),
      video: t(msg("Video")),
      file: t(msg("Files")),
    }
    return modalities.length
      ? modalities.map((modality) => labels[modality] || modality).join(", ")
      : t(msg("Not specified"))
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        class="w-[calc(100vw-24px)] max-w-4xl max-h-[85dvh] overflow-y-auto"
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          event.stopPropagation()
          props.onOpenChange(false)
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocusAfterModalClose(props.returnFocusTo)
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Compare models</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Prices are USD per 1 million tokens for the exact variants below.
              Input is what you send; output is the response.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={props.models.length}
          fallback={
            <p class="py-6 text-sm text-muted-foreground">
              <T>Choose up to three variants using Compare beside a model.</T>
            </p>
          }
        >
          <p class="text-sm text-muted-foreground sm:hidden">
            <T>Scroll horizontally to see every model.</T>
          </p>
          <div
            class="overflow-x-auto"
            role="region"
            aria-label={t(msg("Model comparison table"))}
            tabindex={0}
          >
            <table class="model-comparison-table">
              <caption class="sr-only">
                <T>Model prices and capabilities</T>
              </caption>
              <thead>
                <tr>
                  <th scope="col">
                    <T>Variant</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <th scope="col">
                        <span class="block">{model.displayName}</span>
                        <Button
                          ref={removesListItem}
                          variant="ghost"
                          class="mt-1 min-h-11 px-2 text-sm"
                          aria-label={t(
                            msg("Remove {{name}} from comparison"),
                            { name: model.displayName }
                          )}
                          onClick={() => props.onRemove(model)}
                        >
                          <T>Remove</T>
                        </Button>
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">
                    <T>Input price</T>
                  </th>
                  <For each={props.models}>
                    {(model) => <td>{price(model, "input")}</td>}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>Output price</T>
                  </th>
                  <For each={props.models}>
                    {(model) => <td>{price(model, "output")}</td>}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>Context window</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <td>
                        {model.contextLength
                          ? `${new Intl.NumberFormat().format(model.contextLength)} ${t(msg("tokens"))}`
                          : t(msg("Unavailable"))}
                      </td>
                    )}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>Input</T>
                  </th>
                  <For each={props.models}>
                    {(model) => <td>{inputs(model)}</td>}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>Tool use</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <td>
                        {model.supportsTools
                          ? t(msg("Supported"))
                          : t(msg("Not supported"))}
                      </td>
                    )}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>Reasoning</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <td>
                        {model.reasoningEfforts?.length
                          ? model.reasoningEfforts.join(", ")
                          : model.maxReasoningLevel
                            ? t(msg("Supported"))
                            : t(msg("Not listed"))}
                      </td>
                    )}
                  </For>
                </tr>
                <Show when={!props.fusionEnabled}>
                  <tr>
                    <th scope="row">
                      <T>Zero data retention</T>
                    </th>
                    <For each={props.models}>
                      {(model) => (
                        <td>
                          {model.zeroDataRetentionSupported === true
                            ? t(msg("Supported"))
                            : model.zeroDataRetentionSupported === false
                              ? t(msg("Not supported"))
                              : t(msg("Unavailable"))}
                        </td>
                      )}
                    </For>
                  </tr>
                </Show>
                <tr>
                  <th scope="row">
                    <T>Catalog</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <td>
                        {providerCatalogLabel(
                          model.catalogProvider || "openrouter"
                        )}
                      </td>
                    )}
                  </For>
                </tr>
                <tr>
                  <th scope="row">
                    <T>About this variant</T>
                  </th>
                  <For each={props.models}>
                    {(model) => (
                      <td class="min-w-48 max-w-80">
                        {model.description ||
                          t(msg("No description available"))}
                      </td>
                    )}
                  </For>
                </tr>
              </tbody>
            </table>
          </div>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
