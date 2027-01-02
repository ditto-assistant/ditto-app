import { removesListItem } from "@/lib/doubleClick"
import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import type { User } from "firebase/auth"
import { type SkillFolder, writeSkillFolder } from "@/api/agentSkills"
import { useCachedAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { Button } from "@/components/ui/button"
import { skillFailureText } from "./skillFailure"
import { msg, T, useT, Var } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"

function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

export function SpaceSkills(props: {
  folders: SkillFolder[]
  kg: string
  principal: () => User
  sameScope: () => boolean
  refresh: () => Promise<unknown>
  onEditedFoldersDirtyChange?: (dirty: boolean) => void
  onNewFolderDirtyChange?: (dirty: boolean) => void
}) {
  const t = useT()
  const editedFolders = new Set<SkillFolder>()
  const graphs = useCachedAccessibleKnowledgeGraphs()
  const client = useQueryClient()
  const { requestConfirmation } = useConfirmationDialog()
  const [pending, setPending] = createSignal(false)
  const [notice, setNotice] = createSignal("")
  const [creating, setCreating] = createSignal(false)
  const [files, setFiles] = createSignal<Record<string, string>>({
    "SKILL.md": "",
  })
  const hasDraft = (value: Record<string, string>) =>
    Object.keys(value).length > 1 || !!value["SKILL.md"]?.trim()
  const updateFiles = (next: Record<string, string>) => {
    setFiles(next)
    props.onNewFolderDirtyChange?.(hasDraft(next))
  }
  const uid = untrack(() => props.principal().uid)
  const home = untrack(() => props.kg) || "user_memories_" + uid
  const label = (id: string) =>
    graphs().find((g) => g.kgID === id)?.name ||
    graphs().find((g) => g.kgID === id)?.alias ||
    id
  async function change(
    body: Parameters<typeof writeSkillFolder>[2],
    confirm?: string
  ) {
    if (pending() || !props.sameScope()) return false
    setPending(true)
    setNotice("")
    try {
      if (
        confirm &&
        !(await requestConfirmation({
          title: confirm,
          content:
            body.action === "share"
              ? "Every agent in the selected space can use these files. Future edits apply automatically."
              : "This changes what agents can use on their next request.",
          confirmLabel: "Continue",
          cancelLabel: "Cancel",
          drawerPriority: true,
        }))
      )
        return false
      if (!props.sameScope()) return false
      await writeSkillFolder(props.kg, props.principal(), body)
      if (!props.sameScope()) return false
      setNotice(
        "Saved. All agents in this space will see the change on their next request."
      )
      try {
        await Promise.all([
          client.invalidateQueries({ queryKey: ["threadSkills"] }),
          client.invalidateQueries({ queryKey: ["agentSkills"] }),
        ])
        if (props.sameScope()) await props.refresh()
      } catch {
        if (props.sameScope())
          setNotice("Saved. Reopen Skills to refresh the list.")
      }
      return true
    } catch (e) {
      if (props.sameScope())
        setNotice(
          skillFailureText(
            e,
            body.action === "create"
              ? t(msg("Couldn't create the skill folder."))
              : t(msg("Couldn't update the skill folder.")),
            t
          )
        )
      return false
    } finally {
      setPending(false)
    }
  }
  return (
    <section class="space-y-3 rounded-xl border border-border p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-semibold">
          <T>Space skills</T>
        </h3>
        <Button
          type="button"
          variant="outline"
          disabled={pending()}
          aria-expanded={creating() ? "true" : "false"}
          onKeyDown={preventRepeatedEnter}
          onClick={() => {
            setNotice("")
            setCreating(!creating())
          }}
        >
          {hasDraft(files())
            ? creating()
              ? t(msg("Hide"))
              : t(msg("Resume draft"))
            : creating()
              ? t(msg("Cancel"))
              : t(msg("New skill folder"))}
        </Button>
      </div>
      <p class="text-sm text-muted-foreground">
        <T>
          Every agent here can use these folders. Only the owner can edit them.
          Changes apply to all linked spaces.
        </T>
      </p>
      <Show when={creating()}>
        <FolderFiles pending={pending()} files={files()} update={updateFiles} />
        <Button
          type="button"
          disabled={pending() || !files()["SKILL.md"]?.trim()}
          onClick={async () => {
            if (await change({ action: "create", files: files() })) {
              updateFiles({ "SKILL.md": "" })
              setCreating(false)
            }
          }}
        >
          <T>Create folder</T>
        </Button>
      </Show>
      <For each={props.folders}>
        {(folder) => {
          const [target, setTarget] = createSignal("")
          const [draft, setDraft] = createSignal<{
            revision: number
            files: Record<string, string>
          }>()
          let editButton: HTMLButtonElement | undefined
          let focusMarkdown: (() => void) | undefined
          const reportDirty = (dirty: boolean) => {
            if (dirty) editedFolders.add(folder)
            else editedFolders.delete(folder)
            props.onEditedFoldersDirtyChange?.(editedFolders.size > 0)
          }
          createEffect(() => {
            const next = draft()?.files
            return (
              !!next &&
              (Object.keys(next).length !== Object.keys(folder.files).length ||
                Object.keys(next).some(
                  (name) => next[name] !== folder.files[name]
                ))
            )
          }, reportDirty)
          onCleanup(() => reportDirty(false))
          const own = () => folder.home === home && folder.owner === uid
          const linked = () => folder.home !== home
          const modify = (
            action: "share" | "revoke" | "delete" | "disconnect",
            title: string,
            destination?: string
          ) =>
            change(
              {
                action,
                id: folder.id,
                revision: folder.revision,
                target: destination,
              },
              title
            )
          return (
            <details class="rounded-lg border border-border p-3">
              <summary
                class="cursor-pointer wrap-anywhere text-sm font-medium"
                onKeyDown={preventRepeatedEnter}
              >
                /{folder.skill.name}{" "}
                <span class="text-muted-foreground">
                  {" "}
                  ·{" "}
                  <Show
                    when={folder.owner === uid}
                    fallback={
                      <T>
                        Owner <Var>{folder.owner}</Var>
                      </T>
                    }
                  >
                    <T>Owned by you</T>
                  </Show>{" "}
                  <Show when={linked()}>
                    {" "}
                    ·{" "}
                    <T>
                      From <Var>{label(folder.home)}</Var>
                    </T>
                  </Show>
                </span>
              </summary>
              <div class="mt-3 space-y-3">
                <Show
                  when={draft() && own()}
                  fallback={
                    <For each={Object.keys(folder.files).sort()}>
                      {(name) => (
                        <div class="text-sm">
                          <span class="break-all font-mono">{name}</span>
                          <pre class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-muted p-2 text-xs">
                            {folder.files[name]}
                          </pre>
                        </div>
                      )}
                    </For>
                  }
                >
                  <FolderFiles
                    pending={pending()}
                    files={draft()?.files ?? {}}
                    registerMarkdownFocus={(focus) => {
                      focusMarkdown = focus
                    }}
                    update={(files) => setDraft((d) => d && { ...d, files })}
                  />
                </Show>
                <Show when={own()}>
                  <div class="flex flex-wrap gap-2">
                    <Show
                      when={draft()}
                      fallback={
                        <Button
                          variant="outline"
                          disabled={pending()}
                          ref={(el) => {
                            editButton = el
                          }}
                          onKeyDown={preventRepeatedEnter}
                          onClick={(event) => {
                            setDraft({
                              revision: folder.revision,
                              files: snapshot(folder.files),
                            })
                            if (event.detail === 0) {
                              flush()
                              focusMarkdown?.()
                            }
                          }}
                        >
                          <T>Edit files</T>
                        </Button>
                      }
                    >
                      <Button
                        disabled={pending()}
                        onClick={async () => {
                          const d = draft()
                          if (
                            d &&
                            (await change({
                              action: "edit",
                              id: folder.id,
                              ...d,
                            }))
                          )
                            setDraft(undefined)
                        }}
                      >
                        <T>Save everywhere</T>
                      </Button>
                      <Button
                        variant="outline"
                        disabled={pending()}
                        onClick={(event) => {
                          setNotice("")
                          setDraft(undefined)
                          if (event.detail === 0) {
                            flush()
                            editButton?.focus()
                          }
                        }}
                      >
                        <T>Cancel</T>
                      </Button>
                    </Show>
                    <Button
                      variant="outline"
                      disabled={pending()}
                      onClick={() =>
                        void modify(
                          "delete",
                          "Delete this folder from all spaces?"
                        )
                      }
                    >
                      <T>Delete folder</T>
                    </Button>
                  </div>
                  <For each={folder.targets}>
                    {(id) => (
                      <div class="flex items-center justify-between gap-2">
                        <span class="break-all text-sm">{label(id)}</span>
                        <Button
                          variant="outline"
                          disabled={pending()}
                          onClick={() =>
                            void modify(
                              "revoke",
                              "Stop sharing with " + label(id) + "?",
                              id
                            )
                          }
                        >
                          <T>Stop sharing</T>
                        </Button>
                      </div>
                    )}
                  </For>
                  <div class="flex flex-wrap gap-2">
                    <select
                      class="min-w-0 flex-1 rounded-md border bg-background p-2 text-sm"
                      aria-label="Destination space"
                      value={target()}
                      onChange={(e) => setTarget(e.currentTarget.value)}
                    >
                      <option value="">Choose a space</option>
                      <For
                        each={graphs().filter(
                          (g) =>
                            g.canWrite &&
                            g.kgID !== home &&
                            !folder.targets?.includes(g.kgID)
                        )}
                      >
                        {(g) => (
                          <option value={g.kgID}>{g.name || g.alias}</option>
                        )}
                      </For>
                    </select>
                    <Button
                      disabled={
                        pending() ||
                        !target() ||
                        folder.targets?.includes(target())
                      }
                      onClick={async () => {
                        if (
                          await modify(
                            "share",
                            "Share with " + label(target()) + "?",
                            target()
                          )
                        )
                          setTarget("")
                      }}
                    >
                      <T>Share</T>
                    </Button>
                  </div>
                </Show>
                <Show when={linked()}>
                  <Button
                    variant="outline"
                    disabled={pending()}
                    onClick={() =>
                      void modify(
                        "disconnect",
                        "Disconnect this folder from this space?"
                      )
                    }
                  >
                    <T>Disconnect</T>
                  </Button>
                </Show>
              </div>
            </details>
          )
        }}
      </For>
      <Show when={notice()}>
        <p role="status" class="text-sm">
          {notice()}
        </p>
      </Show>
    </section>
  )
}

function FolderFiles(props: {
  registerMarkdownFocus?: (focus: () => void) => void
  pending: boolean
  files: Record<string, string>
  update: (files: Record<string, string>) => void
}) {
  const t = useT()
  let editor: HTMLDivElement | undefined
  // Edit files and Add file move focus before the activation key is released.
  let addedByKeyboard: string | undefined
  props.registerMarkdownFocus?.(() => {
    addedByKeyboard = "SKILL.md"
    editor
      ?.querySelector<HTMLTextAreaElement>('textarea[aria-label="SKILL.md"]')
      ?.focus()
  })
  const [path, setPath] = createSignal("")
  const errorId = createUniqueId()
  const [checked, setChecked] = createSignal(false)
  const duplicate = () => Object.hasOwn(props.files, path())
  const valid = () =>
    /^[a-zA-Z0-9_+.-]+(?:\/[a-zA-Z0-9_+.-]+)*\.(?:md|txt|csv|json|ya?ml|tsv)$/i.test(
      path()
    ) &&
    !path()
      .split("/")
      .some((part) => part === "." || part === "..") &&
    !duplicate()
  const invalid = () => checked() && !!path() && !valid()
  return (
    <div
      class="space-y-2"
      ref={(el) => {
        editor = el
      }}
    >
      <For each={Object.keys(props.files).sort()}>
        {(name) => (
          <div>
            <label class="block text-sm">
              <span class="font-mono break-all">{name}</span>
              <textarea
                aria-label={name}
                readonly={props.pending}
                rows={5}
                class="mt-1 w-full rounded-md border bg-background p-2 font-mono text-sm"
                value={props.files[name] ?? ""}
                onKeyDown={(event) => {
                  if (addedByKeyboard !== name) return
                  if (!event.repeat) addedByKeyboard = undefined
                  else preventRepeatedEnter(event)
                }}
                onBlur={() => {
                  if (addedByKeyboard === name) addedByKeyboard = undefined
                }}
                onInput={(e) =>
                  props.update({
                    ...props.files,
                    [name]: e.currentTarget.value,
                  })
                }
              />
            </label>
            <Show when={name !== "SKILL.md"}>
              <Button
                ref={removesListItem}
                type="button"
                variant="outline"
                disabled={props.pending}
                aria-label={`${t(msg("Remove file"))} ${name}`}
                onClick={() => {
                  const next = { ...props.files }
                  delete next[name]
                  props.update(next)
                  // Removing the ninth file brings the path input back.
                  flush()
                  editor?.querySelector("input")?.focus()
                }}
              >
                <T>Remove file</T>
              </Button>
            </Show>
          </div>
        )}
      </For>
      <Show when={Object.keys(props.files).length < 9}>
        <p class="text-xs text-muted-foreground">
          <T>
            Link each text file from SKILL.md, for example
            [Style](references/style.md).
          </T>
        </p>
        <div class="flex flex-wrap gap-2">
          <input
            readonly={props.pending}
            aria-label="Reference path"
            aria-invalid={invalid() ? "true" : undefined}
            aria-describedby={invalid() ? errorId : undefined}
            placeholder="references/style.md"
            class="min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
            value={path()}
            maxlength={255}
            onInput={(e) => {
              setChecked(false)
              setPath(e.currentTarget.value.trim())
            }}
            onBlur={() => setChecked(true)}
          />
          <Button
            type="button"
            variant="outline"
            disabled={props.pending || !valid()}
            onClick={(event) => {
              if (!valid()) return
              const name = path()
              addedByKeyboard = event.detail === 0 ? name : undefined
              props.update({ ...props.files, [name]: "" })
              setPath("")
              flush()
              Array.from(editor?.querySelectorAll("textarea") ?? [])
                .find((field) => field.getAttribute("aria-label") === name)
                ?.focus()
            }}
          >
            <T>Add file</T>
          </Button>
        </div>
        <Show when={invalid()}>
          <p id={errorId} role="alert" class="text-sm text-destructive">
            {duplicate()
              ? t(msg("This file already exists. Choose a different path."))
              : t(
                  msg(
                    "Use a relative path without spaces, like references/style.md. Choose a .md, .txt, .csv, .json, .yaml, .yml or .tsv extension."
                  )
                )}
          </p>
        </Show>
      </Show>
    </div>
  )
}
