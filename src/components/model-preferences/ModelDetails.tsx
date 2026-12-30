import { Component, Show } from "solid-js"
import { Info, ShieldCheck } from "lucide-solid"
import { ImageModel, LLMModel } from "@/api/services"
import { msg, T, useT, Var } from "@/i18n"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { isAutoModel } from "@/lib/autoModel"
import {
  AUTO_MAY_KEEP_PROMPTS_NOTE,
  MAY_KEEP_PROMPTS_NOTE,
  modelDataPolicy,
  routedWithDittoPrivacy,
} from "./modelDataPolicy"

interface ModelDetailsProps {
  model: LLMModel | ImageModel | null
  isOpen: boolean
  onClose: () => void
  returnFocusTo?: HTMLElement | null
  /** A blended answer goes to several providers: no model's data policy holds. */
  fusionEnabled?: boolean
}

// Format description with proper capitalization
const formatDescription = (text: string): string => {
  if (!text) return ""
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const formatReleaseDate = (timestamp?: number): string => {
  if (!timestamp) return ""
  const millis = timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(millis))
}

export const ModelDetails: Component<ModelDetailsProps> = (props) => {
  const t = useT()
  const llmModel = () =>
    props.model && "costPerMillionInputTokens" in props.model
      ? props.model
      : undefined
  const isLLMModel = () => !!llmModel()
  // Auto's details come from one model, but it can answer with others. So nothing
  // that holds for that model alone is shown, also when the details were saved by an
  // earlier version of the app.
  const isAuto = () => isAutoModel(llmModel()?.name)
  const dataPolicy = () => {
    const model = llmModel()
    if (isAuto()) return "may-keep"
    return model ? modelDataPolicy(model) : "unknown"
  }
  const inputDescription = () => {
    const model = llmModel()
    if (!model) return ""
    // Older catalog rows expose attachment limits instead of modality metadata.
    // Video is advertised only when the provider explicitly supplies it.
    const modalities = model.inputModalities ?? [
      "text",
      ...(model.attachableImageCount > 0 ? ["image"] : []),
      ...((model.attachableFileCount ?? 0) > 0 ? ["file"] : []),
      ...((model.attachableAudioFiles ?? 0) > 0 ? ["audio"] : []),
    ]
    const labels: Record<string, string> = {
      text: t(msg("Text")),
      image: t(msg("Images")),
      video: t(msg("Video")),
      audio: t(msg("Audio")),
      file: t(msg("Files")),
    }
    return (
      [...new Set(modalities)]
        .map((modality) => labels[modality] ?? formatDescription(modality))
        .join(", ") || t(msg("Not specified"))
    )
  }

  return (
    <Show when={props.model}>
      {(model) => (
        <Dialog
          open={props.isOpen}
          onOpenChange={(open) => {
            if (!open) {
              triggerHaptic(HapticPattern.Medium)
              props.onClose()
            }
          }}
        >
          <DialogContent
            class="sm:max-w-[600px] max-h-[85vh] overflow-y-auto"
            onEscapeKeyDown={(event) => {
              // The dialog owns Escape; the surrounding route stays open.
              event.stopPropagation()
            }}
            onCloseAutoFocus={(event) => {
              if (!props.returnFocusTo) return
              event.preventDefault()
              restoreFocusAfterModalClose(props.returnFocusTo)
            }}
          >
            <DialogHeader class="text-left">
              <DialogTitle class="flex flex-wrap items-center gap-x-3 gap-y-1 pr-8">
                <span class="text-xl">{model().displayName}</span>
                <Show when={!isAuto()}>
                  <span class="text-sm font-normal text-muted-foreground">
                    {model().provider}
                  </span>
                </Show>
              </DialogTitle>
              <DialogDescription class="text-left leading-relaxed">
                {isAuto()
                  ? t(msg("Ditto picks the model for each message"))
                  : formatDescription(model().description)}
              </DialogDescription>
            </DialogHeader>

            <div class="space-y-6 py-2">
              <Show when={isLLMModel()}>
                <section aria-label={t(msg("Model capabilities"))}>
                  <dl class="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
                    <div>
                      <dt class="mb-1 font-medium">
                        <T>Input</T>
                      </dt>
                      <dd class="m-0 text-muted-foreground">
                        {inputDescription()}
                      </dd>
                    </div>
                    <Show when={((model() as LLMModel).contextLength ?? 0) > 0}>
                      <div>
                        <dt class="mb-1 font-medium">
                          <T>Context window</T>
                        </dt>
                        <dd class="m-0 text-muted-foreground">
                          <T>
                            <Var>
                              {new Intl.NumberFormat().format(
                                (model() as LLMModel).contextLength!
                              )}
                            </Var>{" "}
                            tokens
                          </T>
                        </dd>
                      </div>
                    </Show>
                    <div>
                      <dt class="mb-1 font-medium">
                        <T>Tool use</T>
                      </dt>
                      <dd class="m-0 text-muted-foreground">
                        {(model() as LLMModel).supportsTools ? (
                          <T>Supported</T>
                        ) : (
                          <T>Not supported</T>
                        )}
                      </dd>
                    </div>
                  </dl>
                </section>
              </Show>
              {/* LLM-specific info */}
              <Show
                when={
                  isLLMModel() &&
                  !props.fusionEnabled &&
                  "costPerMillionInputTokens" in model()
                }
              >
                <div class="border-t border-border pt-5">
                  <h4 class="mb-2 text-sm font-medium">
                    <T>Data policy</T>
                  </h4>
                  <div class="space-y-2 text-sm">
                    <div class="flex items-center gap-2">
                      <Show
                        when={dataPolicy() === "zero-retention"}
                        fallback={
                          <Info
                            class="h-4 w-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        }
                      >
                        <ShieldCheck
                          class="h-4 w-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      </Show>
                      <span>
                        {dataPolicy() === "tee" ? (
                          <T>Runs in a Trusted Execution Environment</T>
                        ) : dataPolicy() === "zero-retention" ? (
                          <T>Zero data retention</T>
                        ) : dataPolicy() === "may-keep" ? (
                          t(msg("May keep prompts"))
                        ) : (
                          <T>Data policy unavailable</T>
                        )}
                      </span>
                    </div>
                    <Show when={dataPolicy() === "tee"}>
                      <p class="text-muted-foreground">
                        <T>
                          This is what the provider states. Ditto doesn't check
                          it itself, and can't confirm whether prompts are kept.
                        </T>
                      </p>
                    </Show>
                    <Show when={dataPolicy() === "may-keep"}>
                      <p class="text-muted-foreground">
                        {t(
                          isAuto()
                            ? AUTO_MAY_KEEP_PROMPTS_NOTE
                            : MAY_KEEP_PROMPTS_NOTE
                        )}
                      </p>
                    </Show>
                    <Show
                      when={
                        dataPolicy() === "zero-retention" &&
                        routedWithDittoPrivacy(model() as LLMModel)
                      }
                    >
                      <p class="text-muted-foreground">
                        <T>
                          In chats and workflows, Ditto sends this model only to
                          providers that keep no copy of your prompts and don't
                          train on them. Ditto Code may also use providers that
                          keep prompts to check for abuse.
                        </T>
                      </p>
                    </Show>
                    <Show when={dataPolicy() !== "tee"}>
                      <p class="text-muted-foreground">
                        <T>
                          With your own or your organization's provider key,
                          that account's privacy settings apply to the answer.
                        </T>
                      </p>
                    </Show>
                    <p class="text-muted-foreground">
                      <T>
                        Other features, such as safety checks, search, and
                        building memories, may use other providers.
                      </T>
                    </p>
                  </div>
                </div>
              </Show>

              <Show
                when={
                  isLLMModel() &&
                  !isAuto() &&
                  "costPerMillionInputTokens" in model() &&
                  (model() as LLMModel).hasCatalogPricing !== false &&
                  ((model() as LLMModel).hasCatalogPricing === true ||
                    (model() as LLMModel).modelFlavor === "Free" ||
                    (model() as LLMModel).costPerMillionInputTokens > 0 ||
                    (model() as LLMModel).costPerMillionOutputTokens > 0)
                }
              >
                <div class="border-t border-border pt-5">
                  <h4 class="text-sm font-medium mb-2">
                    <T>Pricing details</T>
                  </h4>
                  <div class="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <T>Input cost:</T>
                    </div>
                    <div>
                      <T>
                        $
                        <Var>
                          {(
                            model() as LLMModel
                          ).costPerMillionInputTokens.toFixed(3)}
                        </Var>
                        /M tokens
                      </T>
                    </div>
                    <div>
                      <T>Output cost:</T>
                    </div>
                    <div>
                      <T>
                        $
                        <Var>
                          {(
                            model() as LLMModel
                          ).costPerMillionOutputTokens.toFixed(3)}
                        </Var>
                        /M tokens
                      </T>
                    </div>
                  </div>
                </div>
              </Show>

              {/* Image model info */}
              <Show when={!isLLMModel()}>
                <div class="border-t border-border pt-5">
                  <h4 class="text-sm font-medium mb-2">
                    <T>Image details</T>
                  </h4>
                  <div class="grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <T>Size:</T>
                    </div>
                    <div>{(model() as ImageModel).imageSize}</div>
                    <div>
                      <T>Orientation:</T>
                    </div>
                    <div>{(model() as ImageModel).imageOrientation}</div>
                    <div>
                      <T>Cost per Image:</T>
                    </div>
                    <div>${(model() as ImageModel).cost.toFixed(3)}</div>
                  </div>
                </div>
              </Show>

              <dl class="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5 text-sm">
                <div class="col-span-2">
                  <dt class="mb-1 font-medium">
                    <T>Model ID</T>
                  </dt>
                  <dd class="m-0 break-all font-mono text-xs text-muted-foreground">
                    {model().name}
                  </dd>
                </div>
                <Show
                  when={
                    !isAuto() &&
                    model().openrouterName &&
                    model().openrouterName !== model().name
                  }
                >
                  <div class="col-span-2">
                    <dt class="mb-1 font-medium">
                      <T>OpenRouter ID</T>
                    </dt>
                    <dd class="m-0 break-all font-mono text-xs text-muted-foreground">
                      {model().openrouterName}
                    </dd>
                  </div>
                </Show>
                <Show
                  when={
                    !isAuto() && formatReleaseDate(llmModel()?.releaseTimestamp)
                  }
                >
                  {(releaseDate) => (
                    <div>
                      <dt class="mb-1 font-medium">
                        <T>Release date</T>
                      </dt>
                      <dd class="m-0 text-muted-foreground">{releaseDate()}</dd>
                    </div>
                  )}
                </Show>
              </dl>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Show>
  )
}

/** @public - Used by ModelPreferencesModal */
export default ModelDetails
