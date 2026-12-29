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
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { flexiblePlanRestricts } from "@/api/billingResources"
import type { LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { openProviderKeys } from "@/lib/providerKeys"
import { Input } from "@/components/ui/input"
import {
  DITTO_CODE_INSTRUCTION_SCOPE,
  openInstructionScope,
} from "@/lib/settingsDeepLinks"
import {
  SettingsGroup,
  SettingsPage,
} from "@/components/shell/SettingsPrimitives"
import { msg, T, useT } from "@/i18n"
import { useAllServices } from "@/hooks/useAllServices"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { readableModelName } from "@/lib/model-display-names"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogHasOwnKey,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { HARNESS_DITTO_CODE, HARNESSES } from "@/lib/harness"
import { ProviderCatalogTabs } from "../../model-preferences/ProviderCatalogTabs"
import type { JSX } from "@solidjs/web"

// The model the backend runs when the user has not selected one. Keep it equal
// to AgentModel in the backend's pkg/services/agentjobs/config.go.
const DEFAULT_DITTO_CODE_MODEL = "openai/gpt-6.1-sol"
const DIRECT_CODE_CATALOGS = new Set([
  "gm",
  "openai",
  "anthropic",
  "chutes",
  "engy",
  "instant",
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

/** A readable name for a saved model that no loaded catalog row names. */
function savedModelLabel(selected: string): string {
  const [catalog, name] = selected.split(MODEL_REF_SEPARATOR)
  if (!name) return readableModelName(selected)
  const id = PROVIDER_CATALOG_ORDER.find((known) => known === catalog)
  return `${id ? providerCatalogLabel(id) : catalog}: ${readableModelName(name)}`
}

function isSelectedModel(model: LLMModel, selected: string): boolean {
  if (!selected) return false
  return selected === dittoCodeModelRef(model) || selected === model.name
}

function DittoCodeSettingsGroup(props: {
  title: string
  children: JSX.Element
}) {
  return <SettingsGroup title={props.title}>{props.children}</SettingsGroup>
}

function SettingsSection(props: {
  title: string
  description: string
  icon: Component<{ class?: string }>
  children: JSX.Element
}) {
  const Icon = props.icon
  return (
    <div class="settings-row settings-row-expanded">
      <span class="settings-row-icon">
        <Icon class="h-4 w-4" />
      </span>
      <div class="settings-row-content">
        <h3 class="settings-row-title">{props.title}</h3>
        <p class="settings-row-description">{props.description}</p>
        <div class="settings-row-controls">{props.children}</div>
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
        "flex w-full shrink-0 flex-col items-stretch gap-1 rounded-md border px-3 py-2 text-left transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-3",
        props.selected
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "border-border hover:border-border-strong hover:bg-muted/50"
      )}
    >
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <span class="min-w-0 text-sm font-medium text-foreground sm:truncate">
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
        <div class="mt-0.5 truncate font-mono text-xs text-muted-foreground">
          {props.model.catalogLabel ||
            props.model.catalogProvider ||
            t(msg("Model"))}
          : {props.model.name}
        </div>
      </div>
      <span class="shrink-0 self-end text-xs text-muted-foreground sm:self-auto">
        {priceLabel(props.model)}
      </span>
    </button>
  )
}

const DittoCodeTabContent: Component = () => {
  const t = useT()
  const dittoCode = useDittoCodeSettings()
  const services = useAllServices()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const keyStorageQuery = useUserKeyStorage()
  const { user } = useAuth()
  const client = useQueryClient()
  const [retainedKeys, setRetainedKeys] =
    createSignal<typeof keyStorageQuery.data>()
  let retainedUID = user()?.uid
  createEffect(
    () => {
      const uid = user()?.uid
      void keyStorageQuery.dataUpdatedAt
      const denied =
        hasErrorStatus(keyStorageQuery.error, 401) ||
        hasErrorStatus(keyStorageQuery.error, 403)
      const keys = uid
        ? client.getQueryData<NonNullable<typeof keyStorageQuery.data>>([
            "keyStorage",
            uid,
          ])
        : undefined
      return { uid, denied, keys }
    },
    ({ uid, denied, keys }) => {
      if (!uid || uid !== retainedUID || denied) {
        setRetainedKeys(undefined)
        setSearch("")
      }
      retainedUID = uid
      if (!uid || denied) return
      if (keys !== undefined) setRetainedKeys(() => keys)
    }
  )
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

  // Free, Flex and Plus pick only the models their own provider keys run, so
  // the backend sends them an empty catalog when they hold no key. The model
  // lists are the person's own, not a Space's, so this reads their own plan.
  const billing = useResourceBilling()
  const modelAccess = createMemo(() => {
    const plan = billing.snapshot()
    if (!plan) return billing.query.isError ? "unknown" : "checking"
    if (!flexiblePlanRestricts(plan, "manualModels")) return "all"
    const keys = retainedKeys()?.keys
    if (!keys) return keyStorageQuery.isError ? "unknown" : "checking"
    return PROVIDER_CATALOG_ORDER.some((id) =>
      providerCatalogHasOwnKey(keys, id)
    )
      ? "own_keys"
      : "locked"
  })

  createEffect(
    () => ({ q: search().trim(), current: services.promptFilters() }),
    ({ q, current }) => {
      if (current.search === q) return
      services.setPromptFilters({
        ...current,
        search: q,
      })
    }
  )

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

  createEffect(
    () => ({
      valid: catalogOptions().some((option) => option.id === activeCatalog()),
      current: services.promptFilters(),
    }),
    ({ valid, current }) => {
      if (valid) {
        return
      }
      services.setPromptFilters({
        ...current,
        catalogProvider: "openrouter",
        vendor: null,
      })
    }
  )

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
      return t(msg("{{model}} (default)"), {
        model: readableModelName(DEFAULT_DITTO_CODE_MODEL),
      })
    const match = rankedAllModels().find((model) =>
      isSelectedModel(model, selected)
    )
    if (!match) return savedModelLabel(selected)
    return `${match.catalogLabel || match.catalogProvider || t(msg("Model"))}: ${
      match.displayName
    }`
  })

  const emptyListMessage = () => {
    if (search().trim())
      return t(msg("No tool-capable models match your search."))
    const provider = providerCatalogLabel(activeCatalog())
    return modelAccess() === "own_keys"
      ? t(msg("Your provider keys don't run any {{provider}} models."), {
          provider,
        })
      : t(msg("No tool-capable {{provider}} models are available right now."), {
          provider,
        })
  }

  return (
    <SettingsPage>
      <div class="settings-stack">
        <DittoCodeSettingsGroup title={t(msg("Defaults"))}>
          <SettingsSection
            title={t(msg("Default coding agent"))}
            description={t(
              msg(
                "Which coding harness runs your agent tasks by default. Ditto Code is included free; Claude Code, Codex, and Cursor run on your own connected account (add the key in Models › Your model provider keys). You can still change the harness on each task's approval card."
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
                              class="inline-flex h-11 w-11 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                              title={t(msg("Get an API key for {{label}}"), {
                                label: h.label,
                              })}
                              aria-label={t(
                                msg(
                                  "Get an API key for {{label}} (opens docs)"
                                ),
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
                            aria-label={t(msg("Configure {{label}}"), {
                              label: h.label,
                            })}
                            onClick={() =>
                              openProviderKeys(h.keyProvider ?? undefined)
                            }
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
                  <div class="truncate text-sm text-foreground">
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

              <Show
                when={modelAccess() !== "locked"}
                fallback={
                  <div class="flex flex-col items-start gap-3 py-2">
                    <p class="text-sm text-muted-foreground">
                      <T>
                        Picking a model needs Pro or your own provider key. Add
                        a key to pick the models it runs, or upgrade to Pro to
                        pick any model.
                      </T>
                    </p>
                    <div class="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setSettingsSurfaceTab("usage")}
                      >
                        <T>Compare plans</T>
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => openProviderKeys()}
                      >
                        <T>Add a provider key</T>
                      </Button>
                    </div>
                  </div>
                }
              >
                <div class="relative">
                  <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search()}
                    onInput={(e) => setSearch(e.currentTarget.value)}
                    placeholder={t(msg("Search tool-capable models…"))}
                    aria-label={t(msg("Search tool-capable models"))}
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
                  when={
                    visibleModels().length > 0 ||
                    (!services.isLoadingPromptModels() &&
                      modelAccess() !== "checking")
                  }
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
                      <Show
                        when={services.isErrorPromptModels()}
                        fallback={
                          <p class="px-1 py-4 text-sm text-muted-foreground">
                            {emptyListMessage()}
                          </p>
                        }
                      >
                        <div
                          class="flex flex-col items-start gap-2 px-1 py-4"
                          role="alert"
                        >
                          <p class="text-sm text-muted-foreground">
                            <T>
                              Couldn't load models. Check your connection and
                              try again.
                            </T>
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => services.refetchPromptModels()}
                          >
                            <T>Retry</T>
                          </Button>
                        </div>
                      </Show>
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
                              maybeWarnBeforeModelSelect(
                                model,
                                () =>
                                  dittoCode.save({
                                    model: dittoCodeModelRef(model),
                                  }),
                                {
                                  inUse: isSelectedModel(
                                    model,
                                    selectedModel()
                                  ),
                                }
                              )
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
              </Show>
            </div>
          </SettingsSection>

          {/* Ditto Code's instructions are a scope of Instructions & style,
              so there is one place to write instructions (DITTO-2124). The
              saved value is the same preference, so nothing moves. */}
          <SettingsSection
            title={t(msg("Custom instructions"))}
            description={t(
              msg(
                "Ditto Code's instructions are edited with your other instructions, in Instructions & style."
              )
            )}
            icon={Terminal}
          >
            <div class="flex flex-wrap items-center gap-3">
              <Show when={dittoCode.customInstructions}>
                <p class="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                  {dittoCode.customInstructions}
                </p>
              </Show>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  openInstructionScope(DITTO_CODE_INSTRUCTION_SCOPE)
                }
              >
                <T>Edit in Instructions & style</T>
              </Button>
            </div>
          </SettingsSection>
        </DittoCodeSettingsGroup>
      </div>
    </SettingsPage>
  )
}

export default DittoCodeTabContent
