import {
  ChevronDown,
  CircleAlert,
  Globe,
  LayoutGrid,
  List,
  ListFilter,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  deep,
  For,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { queryData } from "@/lib/queryData"
import { Button } from "@/components/ui/button"
import { manualModelAccess } from "@/api/billingResources"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useAutoModel } from "@/hooks/useAutoModel"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { autoModelId, DEFAULT_AUTO_LEVEL, isAutoModel } from "@/lib/autoModel"
import { isTEECatalogProvider, isTEEModel, isTEEModelId } from "@/lib/tee"
import { ThemedSelect } from "@/components/ui/themed-select"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { BrandIcon } from "@/components/shell/Brand"
import { setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { serviceURL } from "@/lib/previewEnvironment"
import { DirectorySearch } from "@/components/files/DirectorySearch"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useSavedKeys, useUserKeyStorage } from "@/hooks/useKeyStorage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useModelCuration } from "@/hooks/useModelCuration"
import type { LLMModel } from "@/api/services"
import type { FilterValues } from "@/hooks/useAllServices"
import { useAllServices } from "@/hooks/useAllServices"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import { msg, T, useT } from "@/i18n"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  SiAnthropic,
  SiChutes,
  SiEngy,
  SiGM,
  SiGoogleColor,
  SiInstant,
  SiOpenai,
  SiOpenrouter,
} from "@/lib/brand-icons"
import type { ProviderCatalogID } from "@/lib/provider-catalogs"
import {
  PROVIDER_CATALOG_ORDER,
  providerCatalogHasOwnKey,
  providerCatalogLabel,
  userEnabledProviderCatalogs,
} from "@/lib/provider-catalogs"
import { cn } from "@/lib/utils"
import { track } from "@/lib/analytics"
import { AutoModelControl } from "./AutoModelControl"
import { TrajectoryControl } from "./TrajectoryControl"
import { FusionModeControl } from "./FusionModeControl"
import { TeeOnlyModeControl } from "./TeeOnlyModeControl"
import { ModelFilters } from "./ModelFilters"
import { ModelBillingSource } from "./ModelBillingSource"
import { ProviderKeysSection } from "./ProviderKeysSection"
import { providerKeysRevealPending } from "@/lib/providerKeys"
import { harnessSetupFor } from "@/lib/harnessSetupFlow"
import { ModelList } from "./ModelList"
import { SelectedModel } from "./SelectedModel"
import { ModelComparison } from "./ModelComparison"

const catalogIcons: Record<ProviderCatalogID, typeof SiOpenrouter> = {
  openrouter: SiOpenrouter,
  engy: SiEngy,
  instant: SiInstant,
  gm: SiGM,
  chutes: SiChutes,
  openai: SiOpenai,
  anthropic: SiAnthropic,
  "google-ai": SiGoogleColor,
}
const MAX_COLLECTION_AUTO_PAGES = 3

/** @public - Used by Settings modal Models tab */
export const ModelPreferencesModal: Component = () => {
  const activeGraph = useActiveGraphState()
  const billingKGID = () =>
    activeGraph().companyID ? activeGraph().kgID : undefined
  const billing = useResourceBilling(() => activeGraph().companyID)
  const savedKeys = useSavedKeys()
  const modelAccess = () => manualModelAccess(billing.snapshot(), savedKeys())
  const { user, isLoading } = useAuth()
  return (
    <Show
      when={!isLoading()}
      fallback={
        <p class="p-4 min-[701px]:px-8" role="status">
          <T>Loading your account…</T>
        </p>
      }
    >
      <Show
        when={user()}
        fallback={
          <div class="space-y-3 p-4 min-[701px]:px-8" role="status">
            <p>
              <T>Sign in to view your model options.</T>
            </p>
            <Button as="a" href="/login?redirect=%2Fai%2Fmodels">
              <T>Sign in</T>
            </Button>
          </div>
        }
      >
        <Show
          when={activeGraph().ready && billing.snapshot()}
          fallback={
            <div class="space-y-3 p-4 min-[701px]:px-8" role="status">
              <Show
                when={activeGraph().status === "missing"}
                fallback={
                  <Show
                    when={
                      activeGraph().ready &&
                      !billing.query.isPending &&
                      !billing.query.isFetching
                    }
                    fallback={<T>Checking model access…</T>}
                  >
                    <p>
                      <T>Could not check model access. Please try again.</T>
                    </p>
                    <Button
                      variant="outline"
                      onClick={() => void billing.query.refetch()}
                    >
                      <T>Retry</T>
                    </Button>
                  </Show>
                }
              >
                <T>This workspace is unavailable. Choose another workspace.</T>
              </Show>
            </div>
          }
        >
          <Show
            when={modelAccess() !== "auto"}
            fallback={
              <AutoOnlyModelPreferences
                billingKGID={billingKGID()}
                readOnly={() => activeGraph().ready && !activeGraph().canWrite}
                canWrite={() => activeGraph().canWrite}
              />
            }
          >
            <ManualModelPreferences
              billingKGID={billingKGID()}
              readOnly={() => activeGraph().ready && !activeGraph().canWrite}
              canWrite={() =>
                activeGraph().ready &&
                activeGraph().canWrite &&
                billing.snapshot() !== undefined &&
                modelAccess() !== "auto"
              }
              ownKeysOnly={() => modelAccess() === "own_keys"}
            />
          </Show>
        </Show>
      </Show>
    </Show>
  )
}

const AutoOnlyModelPreferences: Component<{
  billingKGID?: string
  readOnly: () => boolean
  canWrite: () => boolean
}> = (props) => {
  const t = useT()
  const auto = useAutoModel(
    () => props.billingKGID,
    () => true
  )
  const modelPrefs = useModelPreferences(
    () => props.billingKGID,
    () => true
  )
  const teeOnly = () => modelPrefs.preferences.teeOnly === true
  const toggleTeeOnly = () => {
    if (!props.canWrite()) return
    track("settings", { action: "update", context: "model" })
    modelPrefs.updatePreferences({ teeOnly: !teeOnly() })
  }
  return (
    <section
      class="space-y-4 p-4 min-[701px]:px-8"
      data-model-preferences="true"
    >
      <Show when={!teeOnly()}>
        <TrajectoryControl disabled={!props.canWrite()} />
      </Show>
      <Show
        when={!auto.isLoading && !auto.isError}
        fallback={
          <Show
            when={auto.isError && !auto.isLoading}
            fallback={
              <p role="status">
                <T>Loading your model preference…</T>
              </p>
            }
          >
            <p role="alert">
              <T>Your model preference could not be loaded.</T>
            </p>
            <Button variant="outline" onClick={() => void auto.refetch()}>
              <T>Retry</T>
            </Button>
          </Show>
        }
      >
        <AutoModelControl
          level={auto.level() ?? DEFAULT_AUTO_LEVEL}
          lockedToAuto
          teeOnly={teeOnly()}
          disabled={!props.canWrite()}
          onChange={(level) => {
            if (props.canWrite()) auto.setLevel(level)
          }}
        />
      </Show>
      <details
        class="rounded-lg border border-border p-3"
        open={teeOnly() || undefined}
      >
        <summary class="cursor-pointer text-sm font-medium text-foreground">
          <T>Advanced</T>
        </summary>
        <div class="mt-3">
          <TeeOnlyModeControl
            enabled={teeOnly()}
            disabled={!props.canWrite()}
            disabledReason={
              props.readOnly()
                ? t(msg("Read-only workspace"))
                : !props.canWrite()
                  ? t(msg("Checking model access…"))
                  : undefined
            }
            onToggle={toggleTeeOnly}
          />
        </div>
      </details>
      <p class="text-sm text-muted-foreground">
        <T>
          Auto chooses the model for you. Add your own provider key to pick its
          models, or upgrade to Pro to pick any model and use Fusion.
        </T>
      </p>
      <Button variant="outline" onClick={() => setSettingsSurfaceTab("usage")}>
        <T>Compare plans</T>
      </Button>
      {/* Adding a key is what unlocks picking models on these plans, so the
          keys must be reachable from the Auto-only view too (DITTO-2127). */}
      <ProviderKeysSection />
    </section>
  )
}

const ManualModelPreferences: Component<{
  billingKGID?: string
  readOnly: () => boolean
  canWrite: () => boolean
  /** Only the models the caller's own keys run; no Fusion. */
  ownKeysOnly: () => boolean
}> = (props) => {
  const t = useT()
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("list")
  const isDesktop = useMediaQuery("(min-width: 1024px)")
  const [filtersOpen, setFiltersOpen] = createSignal(false)
  const [collection, setCollection] = createSignal<
    "all" | "recommended" | "favorites"
  >("all")
  const [comparison, setComparison] = createSignal<LLMModel[]>([])
  const [comparisonOpen, setComparisonOpen] = createSignal(false)
  let comparisonTrigger: HTMLButtonElement | undefined
  let optionsTrigger: HTMLButtonElement | undefined
  let filtersTrigger: HTMLButtonElement | undefined
  // The options panel holds the provider keys, so a request to show them (or
  // a coding task waiting on an execution key) opens it.
  // Only this account and graph's coding-task setup counts.
  const setupAuth = useAuth()
  const setupKgID = useActiveGraphKgID()
  const keysWanted = () =>
    providerKeysRevealPending() ||
    !!harnessSetupFor(setupAuth.user()?.uid, setupKgID())
  const [setupOpen, setSetupOpen] = createSignal(untrack(keysWanted))
  createEffect(keysWanted, (wanted) => {
    if (wanted) setSetupOpen(true)
  })
  const [catalogOpen, setCatalogOpen] = createSignal(false)
  const [keysOpen, setKeysOpen] = createSignal(false)
  const catalogLabelId = createUniqueId()
  const region = useRegionStatus()
  const autoModel = useAutoModel(() => props.billingKGID)
  const modelPrefs = useModelPreferences(() => props.billingKGID)
  const teeOnly = () => modelPrefs.preferences.teeOnly === true
  const setTeeOnly = (next: boolean) => {
    if (!props.canWrite()) return
    track("settings", { action: "update", context: "model" })
    const currentMain = modelPrefs.preferences.mainModel
    const matchedModel = promptModels().find(
      (model) => model.name === currentMain
    )
    const preserveCurrent =
      !next ||
      isAutoModel(currentMain) ||
      (matchedModel ? isTEEModel(matchedModel) : isTEEModelId(currentMain))
    modelPrefs.updatePreferences(
      preserveCurrent
        ? { teeOnly: next }
        : {
            teeOnly: true,
            mainModel: autoModelId(DEFAULT_AUTO_LEVEL),
            reasoningEffort: "",
          }
    )
  }
  const storedFusion = useFusionModels(
    () => props.billingKGID,
    () => props.canWrite() && !props.ownKeysOnly() && !teeOnly()
  )
  // Fusion is Pro (and legacy) only and unavailable in TEE-only mode: an
  // ineligible payer who still has it stored on sees it off, so model clicks
  // pick models instead of toggling Fusion.
  const fusion = {
    ...storedFusion,
    get isPending() {
      return storedFusion.isPending
    },
    enabled: () => !props.ownKeysOnly() && !teeOnly() && storedFusion.enabled(),
  }
  const curation = useModelCuration({ fallbackOnError: false })

  const {
    promptModels,
    filteredPromptModels,
    isLoadingPromptModels,
    isErrorPromptModels,
    refetchPromptModels,
    hasNextPromptModels,
    isFetchingNextPromptModels,
    fetchNextPromptModels,
    filterOptions,
    promptFilters,
    setPromptFilters,
  } = useAllServices({
    openRouterOnly: true,
    fallbackPromptCatalog: true,
    teeOnly,
    enabled: () => !modelPrefs.isLoading && !modelPrefs.isError,
  })
  const keyStorageQuery = useUserKeyStorage()

  const favoriteIds = createMemo(
    () =>
      new Set(curation.isPending ? [] : (curation.data?.starredModelIds ?? []))
  )
  const pickIds = createMemo(
    () =>
      new Set(
        curation.isPending
          ? []
          : (curation.data?.dittoPicks ?? []).map((pick) => pick.modelId)
      )
  )
  const filteredModels = createMemo(() =>
    filteredPromptModels().filter((model) => {
      const id = model.openrouterName || model.name
      return collection() === "favorites"
        ? favoriteIds().has(id)
        : collection() === "recommended"
          ? model.recommended || pickIds().has(id)
          : true
    })
  )
  const filters = promptFilters
  const setFilters = setPromptFilters
  const selectCollection = (value: "all" | "recommended" | "favorites") => {
    setFavoriteLoadError(false)
    setCollection(value)
  }
  const isCompared = (model: LLMModel) =>
    comparison().some(
      (item) =>
        item.name === model.name &&
        item.catalogProvider === model.catalogProvider
    )
  const collectionLoadError = () =>
    collection() !== "all" && curation.isError && !queryData(curation)
  createEffect(
    () => {
      const current = comparison()
      if (current.length === 0) return { current, refreshed: current }
      const loaded = filteredPromptModels()
      const refreshed = current.map((selected) => {
        const match = loaded.find(
          (model) =>
            model.name === selected.name &&
            model.catalogProvider === selected.catalogProvider
        )
        return match ? snapshot(deep(match)) : selected
      })
      return { current, refreshed }
    },
    ({ current, refreshed }) => {
      if (
        refreshed.some(
          (model, index) =>
            JSON.stringify(model) !== JSON.stringify(current[index])
        )
      )
        setComparison(refreshed)
    }
  )
  const toggleCompare = (model: LLMModel) =>
    setComparison((items) =>
      isCompared(model)
        ? items.filter(
            (item) =>
              item.name !== model.name ||
              item.catalogProvider !== model.catalogProvider
          )
        : items.length < 3
          ? [...items, snapshot(model)]
          : items
    )
  // Favorites and picks can live beyond the first page. Bound background scans
  // because a saved ID may belong to another catalog or be excluded by filters.
  const [favoriteLoadError, setFavoriteLoadError] = createSignal(false)
  const [autoScannedPages, setAutoScannedPages] = createSignal(0)
  const missingFavorite = () => {
    const loaded = new Set(
      filteredPromptModels().map((model) => model.openrouterName || model.name)
    )
    return [...favoriteIds()].some((id) => !loaded.has(id))
  }
  const shouldScanCollection = () =>
    autoScannedPages() < MAX_COLLECTION_AUTO_PAGES &&
    (collection() === "recommended" ||
      (collection() === "favorites" &&
        favoriteIds().size > 0 &&
        missingFavorite()))
  const hasMoreCollectionResults = () =>
    hasNextPromptModels() &&
    (collection() !== "favorites" || favoriteIds().size > 0)
  let lastScanRequest = ""
  // The request identity changes with user filters, never with result objects.
  const paginationKey = createMemo(() => {
    const current = filters()
    return JSON.stringify(
      (Object.keys(current) as (keyof FilterValues)[])
        .sort()
        .map((key) => [key, current[key]])
    )
  })

  let lastScanIdentity = ""
  createEffect(
    () => ({
      identity: `${paginationKey()}:${collection()}`,
      count: filteredPromptModels().length,
      collection: collection(),
      favorites: favoriteIds().size,
      missing: missingFavorite(),
      pages: autoScannedPages(),
      error: favoriteLoadError(),
      blocked:
        curation.isPending ||
        curation.isError ||
        isLoadingPromptModels() ||
        isErrorPromptModels() ||
        isFetchingNextPromptModels() ||
        !hasNextPromptModels(),
    }),
    (state) => {
      const changed = lastScanIdentity !== state.identity
      if (changed) {
        lastScanIdentity = state.identity
        lastScanRequest = ""
        setFavoriteLoadError(false)
        setAutoScannedPages(0)
      }
      const pages = changed ? 0 : state.pages
      const shouldScan =
        pages < MAX_COLLECTION_AUTO_PAGES &&
        (state.collection === "recommended" ||
          (state.collection === "favorites" &&
            state.favorites > 0 &&
            state.missing))
      const scanKey = `${state.identity}:${state.count}`
      if (
        !shouldScan ||
        state.blocked ||
        (!changed && state.error) ||
        scanKey === lastScanRequest
      )
        return
      lastScanRequest = scanKey
      setAutoScannedPages(pages + 1)
      void fetchNextPromptModels()
        .then(() => {
          if (
            `${paginationKey()}:${collection()}` === state.identity &&
            lastScanRequest === scanKey &&
            hasNextPromptModels() &&
            filteredPromptModels().length === state.count
          )
            setFavoriteLoadError(true)
        })
        .catch(() => {
          if (`${paginationKey()}:${collection()}` === state.identity)
            setFavoriteLoadError(true)
        })
    }
  )

  // Group models by family for the grid view
  const groupedModels = createMemo(() => {
    const models = filteredModels()
    if (models.length === 0) return {}

    return models.reduce<Record<string, (typeof models)[0][]>>((acc, model) => {
      const key = model.modelFamilyDisplayName || model.provider
      if (!acc[key]) {
        acc[key] = []
      }
      acc[key].push(model)
      return acc
    }, {})
  })

  const catalogOptions = createMemo(() => {
    const keys = keyStorageQuery.isPending
      ? undefined
      : keyStorageQuery.data?.keys
    const enabled = new Set(
      userEnabledProviderCatalogs(keys)
        .filter((status) => status.enabled)
        .map((status) => status.id)
    )
    return PROVIDER_CATALOG_ORDER.filter(
      (id) =>
        enabled.has(id) &&
        (!teeOnly() || isTEECatalogProvider(id)) &&
        (!props.ownKeysOnly() || providerCatalogHasOwnKey(keys, id))
    ).map((id) => ({
      id,
      label: providerCatalogLabel(id),
    }))
  })

  createEffect(
    () => ({ filters: filters(), options: catalogOptions() }),
    ({ filters: current, options }) => {
      const active = current.catalogProvider || "openrouter"
      if (options.some((option) => option.id === active)) return
      const fallback = options[0]?.id ?? "openrouter"
      if (fallback === active) return
      setFilters({ ...current, catalogProvider: fallback, vendor: null })
    }
  )

  createEffect(
    () => ({ enabled: fusion.enabled(), view: viewMode(), filters: filters() }),
    (state) => {
      if (!state.enabled) return
      if (state.view !== "list") setViewMode("list")
      // A blended answer can't promise zero retention, so its filter is hidden and off.
      const otherCatalog = state.filters.catalogProvider !== "openrouter"
      if (!otherCatalog && !state.filters.zdrOnly) return
      setFilters({
        ...state.filters,
        zdrOnly: false,
        catalogProvider: "openrouter",
        vendor: otherCatalog ? null : state.filters.vendor,
      })
    }
  )

  const selectCatalog = (catalogProvider: ProviderCatalogID) => {
    if (fusion.enabled() && catalogProvider !== "openrouter") return
    setFilters({
      ...filters(),
      catalogProvider,
      vendor: null,
    })
  }

  const activeFilterCount = createMemo(() => {
    const current = filters()
    return [
      current.pricing,
      current.speed,
      current.imageSupport,
      current.audioSupport,
      current.zdrOnly,
      current.minContextLength,
      current.inputModality,
      current.vendor,
      current.modelFamily,
      current.capability,
    ].filter(Boolean).length
  })
  const clearedFilters = () =>
    ({
      search: filters().search,
      speed: null,
      pricing: null,
      imageSupport: false,
      audioSupport: false,
      zdrOnly: false,
      minContextLength: null,
      inputModality: null,
      releaseSort: filters().releaseSort,
      catalogProvider: filters().catalogProvider || "openrouter",
      vendor: null,
      modelFamily: null,
      capability: null,
    }) satisfies FilterValues
  const resetFilters = () => setFilters(clearedFilters())

  return (
    <div
      class="flex h-full min-h-0 w-full flex-col overflow-x-hidden overflow-y-auto bg-background text-foreground lg:overflow-hidden"
      data-model-preferences="true"
      data-model-browser="true"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          event.isComposing ||
          !isDesktop() ||
          !filtersOpen() ||
          catalogOpen() ||
          comparisonOpen() ||
          !event.currentTarget.contains(event.target as Node)
        )
          return
        event.preventDefault()
        event.stopPropagation()
        setFiltersOpen(false)
        filtersTrigger?.focus({ preventScroll: true })
      }}
    >
      <section
        class="shrink-0 border-b px-4 py-2 min-[701px]:px-8"
        aria-label={t(msg("Current model setup"))}
      >
        <Show when={props.ownKeysOnly()}>
          <p class="pb-1 text-xs text-muted-foreground">
            <T>
              Showing the models your own provider keys run, free of credits.
              Pro unlocks every model and Fusion.
            </T>
          </p>
        </Show>
        <div class="flex min-w-0 items-center gap-2 lg:flex-1">
          <div class="min-w-0 flex-1">
            <SelectedModel compact manualModelsAllowed={props.canWrite()} />
          </div>
          <Button
            type="button"
            variant="ghost"
            class="h-11 min-w-11 shrink-0 gap-2 rounded-lg px-3"
            ref={(element) => {
              optionsTrigger = element
            }}
            aria-label={t(msg("Model options"))}
            aria-expanded={setupOpen() ? "true" : "false"}
            aria-controls="model-setup-options"
            onClick={() => setSetupOpen(!setupOpen())}
          >
            <SlidersHorizontal class="size-4" aria-hidden="true" />
            {/* Payment, keys and Fusion live behind this button, so it says
                so at every width rather than sharing an unlabeled icon with
                Filters. */}
            <span>
              <T>Options</T>
            </span>
          </Button>
        </div>
        <Show when={!teeOnly()}>
          <TrajectoryControl disabled={!props.canWrite()} />
        </Show>
        <AutoModelControl
          class="mt-2"
          // Fusion answers in place of the chosen model, Auto included.
          level={fusion.enabled() ? undefined : autoModel.level()}
          savedLevel={autoModel.level()}
          teeOnly={teeOnly()}
          disabled={!props.canWrite()}
          onChange={(level) => {
            if (!props.canWrite()) return
            track("settings", { action: "update", context: "model" })
            if (fusion.enabled()) fusion.setEnabled(false)
            autoModel.setLevel(level)
          }}
        />
        <Show when={teeOnly()}>
          <div
            class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground"
            role="status"
            data-testid="tee-only-active-banner"
          >
            <div class="flex min-w-0 items-center gap-2">
              <ShieldCheck
                class="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>
                <T>
                  TEE-only mode is on. Only confidential TEE models are shown,
                  and Auto routes strictly to TEE inference.
                </T>
              </span>
            </div>
            <Show when={props.canWrite()}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-7 shrink-0 px-2 text-xs"
                onClick={() => setTeeOnly(false)}
              >
                <T>Turn off</T>
              </Button>
            </Show>
          </div>
        </Show>
        <div
          id="model-setup-options"
          hidden={!setupOpen()}
          inert={!setupOpen()}
          style={{ display: !setupOpen() ? "none" : undefined }}
          class={[
            "mt-2 flex flex-wrap items-center gap-3 overflow-y-auto border-t pt-3",
            // The provider key editor needs room; the model list yields it
            // only while the keys are open (DITTO-2127).
            keysOpen() ? "max-h-[70dvh]" : "max-h-[36dvh]",
          ]}
        >
          <Show
            when={
              !teeOnly() &&
              (filters().catalogProvider || "openrouter") === "openrouter"
            }
          >
            <FusionModeControl
              disabled={!props.canWrite() || props.ownKeysOnly()}
              disabledReason={
                props.readOnly()
                  ? t(msg("Read-only workspace"))
                  : !props.canWrite()
                    ? t(msg("Checking model access…"))
                    : props.ownKeysOnly()
                      ? t(msg("Fusion requires Pro"))
                      : undefined
              }
              compact
              enabled={fusion.enabled()}
              count={fusion.count()}
              onToggle={() => fusion.setEnabled(!fusion.enabled())}
              class="w-full min-w-0 shrink-0 sm:w-64"
            />
          </Show>
          <TeeOnlyModeControl
            compact
            enabled={teeOnly()}
            disabled={!props.canWrite()}
            disabledReason={
              props.readOnly()
                ? t(msg("Read-only workspace"))
                : !props.canWrite()
                  ? t(msg("Checking model access…"))
                  : undefined
            }
            onToggle={() => setTeeOnly(!teeOnly())}
            class="w-full"
          />
          {/* Ditto Router endpoints are managed in the Developer console;
              this is a plain link out, not a routing control (DITTO-2127). */}
          <Button
            as="a"
            variant="ghost"
            href={serviceURL("platform", "/endpoints")}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex h-11 min-h-11 gap-2 rounded-full"
          >
            <BrandIcon name="connections-settings" size={18} />
            <T>Router endpoints (developer console)</T>
            <BrandIcon name="forward" size={14} />
          </Button>
          <div class="w-full">
            <ModelBillingSource
              compact
              provider={filters().catalogProvider || "openrouter"}
            />
          </div>
          <ProviderKeysSection class="w-full" onOpenChange={setKeysOpen} />
          <label class="model-browser-mobile-view w-full text-sm">
            <span>
              <T>Model view</T>
            </span>
            <ThemedSelect
              aria-label={t(msg("Model view"))}
              class="mt-1 min-h-11"
              value={viewMode()}
              options={
                fusion.enabled()
                  ? [{ value: "list", label: t(msg("List")) }]
                  : [
                      { value: "list", label: t(msg("List")) },
                      { value: "grid", label: t(msg("Cards")) },
                    ]
              }
              onChange={(value) => setViewMode(value)}
            />
          </label>
          <p class="w-full text-sm text-muted-foreground">
            <T>Changes apply to future messages in your chats.</T>
          </p>
        </div>
      </section>
      <div class="model-browser-toolbar flex shrink-0 flex-col gap-2 border-b px-4 py-2 min-[701px]:px-8 lg:flex-row lg:items-center">
        <div class="model-browser-search-controls flex min-w-0 items-center gap-2 lg:flex-1">
          <DirectorySearch
            value={filters().search || ""}
            onInput={(search) => setFilters({ ...filters(), search })}
            placeholder={t(msg("Search models"))}
            class="min-w-0 flex-1"
          />
          <Button
            type="button"
            variant="outline"
            class="model-browser-filter-trigger h-11 shrink-0 gap-2 rounded-lg px-3"
            ref={(element) => {
              filtersTrigger = element
            }}
            aria-label={t(msg("Filters: filter and sort models"))}
            aria-haspopup={!isDesktop() ? "dialog" : undefined}
            aria-expanded={filtersOpen() ? "true" : "false"}
            aria-controls={filtersOpen() ? "model-filter-panel" : undefined}
            onClick={() => {
              setFiltersOpen(!filtersOpen())
              if (!isDesktop()) setSetupOpen(false)
            }}
          >
            <ListFilter class="size-4" aria-hidden="true" />
            <span class="model-browser-filter-label">
              <T>Filters</T>
            </span>
            <Show when={activeFilterCount() > 0}>
              <span class="text-xs tabular-nums">{activeFilterCount()}</span>
            </Show>
          </Button>
        </div>
        <div class="model-browser-catalog-controls flex min-w-0 flex-wrap items-center justify-between gap-2 lg:shrink-0 lg:flex-nowrap">
          <Show when={catalogOptions().length > 0}>
            <DropdownMenu
              modal={false}
              open={catalogOpen()}
              onOpenChange={setCatalogOpen}
              placement="bottom-start"
              fitViewport
            >
              <DropdownMenuTrigger
                aria-label={t(msg("Model catalog"))}
                aria-describedby={catalogLabelId}
                class="model-browser-catalog-trigger flex h-11 min-w-0 max-w-60 items-center gap-2 rounded-lg border border-border bg-background px-3 text-sm font-medium text-foreground hover:bg-accent data-[expanded]:bg-accent"
                title={providerCatalogLabel(
                  filters().catalogProvider || "openrouter"
                )}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !catalogOpen()) return
                  event.preventDefault()
                  event.stopPropagation()
                  setCatalogOpen(false)
                }}
              >
                <Dynamic
                  component={
                    catalogIcons[filters().catalogProvider || "openrouter"]
                  }
                  size={20}
                  class="shrink-0 [&>svg]:!size-5"
                  aria-hidden="true"
                />
                <span class="sr-only">
                  <T>Catalog</T>
                </span>
                <span
                  id={catalogLabelId}
                  class="model-browser-catalog-name truncate"
                >
                  {providerCatalogLabel(
                    filters().catalogProvider || "openrouter"
                  )}
                </span>
                <ChevronDown
                  class="model-browser-catalog-chevron size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                aria-label={t(msg("Model catalog"))}
                class="portal-scope w-64 min-w-0 max-w-[calc(100vw-24px)] rounded-2xl p-1.5"
                gapSize={8}
              >
                <DropdownMenuRadioGroup
                  value={filters().catalogProvider || "openrouter"}
                  onChange={(value) => {
                    const catalog = catalogOptions().find(
                      (option) => option.id === value
                    )
                    if (catalog) selectCatalog(catalog.id)
                  }}
                >
                  <For each={catalogOptions().map((catalog) => catalog.id)}>
                    {(id) => (
                      <DropdownMenuRadioItem
                        value={id}
                        disabled={fusion.enabled() && id !== "openrouter"}
                        aria-label={providerCatalogLabel(id)}
                        aria-describedby={`${catalogLabelId}-${id}-metadata`}
                        textValue={providerCatalogLabel(id)}
                        closeOnSelect
                        class="min-h-11 rounded-xl py-2.5 pr-3 text-sm aria-checked:bg-accent aria-checked:font-medium data-[highlighted]:bg-accent data-[highlighted]:outline-1 data-[highlighted]:outline-border data-[highlighted]:-outline-offset-1"
                      >
                        <Dynamic
                          component={catalogIcons[id]}
                          size={20}
                          class="shrink-0 [&>svg]:!size-5"
                          aria-hidden="true"
                        />
                        <span class="min-w-0 flex-1 truncate">
                          {providerCatalogLabel(id)}
                        </span>
                        <span
                          id={`${catalogLabelId}-${id}-metadata`}
                          class="flex shrink-0 items-center gap-2 text-xs text-muted-foreground"
                        >
                          <Show when={id === "openrouter"}>
                            <span>
                              <T>Default</T>
                            </span>
                          </Show>
                          <Show when={fusion.enabled() && id !== "openrouter"}>
                            <span>
                              <T>Unavailable in Fusion</T>
                            </span>
                          </Show>
                        </span>
                      </DropdownMenuRadioItem>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Show>
          <div class="model-browser-view-controls flex items-center gap-2">
            <div
              class="flex shrink-0 items-center rounded-lg border"
              role="group"
              aria-label={t(msg("Model view"))}
            >
              <button
                type="button"
                class={cn(
                  "flex size-11 items-center justify-center rounded-full text-muted-foreground",
                  viewMode() === "list" && "bg-accent text-foreground"
                )}
                title={t(msg("List view"))}
                aria-label={t(msg("List view"))}
                aria-pressed={viewMode() === "list" ? "true" : "false"}
                onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                onClick={() => setViewMode("list")}
              >
                <List class="size-4" />
              </button>
              <button
                type="button"
                class={cn(
                  "flex size-11 items-center justify-center rounded-full text-muted-foreground disabled:opacity-40",
                  viewMode() === "grid" && "bg-accent text-foreground"
                )}
                title={
                  fusion.enabled()
                    ? t(msg("Cards are unavailable in Fusion"))
                    : t(msg("Card view"))
                }
                aria-label={t(msg("Card view"))}
                aria-pressed={viewMode() === "grid" ? "true" : "false"}
                disabled={fusion.enabled()}
                onPointerDown={() => triggerHaptic(HapticPattern.Light)}
                onClick={() => setViewMode("grid")}
              >
                <LayoutGrid class="size-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="model-browser-collections">
        <div
          role="group"
          aria-label={t(msg("Model collections"))}
          class="flex min-w-0 items-center"
        >
          <button
            type="button"
            aria-pressed={collection() === "all" ? "true" : "false"}
            onClick={() => selectCollection("all")}
          >
            <T>All models</T>
          </button>
          <button
            type="button"
            aria-pressed={collection() === "recommended" ? "true" : "false"}
            onClick={() => selectCollection("recommended")}
          >
            <T>Ditto picks</T>
          </button>
          <button
            type="button"
            aria-pressed={collection() === "favorites" ? "true" : "false"}
            onClick={() => selectCollection("favorites")}
          >
            <T>Favorites</T>
          </button>
        </div>
        <label class="model-browser-sort">
          <span class="sr-only">
            <T>Sort models</T>
          </span>
          <select
            aria-label={t(msg("Sort models"))}
            value={filters().releaseSort}
            onChange={(event) =>
              setFilters({
                ...filters(),
                releaseSort: event.currentTarget
                  .value as FilterValues["releaseSort"],
              })
            }
          >
            <option value="release_desc">{t(msg("Newest first"))}</option>
            <option value="release_asc">{t(msg("Oldest first"))}</option>
          </select>
        </label>
        <Show when={comparison().length > 0}>
          <Button
            ref={(element) => {
              comparisonTrigger = element
            }}
            variant="outline"
            class="h-11 gap-1 rounded-lg"
            onClick={() => setComparisonOpen(true)}
          >
            <T>Compare</T> ({comparison().length}/3)
          </Button>
          <Button
            variant="ghost"
            class="h-11 rounded-lg"
            onClick={() => setComparison([])}
          >
            <T>Clear comparison</T>
          </Button>
        </Show>
      </div>
      <Show when={activeFilterCount() > 0 || collection() !== "all"}>
        <div
          class="flex shrink-0 flex-wrap items-center gap-x-3 px-4 py-1 text-sm text-muted-foreground min-[701px]:px-8"
          role="status"
        >
          <span>
            {filteredModels().length} <T>matching variants loaded</T>
            <Show when={hasMoreCollectionResults()}>
              {" "}
              · <T>More available</T>
            </Show>
          </span>
          <Show when={activeFilterCount() > 0}>
            <button
              type="button"
              class="min-h-11 underline underline-offset-4"
              onClick={resetFilters}
            >
              <T>Clear filters</T> ({activeFilterCount()})
            </button>
          </Show>
          <Show when={favoriteLoadError()}>
            <button
              type="button"
              class="min-h-11 underline"
              onClick={() => {
                lastScanRequest = ""
                setAutoScannedPages(0)
                setFavoriteLoadError(false)
              }}
            >
              <T>Retry loading models</T>
            </button>
          </Show>
          <Show
            when={
              collection() !== "all" &&
              hasMoreCollectionResults() &&
              !shouldScanCollection() &&
              (collection() === "recommended" || favoriteIds().size > 0)
            }
          >
            <button
              type="button"
              class="min-h-11 underline underline-offset-4"
              disabled={isFetchingNextPromptModels()}
              onClick={() => void fetchNextPromptModels()}
            >
              <T>Load more collection results</T>
            </button>
          </Show>
        </div>
      </Show>
      <Show when={region.regionNotice}>
        <div class="shrink-0 border-b px-4 py-2 min-[701px]:px-8" role="status">
          <p class="flex items-center gap-2 text-xs text-muted-foreground">
            <Globe class="size-4 shrink-0" aria-hidden="true" />
            {region.regionNotice}
          </p>
        </div>
      </Show>
      <div class="flex min-h-64 flex-1 shrink-0 flex-col lg:min-h-0 lg:shrink lg:flex-row">
        <Show when={filtersOpen() && isDesktop()}>
          <aside
            id="model-filter-panel"
            aria-label={t(msg("Model filters"))}
            class="flex min-h-0 w-56 shrink-0 flex-col overflow-hidden border-r bg-muted/15"
          >
            <div class="flex shrink-0 items-center justify-between gap-1 px-4 pt-3">
              <h2 class="whitespace-nowrap text-sm font-semibold">
                <T>Filter models</T>
              </h2>
              <Button
                type="button"
                variant="ghost"
                class="h-11 min-w-11 shrink-0 rounded-full px-2 text-xs"
                aria-label={t(msg("Reset filters"))}
                onClick={resetFilters}
              >
                <T>Reset</T>
              </Button>
            </div>
            <ModelFilters
              activeFilters={filters()}
              setActiveFilters={setFilters}
              filterType="prompt"
              groupedModels={groupedModels()}
              filterOptions={filterOptions()}
              orientation="vertical"
              hideRetention={fusion.enabled()}
            />
          </aside>
        </Show>
        {/* Reserve a usable list viewport on phones; the filter panel can
            shrink and scroll when the setup controls need more room. */}
        <div class="relative min-h-32 min-w-0 flex-1 lg:min-h-0">
          <Show
            when={!isErrorPromptModels() && !collectionLoadError()}
            fallback={
              <div
                class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center"
                role="alert"
              >
                <CircleAlert class="size-6 text-muted-foreground" />
                <p class="text-sm text-muted-foreground">
                  {collection() !== "all" && curation.isError
                    ? t(msg("Couldn't load your model collections. Try again."))
                    : t(
                        msg(
                          "Couldn't load models. Check your connection and try again."
                        )
                      )}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    refetchPromptModels()
                    if (collection() !== "all") void curation.refetch()
                  }}
                >
                  <RefreshCw class="mr-1.5 size-4" />
                  <T>Retry</T>
                </Button>
              </div>
            }
          >
            <ModelList
              canWrite={props.canWrite()}
              billingKGID={props.billingKGID}
              models={filteredModels()}
              activeTab="main"
              groupedModels={groupedModels()}
              viewMode={viewMode()}
              isCatalogLoading={
                isLoadingPromptModels() ||
                (collection() !== "all" && curation.isPending) ||
                (shouldScanCollection() &&
                  hasNextPromptModels() &&
                  !filteredModels().length &&
                  !favoriteLoadError())
              }
              hasMore={hasMoreCollectionResults()}
              isFetchingMore={isFetchingNextPromptModels()}
              onLoadMore={fetchNextPromptModels}
              paginationKey={`${paginationKey()}:${collection()}`}
              fusionEnabled={fusion.enabled()}
              isInFusion={(model) =>
                fusion.isModelInFusion(model.openrouterName || model.name)
              }
              onToggleFusionModel={(model) =>
                fusion.toggleModel(model.openrouterName || model.name)
              }
              onToggleCompare={toggleCompare}
              isCompared={isCompared}
              comparisonFull={comparison().length >= 3}
              onResetFilters={() => {
                selectCollection("all")
                setFilters({ ...clearedFilters(), search: "" })
              }}
            />
          </Show>
        </div>
      </div>
      <Dialog
        open={filtersOpen() && !isDesktop()}
        onOpenChange={setFiltersOpen}
      >
        <DialogContent
          id={!isDesktop() ? "model-filter-panel" : undefined}
          class="model-filter-sheet"
          hideCloseButton
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(filtersTrigger)
          }}
        >
          <header class="flex shrink-0 items-center justify-between gap-3 border-b px-6 py-3">
            <DialogTitle>
              <T>Filter and sort models</T>
            </DialogTitle>
            <DialogClose
              class="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              aria-label={t(msg("Close model filters"))}
            >
              <X class="size-5" aria-hidden="true" />
            </DialogClose>
          </header>
          <DialogDescription class="sr-only">
            <T>
              Choose filters, then show the matching models. Your choices apply
              as you change them.
            </T>
          </DialogDescription>
          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <label class="block px-6 pt-4 text-sm">
              <span>
                <T>Sort models</T>
              </span>
              <ThemedSelect
                aria-label={t(msg("Sort models"))}
                class="mt-1 min-h-11"
                value={filters().releaseSort}
                options={[
                  { value: "release_desc", label: t(msg("Newest first")) },
                  { value: "release_asc", label: t(msg("Oldest first")) },
                ]}
                onChange={(value) =>
                  setFilters({ ...filters(), releaseSort: value })
                }
              />
            </label>
            <ModelFilters
              activeFilters={filters()}
              setActiveFilters={setFilters}
              filterType="prompt"
              groupedModels={groupedModels()}
              filterOptions={filterOptions()}
              orientation="panel"
              hideRetention={fusion.enabled()}
            />
          </div>
          <footer class="flex shrink-0 items-center justify-between gap-3 border-t px-6 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
            <Button variant="ghost" class="min-h-11" onClick={resetFilters}>
              <T>Reset filters</T>
            </Button>
            <Button class="min-h-11" onClick={() => setFiltersOpen(false)}>
              <T>Show models</T>
            </Button>
          </footer>
        </DialogContent>
      </Dialog>
      <ModelComparison
        models={comparison()}
        open={comparisonOpen()}
        onOpenChange={setComparisonOpen}
        onRemove={toggleCompare}
        fusionEnabled={fusion.enabled()}
        returnFocusTo={comparison().length ? comparisonTrigger : optionsTrigger}
      />
    </div>
  )
}

export default ModelPreferencesModal
