import { createSignal, onCleanup, Show, snapshot } from "solid-js"
import { useCreateRecipe, useRecipeByKey } from "@/hooks/useRecipes"
import { useWorkflowTemplates } from "@/hooks/useWorkflowTemplates"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { PrimaryAction, SecondaryAction } from "./WorkflowActions"

export function starterId(value: unknown) {
  return value === "weekly-meal-plan" ||
    value === "weekly-wins" ||
    value === "follow-up-tracker"
    ? value
    : null
}

// Links identify a curated catalog entry only. Opening a link (including an
// email scanner's visit) never applies a template, runs it or sets a schedule.
export function WorkflowStarter(props: {
  id: string
  personal: boolean
  onOpen: (id: string) => void
  onDismiss: () => void
}) {
  const t = useT()
  const catalog = useWorkflowTemplates(() => props.personal)
  const key = () => `personal-starter:${props.id}`
  const previous = useRecipeByKey(key, () => props.personal, {
    refreshOnOpen: true,
  })
  const checking = () => !previous.isFetchedAfterMount && !previous.isError
  const existing = () => queryData(previous)?.id
  const create = useCreateRecipe()
  const [busy, setBusy] = createSignal(false)
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const meals = () => props.id === "weekly-meal-plan"
  const weekly = () => props.id === "weekly-wins"
  const description = () =>
    meals()
      ? t(
          msg(
            "Get seven dinners and one grocery list grouped by aisle. Ditto uses food preferences you’ve shared or starts with simple meals."
          )
        )
      : weekly()
        ? t(
            msg(
              "Turn the last 7 days of Ditto memories into a draft with what you finished, what’s in progress and where you need help."
            )
          )
        : t(
            msg(
              "Check the last 14 days of Ditto memories for promises you made. Get a private alert if any still look open."
            )
          )
  const offer = () =>
    queryData(catalog)?.templates.find(
      (item) =>
        item.id === starterId(props.id) &&
        item.ready &&
        !item.missing.length &&
        !item.spec.inputSchema.length &&
        item.spec.steps.length > 0
    )
  let saving = false
  async function add() {
    if (disposed || saving || !props.personal || checking()) return
    const saved = existing()
    if (saved) return props.onOpen(saved)
    const template = snapshot(offer())
    if (!template) return
    saving = true
    setBusy(true)
    try {
      const { name, steps, edges } = template.spec
      const text = description()
      const result = await create.mutate({
        name,
        steps,
        edges,
        description: text,
        plan: template.plan && { ...template.plan, cron: "", task: text },
        entry: "starter",
        scheduled: false,
        idempotencyKey: key(),
      })
      if (!disposed && props.personal) props.onOpen(result.id)
    } catch {
      // useCreateRecipe reports the failure and keeps the same key for retry.
    } finally {
      saving = false
      if (!disposed) setBusy(false)
    }
  }

  return (
    <section class="mb-4 space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <h2 class="text-lg font-semibold">
        {meals()
          ? t(msg("Plan my dinners for the week"))
          : weekly()
            ? t(msg("Draft my weekly update"))
            : t(msg("Find my open promises"))}
      </h2>
      <p class="max-w-prose text-sm">{description()}</p>
      <Show
        when={props.personal}
        fallback={
          <p>
            <T>Switch to your personal space to add this workflow.</T>
          </p>
        }
      >
        <Show
          when={existing() || offer()}
          fallback={
            <Show
              when={catalog.isError || catalog.isSuccess}
              fallback={
                <p role="status">
                  <T>Loading workflow…</T>
                </p>
              }
            >
              <p role="status">
                <T>This workflow is unavailable right now.</T>
              </p>
              <SecondaryAction onClick={() => void catalog.refetch()}>
                <T>Try again</T>
              </SecondaryAction>
            </Show>
          }
        >
          <Show when={!existing()}>
            <p class="text-sm text-muted-foreground">
              <T>
                You choose when to run it. Nothing gets sent to anyone else.
              </T>
            </p>
          </Show>
          <PrimaryAction
            disabled={busy() || checking()}
            onClick={() => void add()}
          >
            {checking()
              ? t(msg("Checking…"))
              : busy()
                ? t(msg("Adding…"))
                : existing()
                  ? t(msg("Open my workflow"))
                  : t(msg("Add to my workflows"))}
          </PrimaryAction>
        </Show>
      </Show>
      <SecondaryAction class="ml-2" disabled={busy()} onClick={props.onDismiss}>
        <T>Dismiss</T>
      </SecondaryAction>
    </section>
  )
}
