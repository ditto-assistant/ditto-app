import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js"
import {
  appFolderDraft,
  appFolderFromName,
  type AppTemplate,
  type AppTemplateInstance,
  createAppFromTemplate,
  listAppTemplates,
  validAppFolder,
} from "@/api/appTemplates"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { BrandIcon } from "@/components/shell/Brand"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, T, useT } from "@/i18n"
import { openDeployedAppInNewTab } from "@/lib/deployedAppUrl"
import { notifyError } from "@/lib/errors"
import { isComposingKey } from "@/lib/isComposingKey"
import { hasErrorStatus } from "@/types/errors"

import "./AppTemplateDialog.css"

// Focus moves between the card and folder before Enter may be released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

type Step =
  | { kind: "gallery" }
  | { kind: "configure"; template: AppTemplate }
  | { kind: "creating"; template: AppTemplate }
  | { kind: "done"; template: AppTemplate; app: AppTemplateInstance }

/**
 * New → App from template: pick a ready-made app, name it, choose who can
 * open it, and the backend writes it into this space, gives it a database
 * and publishes it, without a Ditto Code run (DITTO-840).
 */
export default function AppTemplateDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const [templates, setTemplates] = createSignal<AppTemplate[]>()
  const [loadFailed, setLoadFailed] = createSignal(false)
  const [step, setStep] = createSignal<Step>({ kind: "gallery" })
  const [folder, setFolder] = createSignal("")
  const [access, setAccess] = createSignal<"public" | "space">("space")
  const [folderTaken, setFolderTaken] = createSignal(false)

  // Loaded when the dialog opens, in an effect: nothing here can suspend.
  createEffect(
    () => props.open,
    (open) => {
      if (!open) return
      setStep({ kind: "gallery" })
      setLoadFailed(false)
      listAppTemplates()
        .then((list) => setTemplates(list))
        .catch((error: unknown) => {
          console.warn("[app-templates] could not load", error)
          setLoadFailed(true)
        })
    }
  )

  const choose = (template: AppTemplate) => {
    setFolder(template.projectDir)
    setAccess(template.defaultAccess)
    setFolderTaken(false)
    setStep({ kind: "configure", template })
  }

  const create = async (template: AppTemplate) => {
    // undefined is a Space still resolving; "" would be Personal Main, so the
    // app would land in the wrong graph.
    const kg = kgID()
    const projectDir = appFolderFromName(folder())
    if (kg === undefined || !validAppFolder(projectDir)) return
    setFolder(projectDir)
    setStep({ kind: "creating", template })
    try {
      const app = await createAppFromTemplate(template.id, {
        kg,
        projectDir,
        access: access(),
      })
      void client.invalidateQueries({ queryKey: ["agent-artifacts"] })
      void client.invalidateQueries({ queryKey: ["agent-projects"] })
      void client.invalidateQueries({ queryKey: ["library-items"] })
      setStep({ kind: "done", template, app })
    } catch (error) {
      setStep({ kind: "configure", template })
      if (hasErrorStatus(error, 409)) {
        setFolderTaken(true)
        return
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't create the app")),
        where: "app-templates",
      })
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="app-templates portal-scope">
        <Switch>
          <Match when={step().kind === "gallery"}>
            <DialogHeader>
              <DialogTitle>
                {t(msg("Start an app from a template"))}
              </DialogTitle>
              <DialogDescription>
                {t(
                  msg(
                    "A ready-made app, deployed in this space in about a minute. Ditto can change it for you afterwards."
                  )
                )}
              </DialogDescription>
            </DialogHeader>
            <Switch>
              <Match when={loadFailed()}>
                <p role="alert" class="app-templates-note">
                  <T>Couldn't load the templates. Try again in a moment.</T>
                </p>
              </Match>
              <Match when={!templates()}>
                <p role="status" class="app-templates-note">
                  <T>Loading templates…</T>
                </p>
              </Match>
              <Match when={templates()?.length === 0}>
                <p role="status" class="app-templates-note">
                  <T>No app templates are available right now.</T>
                </p>
              </Match>
              <Match when={templates()}>
                {(list) => (
                  <ul class="app-template-grid">
                    <For each={list()}>
                      {(template) => (
                        <li>
                          <button
                            type="button"
                            class="app-template-card"
                            onKeyDown={preventRepeatedEnter}
                            onClick={() => choose(template)}
                          >
                            <span class="app-template-icon" aria-hidden="true">
                              <BrandIcon name="grid" />
                            </span>
                            <span class="app-template-copy">
                              <strong>{template.name}</strong>
                              <Show when={template.category}>
                                <small>{template.category}</small>
                              </Show>
                              <span>{template.tagline}</span>
                            </span>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                )}
              </Match>
            </Switch>
          </Match>

          <Match
            when={(() => {
              const current = step()
              return current.kind === "configure" ? current.template : undefined
            })()}
          >
            {(template) => (
              <form
                class="app-template-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  void create(template())
                }}
              >
                <DialogHeader>
                  <DialogTitle>{template().name}</DialogTitle>
                  <DialogDescription>
                    {template().description}
                  </DialogDescription>
                </DialogHeader>
                <Show when={template().features?.length}>
                  <ul class="app-template-features">
                    <For each={template().features ?? []}>
                      {(feature) => (
                        <li>
                          <BrandIcon name="check" />
                          <span>{feature}</span>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <label class="app-template-field">
                  <span>
                    <T>Project folder</T>
                  </span>
                  <input
                    value={folder()}
                    onKeyDown={preventRepeatedEnter}
                    onInput={(event) => {
                      setFolder(appFolderDraft(event.currentTarget.value))
                      setFolderTaken(false)
                    }}
                    onBlur={() => setFolder(appFolderFromName(folder()))}
                    aria-invalid={
                      !validAppFolder(folder()) || folderTaken()
                        ? "true"
                        : "false"
                    }
                    aria-describedby="app-template-folder-hint"
                    autocomplete="off"
                    spellcheck={false}
                  />
                  <small
                    id="app-template-folder-hint"
                    role={folderTaken() ? "alert" : undefined}
                  >
                    {folderTaken()
                      ? t(
                          msg(
                            "This space already has a project with that name."
                          )
                        )
                      : t(msg("Lowercase letters, numbers, - and _."))}
                  </small>
                </label>
                <fieldset class="app-template-access">
                  <legend>
                    <T>Who can open it</T>
                  </legend>
                  <label>
                    <input
                      type="radio"
                      name="access"
                      checked={access() === "space"}
                      onChange={() => setAccess("space")}
                    />
                    <span>
                      <strong>
                        <T>Members of this space</T>
                      </strong>
                      <small>
                        <T>Recommended for customer data.</T>
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="access"
                      checked={access() === "public"}
                      onChange={() => setAccess("public")}
                    />
                    <span>
                      <strong>
                        <T>Anyone with the link</T>
                      </strong>
                    </span>
                  </label>
                </fieldset>
                <DialogFooter class="gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setStep({ kind: "gallery" })}
                  >
                    {t(msg("Back"))}
                  </Button>
                  <Button
                    type="submit"
                    disabled={kgID() === undefined || !validAppFolder(folder())}
                  >
                    {t(msg("Create app"))}
                  </Button>
                </DialogFooter>
              </form>
            )}
          </Match>

          <Match when={step().kind === "creating"}>
            <div class="app-template-progress" role="status">
              <span class="app-template-spinner" aria-hidden="true" />
              <strong>
                <T>Setting up your app</T>
              </strong>
              <small>
                <T>
                  Adding its files, creating its database and publishing it.
                  This takes about a minute.
                </T>
              </small>
            </div>
          </Match>

          <Match
            when={(() => {
              const current = step()
              return current.kind === "done" ? current : undefined
            })()}
          >
            {(done) => (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {t(msg("{{name}} is ready"), {
                      name: done().template.name,
                    })}
                  </DialogTitle>
                  <DialogDescription>
                    {done().app.access === "space"
                      ? t(
                          msg(
                            "Only members of this space can open it. Its files are in Projects as {{folder}}."
                          ),
                          { folder: done().app.projectDir }
                        )
                      : t(
                          msg(
                            "Anyone with the link can open it. Its files are in Projects as {{folder}}."
                          ),
                          { folder: done().app.projectDir }
                        )}
                  </DialogDescription>
                </DialogHeader>
                <Show when={done().app.accessPending}>
                  <p class="app-templates-note">
                    <T>
                      Ditto is still restricting the app's own address. It is
                      already private when you open it from Ditto.
                    </T>
                  </p>
                </Show>
                <DialogFooter class="gap-2">
                  <Button
                    variant="outline"
                    onClick={() => props.onOpenChange(false)}
                  >
                    {t(msg("Done"))}
                  </Button>
                  <Show when={done().app.serviceUrl}>
                    {(url) => (
                      <Button
                        onClick={() => void openDeployedAppInNewTab(url(), t)}
                      >
                        {t(msg("Open app"))}
                      </Button>
                    )}
                  </Show>
                </DialogFooter>
              </>
            )}
          </Match>
        </Switch>
      </DialogContent>
    </Dialog>
  )
}
