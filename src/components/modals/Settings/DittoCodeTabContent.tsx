import { useQueryClient } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import {
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  RotateCcw,
  Terminal,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  Show,
  Suspense,
} from "solid-js"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import type { LLMModel } from "@/api/services"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { Card, CardContent } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { useAllServices } from "@/hooks/useAllServices"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { cn } from "@/lib/utils"
import { HARNESS_DITTO_CODE, HARNESSES } from "@/lib/harness"
import { useFeatures } from "@/hooks/useFeatures"
import { FLAG_MULTI_HARNESS } from "@/api/features"

// The backend default Ditto Code model (agentjobs.AgentModel) used when the
// user has not selected one. Kept in sync with the backend constant.
const DEFAULT_DITTO_CODE_MODEL = "moonshotai/kimi-k2.7-code"
const MAX_CUSTOM_INSTRUCTIONS = 4000
const DIRECT_CODE_CATALOGS = new Set([
  "gm",
  "openai",
  "anthropic",
  "chutes",
  "engy",
])
const MODEL_REF_SEPARATOR = "::"

function isDittoCodeCompatible(model: LLMModel): boolean {
  if (model.isDisabled) return false
  if (model.supportsTools) return true
  const catalog = model.catalogProvider || ""
  return DIRECT_CODE_CATALOGS.has(catalog)
}

function dittoCodeModelRef(model: LLMModel): string {
  return `${model.catalogProvider || "openrouter"}${MODEL_REF_SEPARATOR}${
    model.name
  }`
}

/**
 * The bare model name behind a stored Ditto Code ref (`catalog::name`), which
 * is what the unified picker's policy stores in `policy.model`.
 */
function dittoCodeModelName(ref: string): string {
  const idx = ref.indexOf(MODEL_REF_SEPARATOR)
  return idx >= 0 ? ref.slice(idx + MODEL_REF_SEPARATOR.length) : ref
}

function isSelectedModel(model: LLMModel, selected: string): boolean {
  if (!selected) return false
  return selected === dittoCodeModelRef(model) || selected === model.name
}

function SettingsGroup(props: { title: string; children: JSX.Element }) {
  return (
    <section>
      <h2 class="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {props.title}
      </h2>
      <Card class="overflow-hidden rounded-lg border bg-card/80 py-0 shadow-sm">
        <CardContent class="px-0">{props.children}</CardContent>
      </Card>
    </section>
  )
}

function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="border-b px-4 py-4 last:border-b-0">
      <div class="flex items-start gap-3">
        <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon class="h-4 w-4" />
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
          <p class="mt-0.5 text-sm text-muted-foreground">
            {props.description}
          </p>
          <div class="mt-3">{props.children}</div>
        </div>
      </div>
    </div>
  )
}

const DittoCodeTabContent: Component = () => {
  const t = useT()
  const dittoCode = useDittoCodeSettings()
  const services = useAllServices()
  const keyStorageQuery = useUserKeyStorage()
  // BYO harnesses (#1962) are gated behind multi_harness. When off, the backend
  // forces every job to Ditto Code, so hide the default-harness picker entirely.
  const featuresQuery = useFeatures()
  const { user } = useAuth()
  const client = useQueryClient()
  const [retainedKeys, setRetainedKeys] =
    createSignal<typeof keyStorageQuery.data>()
  const [multiHarness, setMultiHarness] = createSignal(false)
  let retainedUID = user()?.uid
  createEffect(() => {
    const uid = user()?.uid
    void keyStorageQuery.dataUpdatedAt
    void featuresQuery.dataUpdatedAt
    const denied =
      hasErrorStatus(keyStorageQuery.error, 401) ||
      hasErrorStatus(keyStorageQuery.error, 403) ||
      hasErrorStatus(featuresQuery.error, 401) ||
      hasErrorStatus(featuresQuery.error, 403)
    if (!uid || uid !== retainedUID || denied) {
      setRetainedKeys(undefined)
      setMultiHarness(false)
      setDraftInstructions(null)
    }
    retainedUID = uid
    if (!uid || denied) return
    const keys = client.getQueryData<NonNullable<typeof keyStorageQuery.data>>([
      "keyStorage",
      uid,
    ])
    const flags = client.getQueryData<NonNullable<typeof featuresQuery.data>>([
      "features",
      uid,
    ])
    if (keys !== undefined) setRetainedKeys(() => keys)
    if (flags !== undefined)
      setMultiHarness(flags.features[FLAG_MULTI_HARNESS] === true)
  })
  // Raw provider ids with an enabled key, to gate BYO harness selection
  // (harness.keyProvider is a raw provider id like "claude"/"openai"/"cursor").
  const enabledKeyProviders = createMemo(() => {
    const set = new Set<string>()
    for (const k of retainedKeys()?.keys ?? []) {
      if (k.configured && k.enabled) set.add(k.provider)
    }
    return set
  })
  const selectedModel = createMemo(() => dittoCode.model)
  // The picker is a controlled component over a ModelPolicy; Ditto Code only
  // persists a `catalog::name` ref, so the policy is derived from that ref and
  // the write goes through onSelectModel (which carries the catalog).
  const modelPolicy = createMemo<ModelPolicy>(() => ({
    ...DEFAULT_MODEL_POLICY,
    model: dittoCodeModelName(selectedModel()) || DEFAULT_DITTO_CODE_MODEL,
  }))
  const selectModel = (model: LLMModel) => {
    if (isSelectedModel(model, selectedModel())) return
    dittoCode.save({ model: dittoCodeModelRef(model) })
  }
  const selectedModelLabel = createMemo(() => {
    const selected = selectedModel()
    if (!selected)
      return t(msg("{{model}} (default)"), { model: DEFAULT_DITTO_CODE_MODEL })
    const match = services
      .promptModels()
      .find((model) => isSelectedModel(model, selected))
    if (!match) return selected
    return `${match.catalogLabel || match.catalogProvider || t(msg("Model"))}: ${
      match.displayName
    }`
  })

  // Local draft for the instructions textarea so typing doesn't fire a save on
  // every keystroke; committed on Save.
  const [draftInstructions, setDraftInstructions] = createSignal<string | null>(
    null
  )
  const instructionsValue = () =>
    draftInstructions() ?? dittoCode.customInstructions
  const instructionsDirty = () =>
    draftInstructions() !== null &&
    draftInstructions() !== dittoCode.customInstructions

  return (
    <div class="mx-auto w-full max-w-3xl p-4 md:p-6">
      <div class="flex flex-col gap-5">
        <SettingsGroup title={t(msg("Ditto Code"))}>
          <Show when={multiHarness()}>
            <SettingsSection
              title={t(msg("Default harness"))}
              description={t(
                msg(
                  "Which coding harness runs your agent tasks by default. Ditto Code is included free; Claude Code, Codex, and Cursor run on your own connected account (add the key in API Keys). You can still change the harness on each task's approval card."
                )
              )}
              icon={Terminal}
            >
              <div class="flex flex-col gap-2">
                <For each={HARNESSES}>
                  {(h) => {
                    const connected = () =>
                      h.keyProvider === null ||
                      enabledKeyProviders().has(h.keyProvider)
                    const active = () =>
                      (dittoCode.harness || HARNESS_DITTO_CODE) === h.id
                    return (
                      <div
                        class={cn(
                          "flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors",
                          active()
                            ? "border-primary/50 bg-primary/5"
                            : "bg-background/60"
                        )}
                      >
                        {/* The label area selects the harness (only when the
                          account is connected); an unconnected BYO harness
                          routes the user to configure it instead of being inert. */}
                        <button
                          type="button"
                          disabled={dittoCode.isPending || !connected()}
                          onClick={() =>
                            dittoCode.save({
                              harness: h.id === HARNESS_DITTO_CODE ? "" : h.id,
                            })
                          }
                          class={cn(
                            "flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left",
                            connected() ? "cursor-pointer" : "cursor-default"
                          )}
                        >
                          <div class="min-w-0">
                            <div class="flex items-center gap-2 text-sm font-medium text-foreground">
                              {h.label}
                              <Show when={h.id === HARNESS_DITTO_CODE}>
                                <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  <T>Free</T>
                                </span>
                              </Show>
                            </div>
                            <div class="truncate text-xs text-muted-foreground">
                              {h.description}
                            </div>
                          </div>
                        </button>
                        <Show when={active()}>
                          <Check class="h-4 w-4 shrink-0 text-primary" />
                        </Show>
                        <Show when={h.keyProvider && !connected()}>
                          <div class="flex shrink-0 items-center gap-1.5">
                            <Show when={h.keyDocsUrl}>
                              <a
                                href={h.keyDocsUrl!}
                                target="_blank"
                                rel="noopener noreferrer"
                                class="rounded p-1 text-muted-foreground hover:text-foreground"
                                title={t(msg("Get a {{label}} API key"), {
                                  label: h.label,
                                })}
                                aria-label={t(
                                  msg("Get a {{label}} API key (opens docs)"),
                                  { label: h.label }
                                )}
                              >
                                <ExternalLink class="h-3.5 w-3.5" />
                              </a>
                            </Show>
                            <Button
                              variant="outline"
                              size="sm"
                              class="h-7"
                              onClick={() => {
                                setSettingsSurfaceTab("usage")
                                requestSettings()
                              }}
                            >
                              <KeyRound class="mr-1.5 h-3.5 w-3.5" />
                              <T>Configure</T>
                            </Button>
                          </div>
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </div>
            </SettingsSection>
          </Show>
          <SettingsSection
            title={t(msg("Model"))}
            description={t(
              msg(
                "The model used for your Ditto Code (agent) executions. Only models that support tool calling are shown, since Ditto Code drives a coding agent."
              )
            )}
            icon={Terminal}
          >
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
                <div class="min-w-0">
                  <div class="text-xs text-muted-foreground">
                    <T>Current model</T>
                  </div>
                  <div class="truncate font-mono text-sm text-foreground">
                    {selectedModelLabel()}
                  </div>
                </div>
                <Show when={selectedModel()}>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={dittoCode.isPending}
                    onClick={() => dittoCode.save({ model: "" })}
                  >
                    <RotateCcw class="mr-1.5 h-3.5 w-3.5" />
                    <T>Use default</T>
                  </Button>
                </Show>
              </div>

              {/* The picker owns its Suspense boundary (AGENTS.md): a cold
                  catalog/index read must never blank the Settings surface and
                  drop the instructions draft or harness controls. */}
              <div class="h-[30rem] max-h-[70vh] overflow-hidden rounded-md border border-border">
                <Suspense fallback={<div class="h-full" />}>
                  <ModelPicker
                    variant="full"
                    features={{
                      fusion: false,
                      keys: true,
                      routing: false,
                      reasoning: false,
                    }}
                    filterModel={isDittoCodeCompatible}
                    value={modelPolicy()}
                    onChange={() => {
                      /* model writes go through onSelectModel to keep the catalog prefix */
                    }}
                    onSelectModel={selectModel}
                    isSaving={dittoCode.isPending}
                    idPrefix="ditto-code-model"
                    scrollGuard
                  />
                </Suspense>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            title={t(msg("Custom instructions"))}
            description={t(
              msg(
                "Appended to the Ditto Code agent's system prompt for every execution. Use it to set conventions, preferred tools, or guardrails."
              )
            )}
            icon={Terminal}
          >
            <div class="flex flex-col gap-2">
              <Textarea
                value={instructionsValue()}
                onInput={(e) => setDraftInstructions(e.currentTarget.value)}
                maxLength={MAX_CUSTOM_INSTRUCTIONS}
                rows={6}
                placeholder={t(
                  msg(
                    "e.g. Always write tests. Prefer pnpm over npm. Keep commits small and descriptive."
                  )
                )}
              />
              <div class="flex items-center justify-between">
                <span class="text-xs text-muted-foreground">
                  {instructionsValue().length}/{MAX_CUSTOM_INSTRUCTIONS}
                </span>
                <div class="flex gap-2">
                  <Show when={instructionsDirty()}>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDraftInstructions(null)}
                    >
                      <T>Cancel</T>
                    </Button>
                  </Show>
                  <Button
                    size="sm"
                    disabled={!instructionsDirty() || dittoCode.isPending}
                    onClick={() => {
                      dittoCode.save({
                        customInstructions: instructionsValue(),
                      })
                      setDraftInstructions(null)
                    }}
                  >
                    <Show
                      when={!dittoCode.isPending}
                      fallback={
                        <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      }
                    >
                      <Check class="mr-1.5 h-3.5 w-3.5" />
                    </Show>
                    <T>Save</T>
                  </Button>
                </div>
              </div>
            </div>
          </SettingsSection>
        </SettingsGroup>
      </div>
    </div>
  )
}

export default DittoCodeTabContent
