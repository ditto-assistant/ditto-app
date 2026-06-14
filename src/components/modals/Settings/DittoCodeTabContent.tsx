import { Check, Loader2, RotateCcw, Search, Terminal } from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import type { LLMModel } from "@/api/services"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { useModelsSync } from "@/hooks/useModelsSync"
import { cn } from "@/lib/utils"

// The backend default Ditto Code model (agentjobs.AgentModel) used when the
// user has not selected one. Kept in sync with the backend constant.
const DEFAULT_DITTO_CODE_MODEL = "google/gemini-3.5-flash"
const MAX_CUSTOM_INSTRUCTIONS = 4000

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
  if (inCost === 0 && outCost === 0) return "Free"
  const fmt = (n: number) =>
    n === 0 ? "$0" : n < 0.01 ? "<$0.01" : `$${n.toFixed(n >= 10 ? 0 : 2)}`
  return `${fmt(inCost)}/M in · ${fmt(outCost)}/M out`
}

function ModelRow(props: {
  model: LLMModel
  selected: boolean
  onSelect: () => void
}) {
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
          <span class="truncate text-sm font-medium text-foreground">
            {props.model.displayName}
          </span>
          <Show when={props.selected}>
            <Check class="h-3.5 w-3.5 shrink-0 text-primary" />
          </Show>
        </div>
        <div class="mt-0.5 truncate font-mono text-xs text-muted-foreground">
          {props.model.name}
        </div>
      </div>
      <span class="shrink-0 text-xs text-muted-foreground">
        {priceLabel(props.model)}
      </span>
    </button>
  )
}

const DittoCodeTabContent: Component = () => {
  const dittoCode = useDittoCodeSettings()
  const models = useModelsSync()
  const [search, setSearch] = createSignal("")

  // Only tool-capable models can drive Ditto Code (an OpenHands tool-calling
  // agent). Filter the OpenRouter catalog down to those, then apply search.
  const toolCapableModels = createMemo(() =>
    models.allModels().filter((m) => m.supportsTools)
  )

  const visibleModels = createMemo(() => {
    const q = search().trim().toLowerCase()
    const list = toolCapableModels()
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
        <SettingsGroup title="Ditto Code">
          <SettingsSection
            title="Model"
            description="The model used for your Ditto Code (agent) executions. Only models that support tool calling are shown, since Ditto Code drives a coding agent."
            icon={Terminal}
          >
            <div class="flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
                <div class="min-w-0">
                  <div class="text-xs text-muted-foreground">Current model</div>
                  <div class="truncate font-mono text-sm text-foreground">
                    {selectedModel() || `${DEFAULT_DITTO_CODE_MODEL} (default)`}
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
                    Use default
                  </Button>
                </Show>
              </div>

              <div class="relative">
                <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search()}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                  placeholder="Search tool-capable models…"
                  class="pl-9"
                />
              </div>

              <Show
                when={!models.isLoading()}
                fallback={
                  <div class="flex items-center gap-2 px-1 py-4 text-sm text-muted-foreground">
                    <Loader2 class="h-4 w-4 animate-spin" />
                    Loading models…
                  </div>
                }
              >
                <Show
                  when={visibleModels().length > 0}
                  fallback={
                    <div class="px-1 py-4 text-sm text-muted-foreground">
                      No tool-capable models match your search.
                    </div>
                  }
                >
                  <div class="flex max-h-80 flex-col gap-1.5 overflow-auto pr-1">
                    <For each={visibleModels()}>
                      {(model) => (
                        <ModelRow
                          model={model}
                          selected={selectedModel() === model.name}
                          onSelect={() => dittoCode.save({ model: model.name })}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </Show>
            </div>
          </SettingsSection>

          <SettingsSection
            title="Custom instructions"
            description="Appended to the Ditto Code agent's system prompt for every execution. Use it to set conventions, preferred tools, or guardrails."
            icon={Terminal}
          >
            <div class="flex flex-col gap-2">
              <Textarea
                value={instructionsValue()}
                onInput={(e) => setDraftInstructions(e.currentTarget.value)}
                maxLength={MAX_CUSTOM_INSTRUCTIONS}
                rows={6}
                placeholder="e.g. Always write tests. Prefer pnpm over npm. Keep commits small and descriptive."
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
                      Cancel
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
                    Save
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
