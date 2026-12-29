import {
  Check,
  KeyRound,
  Search,
  Star,
  Terminal,
} from "@/components/shell/AppIcons"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import type { LLMModel } from "@/api/services"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { BrandIcon } from "@/components/shell/Brand"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { useAllServices } from "@/hooks/useAllServices"
import { useAuth } from "@/hooks/useAuth"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useSavedKeys } from "@/hooks/useKeyStorage"
import { useModelDataPolicyWarning } from "@/hooks/useModelDataPolicyWarning"
import { msg, T, useT } from "@/i18n"
import {
  DEFAULT_DITTO_CODE_MODEL,
  HARNESS_DITTO_CODE,
  HARNESSES,
  harnessNeedsKey,
  harnessOption,
} from "@/lib/harness"
import { openProviderKeys } from "@/lib/providerKeys"
import { codeRuntime, setCodeRuntime } from "./codeModeState"
import type { JSX } from "@solidjs/web"

const MODEL_REF_SEPARATOR = "::"
const MAX_VISIBLE_MODELS = 30
const DIRECT_CODE_CATALOGS = new Set([
  "gm",
  "openai",
  "anthropic",
  "chutes",
  "engy",
  "instant",
])

const HARNESS_LOGOS: Record<string, string> = {
  "claude-code": "claude",
  codex: "codex",
  cursor: "cursor",
  antigravity: "google",
}

const BIASED_MODEL_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /claude-opus-4[.-]8/i.test(n),
  (n) => n.toLowerCase() === "openai/gpt-5.5",
]

const FORCE_RECOMMENDED_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /kimi-k2\.7-code/i.test(n),
]

const DEMOTED_RECOMMENDED_MATCHERS: ((name: string) => boolean)[] = [
  (n) => /gpt-5\.4-mini/i.test(n),
  (n) => /gemini[\w.-]*flash-lite/i.test(n),
  (n) => /kimi-k2\.6/i.test(n),
]

export function isCodeCompatibleModel(model: LLMModel): boolean {
  if (model.isDisabled) return false
  if (model.supportsTools) return true
  return DIRECT_CODE_CATALOGS.has(model.catalogProvider || "")
}

function modelRef(model: LLMModel): string {
  return `${model.catalogProvider || "openrouter"}${MODEL_REF_SEPARATOR}${model.name}`
}

function modelRank(model: LLMModel): number {
  const biasIndex = BIASED_MODEL_MATCHERS.findIndex((match) =>
    match(model.name)
  )
  if (biasIndex >= 0) return biasIndex
  if (DEMOTED_RECOMMENDED_MATCHERS.some((match) => match(model.name))) {
    return 1000
  }
  if (
    FORCE_RECOMMENDED_MATCHERS.some((match) => match(model.name)) ||
    model.recommended
  ) {
    return 100
  }
  return 1000
}

function matchesSelectedModel(model: LLMModel, selected: string): boolean {
  if (!selected) return false
  return selected === modelRef(model) || selected === model.name
}

/**
 * Validates a saved coding model override against the loaded catalog. When the
 * catalog has not finished loading yet (`!catalogComplete` or `models.length === 0`),
 * keeps the saved pick so overrides on later catalog pages are never dropped
 * before pagination finishes; once complete, drops any model that is disabled,
 * removed, or tool-incompatible.
 */
export function resolveUsableCodeModel(
  selected: string | undefined,
  models: readonly LLMModel[],
  catalogComplete = true
): string | undefined {
  const trimmed = selected?.trim()
  if (!trimmed) return undefined
  if (!catalogComplete || models.length === 0) return trimmed
  return models.some(
    (m) => isCodeCompatibleModel(m) && matchesSelectedModel(m, trimmed)
  )
    ? trimmed
    : undefined
}

function shortModelName(
  selected: string,
  models: readonly LLMModel[]
): string | undefined {
  if (!selected) return undefined
  const found = models.find((m) => matchesSelectedModel(m, selected))
  if (found?.displayName) return found.displayName
  const sep = selected.indexOf(MODEL_REF_SEPARATOR)
  const raw =
    sep >= 0 ? selected.slice(sep + MODEL_REF_SEPARATOR.length) : selected
  const slash = raw.lastIndexOf("/")
  return slash >= 0 ? raw.slice(slash + 1) : raw
}

/**
 * Arrow/Home/End keyboard navigation scoped strictly to one `role="listbox"`
 * container so focus cycles only among that listbox's enabled options.
 */
function handleListboxKeyDown(event: KeyboardEvent): void {
  const key = event.key
  if (
    key !== "ArrowDown" &&
    key !== "ArrowUp" &&
    key !== "Home" &&
    key !== "End"
  ) {
    return
  }
  const listbox = event.currentTarget as HTMLElement | null
  if (!listbox) return
  const options = Array.from(
    listbox.querySelectorAll<HTMLButtonElement>(
      "button[role='option']:not(:disabled)"
    )
  )
  if (options.length === 0) return
  event.preventDefault()
  const active = document.activeElement as HTMLButtonElement | null
  const currentIndex = active ? options.indexOf(active) : -1
  let nextIndex = 0
  if (key === "ArrowDown") {
    nextIndex = currentIndex >= 0 ? (currentIndex + 1) % options.length : 0
  } else if (key === "ArrowUp") {
    nextIndex =
      currentIndex >= 0
        ? (currentIndex - 1 + options.length) % options.length
        : options.length - 1
  } else if (key === "Home") {
    nextIndex = 0
  } else if (key === "End") {
    nextIndex = options.length - 1
  }
  options[nextIndex]?.focus()
}

/**
 * Per-task execution harness & coding model chip in the Code tab composer.
 *
 * Mirrors T3 Code's composer runtime selector across web, mobile, and desktop:
 * lets the user switch between Ditto Code (Pi) and connected BYO harnesses
 * (Claude Code, Codex, Cursor, Antigravity) or pick a coding model for the
 * next task without leaving `/code`.
 */
export function CodeComposerHarness(props: {
  triggerClass?: string
  disabled?: boolean
}): JSX.Element {
  const t = useT()
  const { user } = useAuth()
  const uid = () => user()?.uid ?? ""
  const dittoCode = useDittoCodeSettings()
  const savedKeys = useSavedKeys()

  const [open, setOpen] = createSignal(false)
  const sheetId = createUniqueId()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let triggerRef: HTMLButtonElement | undefined

  const enabledKeyProviders = createMemo(() => {
    const set = new Set<string>()
    for (const k of savedKeys() ?? []) {
      if (k.configured && k.enabled) set.add(k.provider)
    }
    return set
  })

  const runtime = () => codeRuntime(uid())
  const defaultHarnessId = () =>
    harnessOption(dittoCode.harness || HARNESS_DITTO_CODE).id
  const effectiveHarnessId = () => {
    const candidate = runtime().harness || defaultHarnessId()
    const option = harnessOption(candidate)
    if (option.keyProvider && !enabledKeyProviders().has(option.keyProvider)) {
      return HARNESS_DITTO_CODE
    }
    return option.id
  }
  const effectiveHarness = () => harnessOption(effectiveHarnessId())
  const isPlatformHarness = () => !harnessNeedsKey(effectiveHarnessId())

  const activeModelValue = () => runtime().model || dittoCode.model || ""
  const activeModelLabel = createMemo(() => {
    if (runtime().model && runtime().modelLabel) return runtime().modelLabel
    return shortModelName(activeModelValue(), [])
  })

  const triggerLabel = createMemo(() => {
    const harness = effectiveHarness()
    if (!isPlatformHarness()) return harness.label
    const model = activeModelLabel()
    return model ? `${harness.label} · ${model}` : harness.label
  })

  const close = () => {
    setOpen(false)
    triggerRef?.focus({ preventScroll: true })
  }

  const harnessLogo = () => HARNESS_LOGOS[effectiveHarnessId()] ?? ""

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        class={props.triggerClass ?? "code-repo-trigger"}
        disabled={props.disabled}
        aria-label={t(msg("Coding agent and model: {{label}}"), {
          label: triggerLabel(),
        })}
        aria-haspopup="dialog"
        aria-expanded={open() ? "true" : "false"}
        aria-controls={open() ? sheetId : undefined}
        title={t(msg("Choose coding agent and model"))}
        data-testid="code-harness-picker"
        data-harness={effectiveHarnessId()}
        data-model={activeModelValue()}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Show
          when={harnessLogo()}
          fallback={
            <Terminal class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          }
        >
          {(logo) => <ConnectorLogo logoKey={logo()} size={14} decorative />}
        </Show>
        <span class="code-repo-trigger-label">{triggerLabel()}</span>
        <BrandIcon name="down" size={12} />
      </button>

      <Show when={open()}>
        <CodeComposerHarnessSheet
          sheetId={sheetId}
          uid={uid()}
          defaultHarnessId={defaultHarnessId()}
          effectiveHarnessId={effectiveHarnessId()}
          isPlatformHarness={isPlatformHarness()}
          defaultModel={dittoCode.model}
          enabledKeyProviders={enabledKeyProviders()}
          onClose={close}
        />
      </Show>
    </>
  )
}

/**
 * Lazy sheet body for `CodeComposerHarness`. Mounting `useAllServices()` only
 * while the picker is open keeps the Code composer deck free of catalog
 * queries and Suspense subscriptions when closed.
 */
function CodeComposerHarnessSheet(props: {
  sheetId: string
  uid: string
  defaultHarnessId: string
  effectiveHarnessId: string
  isPlatformHarness: boolean
  defaultModel: string
  enabledKeyProviders: ReadonlySet<string>
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const services = useAllServices()
  const { maybeWarnBeforeModelSelect } = useModelDataPolicyWarning()
  const [search, setSearch] = createSignal("")
  const titleId = `${props.sheetId}-title`
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let panelRef: HTMLElement | undefined

  const runtime = () => codeRuntime(props.uid)

  const compatibleModels = createMemo(() => {
    const list = services.promptModels().filter(isCodeCompatibleModel)
    // Rank once per catalog entry rather than re-running the provider
    // matchers against reactive model records during every comparison.
    return list
      .map((model) => ({
        model,
        rank: modelRank(model),
        label: model.displayName,
      }))
      .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
      .map(({ model }) => model)
  })

  const filteredModels = createMemo(() => {
    const q = search().trim().toLowerCase()
    const base = compatibleModels()
    if (!q) return base.slice(0, MAX_VISIBLE_MODELS)
    return base
      .filter(
        (m) =>
          m.displayName.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          (m.catalogLabel || m.catalogProvider || "").toLowerCase().includes(q)
      )
      .slice(0, MAX_VISIBLE_MODELS)
  })

  const catalogComplete = createMemo(
    () =>
      !services.isLoadingPromptModels() &&
      !services.hasNextPromptModels() &&
      !services.isFetchingNextPromptModels()
  )
  const usableRuntimeModel = createMemo(() =>
    resolveUsableCodeModel(
      runtime().model,
      services.promptModels(),
      catalogComplete()
    )
  )
  const defaultModelLabel = createMemo(
    () => shortModelName(props.defaultModel, compatibleModels()) ?? "GPT-6 Sol"
  )
  const hasOverride = () => Boolean(runtime().harness || runtime().model)

  const pickHarness = (id: string) => {
    const isDefault = id === props.defaultHarnessId
    setCodeRuntime(props.uid, {
      harness: isDefault ? undefined : id,
      ...(harnessNeedsKey(id)
        ? { model: undefined, modelLabel: undefined }
        : {}),
    })
    if (harnessNeedsKey(id)) props.onClose()
  }

  const pickModel = (ref: string | undefined, label?: string) => {
    const isDefault = !ref || ref === props.defaultModel
    setCodeRuntime(props.uid, {
      model: isDefault ? undefined : ref,
      modelLabel: isDefault ? undefined : label,
    })
    props.onClose()
  }

  const resetDefaults = () => {
    setCodeRuntime(props.uid, {
      harness: undefined,
      model: undefined,
      modelLabel: undefined,
    })
    props.onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) props.onClose()
      }}
    >
      <DialogContent
        hideCloseButton
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          panelRef
            ?.querySelector<HTMLElement>("input, button[role='option']")
            ?.focus({ preventScroll: true })
        }}
        ref={panelRef}
        id={props.sheetId}
        class="code-repo-sheet top-drawer-dialog code-harness-sheet"
        aria-labelledby={titleId}
        tabindex="-1"
      >
        <header class="code-repo-sheet-header">
          <h2 id={titleId}>
            <T>Coding agent &amp; model</T>
          </h2>
          <button
            type="button"
            class="code-repo-sheet-close"
            aria-label={t(msg("Close coding agent selector"))}
            onClick={() => props.onClose()}
          >
            <BrandIcon name="close" size={18} />
          </button>
        </header>

        <div class="code-repo-sheet-body code-harness-sheet-body">
          <div class="code-repo-section" aria-hidden="true">
            <T>Execution harness</T>
          </div>
          <div
            class="code-harness-list"
            role="listbox"
            aria-label={t(msg("Execution harness"))}
            onKeyDown={handleListboxKeyDown}
          >
            <For each={HARNESSES}>
              {(option) => {
                const connected = () =>
                  option.keyProvider === null ||
                  props.enabledKeyProviders.has(option.keyProvider)
                const selected = () => props.effectiveHarnessId === option.id
                const isDefault = () => props.defaultHarnessId === option.id
                const logo = HARNESS_LOGOS[option.id] ?? ""
                return (
                  <div
                    role="group"
                    class={[
                      "code-harness-row",
                      {
                        "is-current": selected(),
                        "is-locked": !connected(),
                      },
                    ]}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected() ? "true" : "false"}
                      disabled={!connected()}
                      class="code-repo-option code-harness-option"
                      data-testid={`code-harness-option-${option.id}`}
                      onClick={() => pickHarness(option.id)}
                    >
                      <span class="code-repo-check" aria-hidden="true">
                        <Show when={selected()}>
                          <Check class="h-3.5 w-3.5" />
                        </Show>
                      </span>
                      <Show
                        when={logo}
                        fallback={
                          <Terminal
                            class="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        }
                      >
                        <ConnectorLogo logoKey={logo} size={15} decorative />
                      </Show>
                      <span class="code-harness-option-text">
                        <span class="code-harness-option-title">
                          {option.label}
                          <Show when={isDefault()}>
                            <span class="code-harness-badge">
                              <T>Default</T>
                            </span>
                          </Show>
                        </span>
                        <span class="code-harness-option-desc">
                          {option.description}
                        </span>
                      </span>
                    </button>
                    <Show when={option.keyProvider && !connected()}>
                      <button
                        type="button"
                        class="code-harness-connect"
                        onClick={() => {
                          props.onClose()
                          openProviderKeys(option.keyProvider ?? undefined)
                        }}
                      >
                        <KeyRound class="h-3 w-3" aria-hidden="true" />
                        <span>
                          <T>Connect</T>
                        </span>
                      </button>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>

          <Show when={props.isPlatformHarness}>
            <div class="code-repo-section" aria-hidden="true">
              <T>Coding model</T>
            </div>
            <div class="code-repo-search">
              <Search class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <input
                type="search"
                value={search()}
                placeholder={t(msg("Search coding models…"))}
                aria-label={t(msg("Search coding models"))}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
            </div>
            <div
              class="code-repo-list code-harness-models"
              role="listbox"
              aria-label={t(msg("Coding model"))}
              onKeyDown={handleListboxKeyDown}
            >
              <button
                type="button"
                role="option"
                aria-selected={!usableRuntimeModel() ? "true" : "false"}
                class={[
                  "code-repo-option",
                  { "is-current": !usableRuntimeModel() },
                ]}
                data-testid="code-model-option-default"
                onClick={() => pickModel(undefined)}
              >
                <span class="code-repo-check" aria-hidden="true">
                  <Show when={!usableRuntimeModel()}>
                    <Check class="h-3.5 w-3.5" />
                  </Show>
                </span>
                <span class="code-repo-option-name">
                  <T>Account default</T>
                </span>
                <span class="code-repo-option-meta">{defaultModelLabel()}</span>
              </button>

              <For each={filteredModels()}>
                {(model) => {
                  const ref = modelRef(model)
                  const selected = () =>
                    Boolean(usableRuntimeModel()) &&
                    matchesSelectedModel(model, usableRuntimeModel()!)
                  const recommended = modelRank(model) < 1000
                  return (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected() ? "true" : "false"}
                      class={["code-repo-option", { "is-current": selected() }]}
                      data-testid="code-model-option"
                      data-model-ref={ref}
                      onClick={() =>
                        maybeWarnBeforeModelSelect(
                          model,
                          () => pickModel(ref, model.displayName),
                          // The account default was allowed where it was chosen.
                          {
                            inUse:
                              selected() ||
                              matchesSelectedModel(
                                model,
                                props.defaultModel || DEFAULT_DITTO_CODE_MODEL
                              ),
                            dittoKeyOnly: true,
                          }
                        )
                      }
                    >
                      <span class="code-repo-check" aria-hidden="true">
                        <Show when={selected()}>
                          <Check class="h-3.5 w-3.5" />
                        </Show>
                      </span>
                      <span class="code-repo-option-name">
                        {model.displayName}
                      </span>
                      <Show when={recommended}>
                        <Star
                          role="img"
                          class="h-3 w-3 shrink-0 code-harness-star"
                          aria-label={t(msg("Recommended"))}
                        />
                      </Show>
                      <span class="code-repo-option-meta">
                        {model.catalogLabel ||
                          model.catalogProvider ||
                          "OpenRouter"}
                      </span>
                    </button>
                  )
                }}
              </For>
            </div>
            <Show when={search().trim() && filteredModels().length === 0}>
              <p class="code-repo-note" role="status">
                <T>No matching coding models.</T>
              </p>
            </Show>
          </Show>

          <footer class="code-harness-footer">
            <button
              type="button"
              class="code-link"
              onClick={() => {
                props.onClose()
                requestSettings("ditto-code")
              }}
            >
              <T>Code settings…</T>
            </button>
            <Show when={hasOverride()}>
              <button
                type="button"
                class="code-link"
                data-testid="code-harness-reset"
                onClick={resetDefaults}
              >
                <T>Reset to default</T>
              </button>
            </Show>
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  )
}
