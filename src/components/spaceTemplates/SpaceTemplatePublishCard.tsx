import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import {
  type PublishTemplateInput,
  type PublishTemplateResponse,
  templateSecretFindingCount,
  templateSecretFindingPaths,
  type TemplateSummary,
  type TemplateVisibility,
} from "@/api/spaceTemplates"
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
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  usePublishSpaceTemplate,
  useSpaceTemplates,
  useUnpublishSpaceTemplate,
} from "@/hooks/useSpaceTemplates"
import { msg, T, useT, Var } from "@/i18n"
import { toUserFacingError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { TemplateContents } from "./TemplateContents"

/** The active Space, when the caller manages it. */
export interface ManagedSpace {
  appID: string
  name: string
  /** The owning organization, for an organization's Space. */
  companyId?: string
  companyName?: string
}

type DialogMode = "publish" | "update"

const target = "min-h-11 md:min-h-9"

/**
 * Whether the active Space is offered as a template, and the controls to
 * offer it, publish a new version, or stop offering it.
 */
export function SpaceTemplatePublishCard(props: { space: ManagedSpace }) {
  const t = useT()
  const list = useSpaceTemplates()
  const unpublish = useUnpublishSpaceTemplate()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [mode, setMode] = createSignal<DialogMode | null>(null)
  const headingId = createUniqueId()

  const template = createMemo(() =>
    (queryData(list)?.templates ?? []).find(
      (tpl) => tpl.canManage && tpl.sourceSpace?.appID === props.space.appID
    )
  )
  const live = () => {
    const tpl = template()
    return !!tpl && !tpl.retired && !tpl.sourceArchived
  }

  const confirmStop = (tpl: TemplateSummary) => {
    showConfirmationDialog({
      title: t(msg("Stop offering {{name}}?"), { name: tpl.name }),
      content: t(
        msg(
          "No one can create a Space from it after this. Spaces already made from it stay as they are."
        )
      ),
      confirmLabel: t(msg("Stop offering")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => unpublish.mutate(tpl.id).catch(() => {}),
    })
  }

  return (
    <section
      aria-labelledby={headingId}
      class="space-y-2 rounded-lg border border-border p-3"
      data-testid="space-template-publish"
    >
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <h4 id={headingId} class="text-sm font-semibold text-foreground">
            <T>This Space as a template</T>
          </h4>
          <p
            class="text-sm text-muted-foreground"
            data-testid="space-template-status"
          >
            <Switch
              fallback={
                <Show when={list.isError} fallback={<T>Checking…</T>}>
                  <T>Its template status couldn't load.</T>
                </Show>
              }
            >
              <Match when={list.isSuccess && !template()}>
                <T>Not a template</T>
              </Match>
              <Match when={template()?.sourceArchived}>
                <T>Not offered. Unarchive this Space to offer it again.</T>
              </Match>
              <Match when={template()?.retired && template()}>
                {(tpl) => (
                  <T>
                    No longer offered. The last version was{" "}
                    <Var name="version">{tpl().latestVersion}</Var>.
                  </T>
                )}
              </Match>
              <Match when={template()}>
                {(tpl) => (
                  <Show
                    when={tpl().visibility === "company"}
                    fallback={
                      <T>
                        Template, private, version{" "}
                        <Var name="version">{tpl().latestVersion}</Var>
                      </T>
                    }
                  >
                    <T>
                      Template, shared with{" "}
                      <Var name="org">
                        {tpl().companyName ||
                          props.space.companyName ||
                          t(msg("your organization"))}
                      </Var>
                      , version <Var name="version">{tpl().latestVersion}</Var>
                    </T>
                  </Show>
                )}
              </Match>
            </Switch>
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <Switch>
            <Match when={list.isError && !queryData(list)}>
              <Button
                variant="outline"
                size="sm"
                class={target}
                onClick={() => void list.refetch()}
              >
                <T>Try again</T>
              </Button>
            </Match>
            <Match when={live() && template()}>
              {(tpl) => (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    class={target}
                    onClick={() => setMode("update")}
                  >
                    <T>Update template</T>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    class={cn(target, "text-destructive")}
                    // Not while the publish dialog may be changing the template.
                    disabled={unpublish.isPending || mode() !== null}
                    onClick={() => confirmStop(tpl())}
                  >
                    <T>Stop offering</T>
                  </Button>
                </>
              )}
            </Match>
            <Match when={template()?.retired && !template()?.sourceArchived}>
              <Button
                size="sm"
                class={target}
                onClick={() => setMode("publish")}
              >
                <T>Offer again</T>
              </Button>
            </Match>
            <Match when={list.isSuccess && !template()}>
              <Button
                size="sm"
                class={target}
                onClick={() => setMode("publish")}
              >
                <T>Use as template</T>
              </Button>
            </Match>
          </Switch>
        </div>
      </div>
      {/* Mounted per opening: fresh fields, and a fresh dry run. */}
      <Show when={mode()} keyed>
        {(opened) => (
          <PublishTemplateDialog
            mode={opened}
            space={props.space}
            template={template()}
            onClose={() => setMode(null)}
          />
        )}
      </Show>
    </section>
  )
}

/**
 * Name, description and who can use it, above a dry run of exactly what the
 * template will and will not copy. Nothing is saved until Publish.
 */
export function PublishTemplateDialog(props: {
  mode: DialogMode
  space: ManagedSpace
  template?: TemplateSummary
  onClose: () => void
}) {
  const t = useT()
  const publish = usePublishSpaceTemplate()
  const [name, setName] = createSignal(props.template?.name || props.space.name)
  const [description, setDescription] = createSignal(
    props.template?.description ?? ""
  )
  const canShareWithOrg = () => !!props.space.companyId
  const [visibility, setVisibility] = createSignal<TemplateVisibility>(
    props.template?.visibility === "company" && props.space.companyId
      ? "company"
      : "private"
  )
  const [phase, setPhase] = createSignal<
    "checking" | "ready" | "failed" | "publishing"
  >("checking")
  const [dryRun, setDryRun] = createSignal<PublishTemplateResponse | null>(null)
  const [failure, setFailure] = createSignal<unknown>(null)
  const orgName = () => props.space.companyName || t(msg("your organization"))

  // The inputs the shown dry run checked. Publishing other inputs would act
  // on something the preview did not show, so they need a fresh check first.
  const [checkedFor, setCheckedFor] = createSignal("")
  const inputKey = () => JSON.stringify(input(false))
  const stale = () => phase() === "ready" && checkedFor() !== inputKey()

  const input = (dry: boolean): PublishTemplateInput => {
    const trimmedName = name().trim()
    const trimmedDescription = description().trim()
    return {
      spaceAppId: props.space.appID,
      ...(trimmedName ? { name: trimmedName } : {}),
      description: trimmedDescription,
      visibility: visibility(),
      dryRun: dry,
    }
  }

  const check = async () => {
    setPhase("checking")
    setFailure(null)
    // A failed check must not leave the last check's preview on screen.
    setDryRun(null)
    const key = inputKey()
    try {
      setDryRun(await publish.mutate(input(true)))
      setCheckedFor(key)
      setPhase("ready")
    } catch (error) {
      setFailure(error)
      setPhase("failed")
    }
  }
  onSettled(() => {
    void check()
  })

  const confirm = async () => {
    if (phase() !== "ready" || !name().trim()) return
    if (stale()) {
      await check()
      return
    }
    setPhase("publishing")
    try {
      const res = await publish.mutate(input(false))
      const version = res.version ?? res.preview.version
      if (res.unchanged) {
        toast.info(
          t(
            msg(
              "Nothing changed since version {{version}}, so the template stays as it is."
            ),
            { version }
          )
        )
      } else if (props.mode === "publish") {
        toast.success(
          t(msg("{{name}} is now a template"), {
            name: res.template?.name ?? name().trim(),
          })
        )
      } else {
        toast.success(
          t(msg("Template updated to version {{version}}"), { version })
        )
      }
      props.onClose()
    } catch (error) {
      setFailure(error)
      setPhase("failed")
    }
  }

  const findings = createMemo(() => templateSecretFindingPaths(failure()))
  const moreFindings = () =>
    Math.max(0, templateSecretFindingCount(failure()) - findings().length)
  const failureCopy = createMemo(() => {
    const error = failure()
    return error ? toUserFacingError(error, t) : null
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // Not while publishing: the card would offer Stop offering while the
        // publish could still finish after it.
        if (!open && phase() !== "publishing") props.onClose()
      }}
    >
      <DialogContent
        class="sm:max-w-xl"
        data-testid="space-template-publish-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Show
              when={props.mode === "update"}
              fallback={<T>Use this Space as a template</T>}
            >
              <T>Update the template</T>
            </Show>
          </DialogTitle>
          <DialogDescription>
            <T>
              A template is a copy of this Space as it is now. Later changes
              stay out of it until you update it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <form
          class="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void confirm()
          }}
        >
          <label class="block space-y-1">
            <span class="text-sm font-medium">
              <T>Template name</T>
            </span>
            <Input
              value={name()}
              class="h-11 md:h-9"
              disabled={phase() === "publishing"}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </label>
          <label class="block space-y-1">
            <span class="text-sm font-medium">
              <T>Description</T>
            </span>
            <textarea
              value={description()}
              rows={2}
              disabled={phase() === "publishing"}
              class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
          </label>
          <fieldset class="space-y-1">
            <legend class="text-sm font-medium">
              <T>Who can use it</T>
            </legend>
            <VisibilityOption
              value="private"
              checked={visibility() === "private"}
              disabled={phase() === "publishing"}
              onPick={setVisibility}
              label={t(msg("Private"))}
              hint={t(msg("Only people who manage this Space"))}
            />
            <Show when={canShareWithOrg()}>
              <VisibilityOption
                value="company"
                checked={visibility() === "company"}
                disabled={phase() === "publishing"}
                onPick={setVisibility}
                label={t(msg("Shared with {{org}}"), { org: orgName() })}
                hint={t(msg("Every member of {{org}}"), { org: orgName() })}
              />
            </Show>
          </fieldset>

          <section
            aria-labelledby="space-template-dry-run"
            class="space-y-2 border-t border-border pt-3"
          >
            <h3 id="space-template-dry-run" class="text-sm font-semibold">
              <T>What it copies</T>
            </h3>
            <Switch>
              <Match when={phase() === "checking"}>
                <p class="text-sm text-muted-foreground" role="status">
                  <T>Checking what this template will copy…</T>
                </p>
              </Match>
              <Match when={findings().length > 0}>
                <div
                  class="space-y-1.5 rounded-lg border border-destructive/40 p-3"
                  role="alert"
                  data-testid="space-template-secret-findings"
                >
                  <p class="text-sm font-medium">
                    <T>
                      These places look like they hold a secret, so nothing was
                      published:
                    </T>
                  </p>
                  <ul class="list-disc space-y-0.5 pl-5 font-mono text-xs">
                    <For each={findings()}>{(path) => <li>{path}</li>}</For>
                  </ul>
                  <Show when={moreFindings() > 0}>
                    <p class="text-xs text-muted-foreground">
                      <T>
                        And <Var name="count">{moreFindings()}</Var> more.
                      </T>
                    </p>
                  </Show>
                  <p class="text-xs text-muted-foreground">
                    <T>Remove them from the Space, then check again.</T>
                  </p>
                </div>
              </Match>
              <Match when={phase() === "failed" && failureCopy()}>
                {(copy) => (
                  <div class="space-y-0.5" role="alert">
                    <p class="text-sm font-medium">{copy().title}</p>
                    <p class="text-sm text-muted-foreground">
                      {copy().message}
                    </p>
                    <Show when={copy().referenceId}>
                      {(ref) => (
                        <p class="text-xs text-muted-foreground">
                          {t(msg("Reference: {{ref}}"), { ref: ref() })}
                        </p>
                      )}
                    </Show>
                  </div>
                )}
              </Match>
            </Switch>
            <Show when={phase() !== "checking" ? dryRun() : null}>
              {(res) => (
                <>
                  <Show
                    when={
                      props.mode === "update" && res().unchanged && !stale()
                    }
                  >
                    <p class="text-sm text-muted-foreground" role="status">
                      <T>Nothing changed since the last version.</T>
                    </p>
                  </Show>
                  <div class="max-h-[min(45vh,26rem)] overflow-y-auto pr-1">
                    <TemplateContents
                      preview={res().preview}
                      headingLevel={4}
                    />
                  </div>
                </>
              )}
            </Show>
          </section>

          <DialogFooter class="flex gap-2">
            <Button
              type="button"
              variant="outline"
              class={target}
              disabled={phase() === "publishing"}
              onClick={() => props.onClose()}
            >
              <T>Cancel</T>
            </Button>
            <Show when={phase() === "failed"}>
              <Button
                type="button"
                variant="outline"
                class={target}
                onClick={() => void check()}
              >
                <T>Check again</T>
              </Button>
            </Show>
            <Button
              type="submit"
              class={target}
              disabled={phase() !== "ready" || !name().trim()}
            >
              <Switch fallback={<T>Publish</T>}>
                <Match when={phase() === "publishing"}>
                  <T>Publishing…</T>
                </Match>
                <Match when={stale()}>
                  <T>Check changes</T>
                </Match>
                <Match when={props.mode === "update"}>
                  <T>Publish update</T>
                </Match>
              </Switch>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function VisibilityOption(props: {
  value: TemplateVisibility
  checked: boolean
  disabled: boolean
  label: string
  hint: string
  onPick: (value: TemplateVisibility) => void
}) {
  return (
    <label class="flex min-h-11 cursor-pointer items-start gap-2 rounded-md px-1 py-1.5 hover:bg-muted/40">
      <input
        type="radio"
        name="space-template-visibility"
        class="mt-1"
        value={props.value}
        checked={props.checked}
        disabled={props.disabled}
        onChange={() => props.onPick(props.value)}
      />
      <span class="min-w-0">
        <span class="block text-sm">{props.label}</span>
        <span class="block text-xs text-muted-foreground">{props.hint}</span>
      </span>
    </label>
  )
}
