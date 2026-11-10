import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { SpawnResult, TemplateSummary } from "@/api/spaceTemplates"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { setActiveGraphAlias } from "@/hooks/activeGraphParam"
import { useCompanies } from "@/hooks/useCompanies"
import { requestSettings } from "@/hooks/useHomeScreen"
import {
  useSpaceTemplate,
  useSpawnSpaceTemplate,
} from "@/hooks/useSpaceTemplates"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"
import { requirementNames, TemplateContents } from "./TemplateContents"

/** "Yours", or "Shared with Omni Aura" for an organization's template. */
export function templateAudience(
  template: Pick<TemplateSummary, "visibility" | "companyName">,
  t: ReturnType<typeof useT>
): string {
  return template.visibility === "company"
    ? t(msg("Shared with {{org}}"), {
        org: template.companyName || t(msg("your organization")),
      })
    : t(msg("Yours"))
}

const fieldLabel = "text-sm font-medium text-foreground"
const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9"

/**
 * Preview a template and create a Space from it. The preview is the exact
 * version the create will use, so what the dialog lists is what you get.
 * After creating, it switches into the new Space and says what is left to
 * do: connect your own accounts, and turn on the paused schedules.
 */
export function SpaceTemplateDialog(props: {
  templateId: string | null
  onClose: () => void
}) {
  const t = useT()
  const id = () => props.templateId ?? ""
  const preview = useSpaceTemplate(id)
  const companies = useCompanies()
  // Runs for every created Space, also one made by the error toast's "Try
  // again", so the dialog always switches into it and shows what is next.
  const spawner = useSpawnSpaceTemplate({
    onSpawned: (created) => {
      // A create that finishes after the dialog moved to another template
      // (or closed) is not this dialog's to show or switch into.
      if (created.template.id !== id()) return
      const alias = spawner.aliasFor(created.space)
      runAfterSurfaceLeave(() => setActiveGraphAlias(alias))
      toast.success(
        t(msg("Created {{name}} from a template"), { name: created.space.name })
      )
      setResult(created)
    },
  })

  const [name, setName] = createSignal("")
  const [nameTouched, setNameTouched] = createSignal(false)
  const [companyId, setCompanyId] = createSignal("")
  const [result, setResult] = createSignal<SpawnResult | null>(null)
  // From Create until the result view (or the failure): the spawn's success
  // handling refreshes Space lists before it shows the result, and a second
  // click in that window must not start another create.
  const [submitting, setSubmitting] = createSignal(false)

  // A fresh dialog is a fresh request: new inputs, new Idempotency-Key.
  createEffect(id, () => {
    setName("")
    setNameTouched(false)
    setCompanyId("")
    setResult(null)
    setSubmitting(false)
    spawner.startOver()
  })

  const data = () => queryData(preview)
  const effectiveName = () =>
    nameTouched() ? name() : (data()?.space.name ?? "")
  // Organizations the caller can add a Space to (owner or admin).
  const managedOrgs = createMemo(() =>
    (queryData(companies)?.companies ?? []).filter(
      (c) => c.kind === "company" && (c.role === "owner" || c.role === "admin")
    )
  )

  const canCreate = () =>
    !!data()?.template.spawnable &&
    effectiveName().trim().length > 0 &&
    !spawner.isPending &&
    !submitting()

  const create = async () => {
    const p = data()
    if (!p || !canCreate()) return
    setSubmitting(true)
    try {
      // Success is handled by onSpawned above.
      await spawner.spawn({
        templateId: p.template.id,
        name: effectiveName(),
        companyId: companyId() || undefined,
        // The version on screen, even if it is republished meanwhile.
        version: p.version,
      })
    } catch {
      // useSpawnSpaceTemplate has shown the failure, with Try again.
    } finally {
      setSubmitting(false)
    }
  }

  const openSettings = (tab: "apps" | "workflows") => {
    props.onClose()
    requestSettings(tab)
  }

  return (
    <Dialog
      open={props.templateId !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <DialogContent class="sm:max-w-xl" data-testid="space-template-dialog">
        <Show
          when={result()}
          fallback={
            <>
              <DialogHeader>
                <DialogTitle>
                  {data()?.template.name ?? t(msg("Template"))}
                </DialogTitle>
                <Show when={data()}>
                  {(p) => (
                    <DialogDescription>
                      {templateAudience(p().template, t)} ·{" "}
                      <T>
                        Version <Var name="version">{p().version}</Var>
                      </T>
                    </DialogDescription>
                  )}
                </Show>
              </DialogHeader>

              <Show
                when={data()}
                fallback={
                  <Show
                    when={preview.isError}
                    fallback={
                      <p class="text-sm text-muted-foreground" role="status">
                        <T>Loading what this template contains…</T>
                      </p>
                    }
                  >
                    <div class="space-y-2" role="alert">
                      <p class="text-sm text-muted-foreground">
                        <T>This template couldn't load.</T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11 md:min-h-9"
                        onClick={() => void preview.refetch()}
                      >
                        <T>Try again</T>
                      </Button>
                    </div>
                  </Show>
                }
              >
                {(p) => (
                  <>
                    <div class="max-h-[min(55vh,30rem)] overflow-y-auto pr-1">
                      <TemplateContents preview={p()} />
                    </div>
                    <form
                      class="space-y-3 border-t border-border pt-3"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void create()
                      }}
                    >
                      <label class="block space-y-1">
                        <span class={fieldLabel}>
                          <T>New Space name</T>
                        </span>
                        <Input
                          value={effectiveName()}
                          class="h-11 md:h-9"
                          disabled={spawner.isPending}
                          onInput={(e) => {
                            setNameTouched(true)
                            setName(e.currentTarget.value)
                          }}
                        />
                      </label>
                      <Show when={managedOrgs().length > 0}>
                        <label class="block space-y-1">
                          <span class={fieldLabel}>
                            <T>Create in</T>
                          </span>
                          <select
                            class={selectClass}
                            value={companyId()}
                            disabled={spawner.isPending}
                            onChange={(e) =>
                              setCompanyId(e.currentTarget.value)
                            }
                          >
                            <option value="">{t(msg("Personal"))}</option>
                            <For each={managedOrgs()} keyed={(c) => c.id}>
                              {(company) => (
                                <option value={company().id}>
                                  {company().name}
                                </option>
                              )}
                            </For>
                          </select>
                        </label>
                      </Show>
                      <Show when={!p().template.spawnable}>
                        <p class="text-sm text-muted-foreground" role="status">
                          <T>This template isn't available to use right now.</T>
                        </p>
                      </Show>
                      <DialogFooter class="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          class="min-h-11 md:min-h-9"
                          onClick={() => props.onClose()}
                        >
                          <T>Cancel</T>
                        </Button>
                        <Button
                          type="submit"
                          class="min-h-11 md:min-h-9"
                          disabled={!canCreate()}
                        >
                          {spawner.isPending ? (
                            <T>Creating…</T>
                          ) : (
                            <T>Create Space</T>
                          )}
                        </Button>
                      </DialogFooter>
                    </form>
                  </>
                )}
              </Show>
            </>
          }
        >
          {(created) => (
            <>
              <DialogHeader>
                <DialogTitle>
                  <T>
                    You're in <Var name="name">{created().space.name}</Var>
                  </T>
                </DialogTitle>
                <Show when={created().replayed}>
                  <DialogDescription>
                    <T>
                      Your earlier request already created this Space, so no
                      second copy was made.
                    </T>
                  </DialogDescription>
                </Show>
              </DialogHeader>
              <section
                aria-labelledby="space-template-next-steps"
                class="space-y-3"
                data-testid="space-template-next-steps"
              >
                <h3
                  id="space-template-next-steps"
                  class="text-sm font-semibold"
                >
                  <T>Next steps</T>
                </h3>
                <ul class="space-y-3">
                  <Show when={created().connectorRequirements.length > 0}>
                    <li class="space-y-1.5">
                      <p class="text-sm">
                        <T>
                          Connect your own account for{" "}
                          <Var name="apps">
                            {requirementNames(
                              created().connectorRequirements
                            ).join(", ")}
                          </Var>
                          .
                        </T>
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11 md:min-h-9"
                        onClick={() => openSettings("apps")}
                      >
                        <T>Open Connectors</T>
                      </Button>
                    </li>
                  </Show>
                  <Show when={created().created.schedules.length > 0}>
                    <li class="space-y-1.5">
                      <p class="text-sm">
                        {created().created.schedules.length === 1
                          ? t(
                              msg(
                                "1 schedule is paused. Turn it on in Workflows when you're ready."
                              )
                            )
                          : t(
                              msg(
                                "{{n}} schedules are paused. Turn them on in Workflows when you're ready."
                              ),
                              { n: created().created.schedules.length }
                            )}
                      </p>
                      <Button
                        variant="outline"
                        class="min-h-11 md:min-h-9"
                        onClick={() => openSettings("workflows")}
                      >
                        <T>Open Workflows</T>
                      </Button>
                    </li>
                  </Show>
                  <Show
                    when={
                      created().connectorRequirements.length === 0 &&
                      created().created.schedules.length === 0
                    }
                  >
                    <li class="text-sm text-muted-foreground">
                      <T>Nothing else to set up. Start a chat in it.</T>
                    </li>
                  </Show>
                </ul>
              </section>
              <DialogFooter>
                <Button
                  class="min-h-11 md:min-h-9"
                  onClick={() => props.onClose()}
                >
                  <T>Done</T>
                </Button>
              </DialogFooter>
            </>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  )
}
