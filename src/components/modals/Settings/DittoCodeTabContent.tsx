import { useQueryClient } from "@tanstack/solid-query"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import {
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  RotateCcw,
  Search,
  Star,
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
} from "solid-js"
import type { LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { msg, T, useT } from "@/i18n"
import { useAllServices } from "@/hooks/useAllServices"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { HARNESS_DITTO_CODE, HARNESSES } from "@/lib/harness"
import { useFeatures } from "@/hooks/useFeatures"
import { FLAG_MULTI_HARNESS } from "@/api/features"
import { ProviderCatalogTabs } from "../../model-preferences/ProviderCatalogTabs"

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

// Ditto's top picks for Ditto Code, biased to the very top of the list in this
// order. Matched against the model's OpenRouter id (LLMModel.name). The Opus
// matcher tolerates the `-` / `.` separator variants of the 4.8 slug.
const BIASED_MODEL_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /claude-opus-4[.-]8/i.test(n), // Opus 4.8
  (n) => n.toLowerCase() === "openai/gpt-5.5", // GPT-5.5
]

// Models we promote into the Ditto Code recommended tier even if the catalog
// doesn't flag them as recommended — strong coding models for the agent.
const FORCE_RECOMMENDED_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /kimi-k2\.7-code/i.test(n), // Kimi K2.7 Code
]

// Catalog-recommended models we intentionally keep OUT of the Ditto Code
// recommended tier (lightweight chat models, or superseded by a better pick).
const DEMOTED_RECOMMENDED_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /gpt-5\.4-mini/i.test(n), // GPT-5.4 mini
  (n) => /gemini[\w.-]*flash-lite/i.test(n), // Gemini Flash Lite
  (n) => /kimi-k2\.6/i.test(n), // Kimi K2.6 — superseded by K2.7 Code
]

// Rank a model for the picker: biased picks first (in BIASED order), then
// recommended models (catalog-recommended or force-promoted, minus the demoted
// ones), then everything else. Lower = higher up.
function modelRank(model: LLMModel): number {
  const biasIndex = BIASED_MODEL_MATCHERS.findIndex((match) =>
    match(model.name)
  )
  if (biasIndex >= 0) return biasIndex
  if (DEMOTED_RECOMMENDED_MATCHERS.some((match) => match(model.name))) {
    return 1000
  }
  const forced = FORCE_RECOMMENDED_MATCHERS.some((match) => match(model.name))
  if (forced || model.recommended) return 100
  return 1000
}

function isRecommendedPick(model: LLMModel): boolean {
  return modelRank(model) < 1000
}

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

function modelCatalog(model: LLMModel): ProviderCatalogID {
  return (model.catalogProvider || "openrouter") as ProviderCatalogID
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

function priceLabel(model: LLMModel) {
  const inCost = model.costPerMillionInputTokens
  const outCost = model.costPerMillionOutputTokens
  if (model.modelFlavor === "Free") return "Free"
  if (model.hasCatalogPricing !== true && inCost === 0 && outCost === 0) {
    return ""
  }
  const fmt = (n: number) =>
    n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(n >= 10 ? 0 : 2)}`
  return `${fmt(inCost)}/M in · ${fmt(outCost)}/M out`
}

function ModelRow(props: {
  model: LLMModel
  selected: boolean
  onSelect: () => void
}) {
  const t = useT()
  return (
    <button
      type="button"
      onClick={props.onSelect}
      class={cn(
        "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors",
        props.selected
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "border-border hover:border-border-strong hover:bg-muted/50"
      )}
    >
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span
            class="min-w-0 break-words text-sm font-medium text-foreground"
            title={props.model.displayName}
          >
            {props.model.displayName}
          </span>
          <Show when={isRecommendedPick(props.model)}>
            <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
              <Star class="h-2.5 w-2.5" />
              <T>Recommended</T>
            </span>
          </Show>
          <Show when={props.selected}>
            <Check class="h-3.5 w-3.5 shrink-0 text-primary" />
          </Show>
        </div>
        <div
          class="mt-0.5 break-all font-mono text-xs text-muted-foreground"
          title={`${props.model.catalogLabel || props.model.catalogProvider || t(msg("Model"))}: ${props.model.name}`}
        >
          {props.model.catalogLabel ||
            props.model.catalogProvider ||
            t(msg("Model"))}
          : {props.model.name}
        </div>
      </div>
      <span class="shrink-0 text-xs text-muted-foreground">
        {priceLabel(props.model)}
      </span>
    </button>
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
      setSearch("")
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
  const [search, setSearch] = createSignal("")

  createEffect(() => {
    const q = search().trim()
    const current = services.promptFilters()
    if (current.search === q) return
    services.setPromptFilters({
      ...current,
      search: q,
    })
  })

  const catalogOptions = createMemo(() => {
    const counts = new Map<ProviderCatalogID, number>()
    for (const model of services.promptModels()) {
      if (!isDittoCodeCompatible(model)) continue
      const catalog = modelCatalog(model)
      counts.set(catalog, (counts.get(catalog) ?? 0) + 1)
    }
    const keys = retainedKeys()?.keys
    const enabled = new Set(
      userEnabledProviderCatalogs(keys)
        .filter((status) => status.enabled)
        .map((status) => status.id)
    )
    return PROVIDER_CATALOG_ORDER.filter((id) => enabled.has(id)).map((id) => ({
      id,
      label: providerCatalogLabel(id),
      count: counts.get(id),
    }))
  })

  const activeCatalog = createMemo(
    () => services.promptFilters().catalogProvider || "openrouter"
  )

  createEffect(() => {
    if (catalogOptions().some((option) => option.id === activeCatalog())) {
      return
    }
    const current = services.promptFilters()
    services.setPromptFilters({
      ...current,
      catalogProvider: "openrouter",
      vendor: null,
    })
  })

  const selectCatalog = (catalogProvider: ProviderCatalogID) => {
    const current = services.promptFilters()
    services.setPromptFilters({
      ...current,
      catalogProvider,
      vendor: null,
    })
  }

  // Only tool-capable models can drive Ditto Code (an OpenHands tool-calling
  // agent). Direct provider catalogs can be less explicit about tool metadata,
  // so direct BYOK chat models stay visible and the backend routes them through
  // their native provider config.
  const rankModels = (models: LLMModel[]) =>
    models
      .map((model, index) => ({ model, index, rank: modelRank(model) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.model)

  const rankedAllModels = createMemo(() =>
    rankModels(services.promptModels().filter(isDittoCodeCompatible))
  )

  const rankedModels = createMemo(() => {
    const list = services.filteredPromptModels().filter(isDittoCodeCompatible)
    return rankModels(list)
  })

  const visibleModels = createMemo(() => {
    const q = search().trim().toLowerCase()
    const list = rankedModels()
    if (!q) return list.slice(0, 60)
    return list
      .filter(
        (m) =>
          m.displayName.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
      )
      .slice(0, 60)
  })

  const selectedModel = createMemo(() => dittoCode.model)
  const selectedModelLabel = createMemo(() => {
    const selected = selectedModel()
    if (!selected)
      return t(msg("{{model}} (default)"), { model: DEFAULT_DITTO_CODE_MODEL })
    const match = rankedAllModels().find((model) =>
      isSelectedModel(model, selected)
    )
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
                  <div
                    class="break-all font-mono text-sm text-foreground"
                    title={selectedModelLabel()}
                  >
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

              <div class="relative">
                <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search()}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                  placeholder={t(msg("Search tool-capable models…"))}
                  class="pl-9"
                />
              </div>

              <Show when={catalogOptions().length > 0}>
                <ProviderCatalogTabs
                  options={catalogOptions()}
                  activeCatalog={activeCatalog()}
                  onSelect={selectCatalog}
                  defaultCatalog="openrouter"
                />
              </Show>

              <Show
                when={!services.isLoadingPromptModels()}
                fallback={
                  <div class="flex items-center gap-2 px-1 py-4 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    <T>Loading models…</T>
                  </div>
                }
              >
                <Show
                  when={visibleModels().length > 0}
                  fallback={
                    <div class="px-1 py-4 text-sm text-muted-foreground">
                      <T>No tool-capable models match your search.</T>
                    </div>
                  }
                >
                  <div
                    class="flex max-h-80 flex-col gap-1.5 overflow-auto pr-1"
                    data-scroll-reset-guard
                  >
                    <For each={visibleModels()}>
                      {(model) => (
                        <ModelRow
                          model={model}
                          selected={isSelectedModel(model, selectedModel())}
                          onSelect={() =>
                            dittoCode.save({ model: dittoCodeModelRef(model) })
                          }
                        />
                      )}
                    </For>
                    <Show when={services.hasNextPromptModels()}>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={services.isFetchingNextPromptModels()}
                        onClick={() => services.fetchNextPromptModels()}
                      >
                        <Show
                          when={!services.isFetchingNextPromptModels()}
                          fallback={
                            <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          }
                        >
                          <T>Load more models</T>
                        </Show>
                      </Button>
                    </Show>
                  </div>
                </Show>
              </Show>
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
