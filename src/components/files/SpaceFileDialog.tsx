import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import {
  type AgentArtifact,
  copySpaceFile,
  listAgentArtifactsPage,
  renameAgentArtifact,
} from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  useAccessibleKnowledgeGraphs,
  useCachedAccessibleKnowledgeGraphs,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { rereadArtifactLists } from "@/hooks/useAgentArtifacts"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { createCopyFeedback } from "@/lib/createCopyFeedback"
import { isConnectionError } from "@/lib/errors"
import { fileFolder } from "@/lib/filePreferences"
import { FILE_GONE, isFileGone } from "@/lib/goneFile"
import { toast } from "@/lib/toast"
import { getErrorCode, hasErrorStatus } from "@/types/errors"
import { focusRowOrBeside, followRow } from "./fileRowFocus"
import {
  copiedFile,
  copyFieldValue,
  fileFolderPath,
  filePathProblem,
  freeCopyNumber,
  movedFile,
  moveFieldValue,
  nameExtension,
  spaceFileLink,
} from "./spaceFileActions"

export default function SpaceFileDialog(props: {
  file: AgentArtifact
  action: "copy" | "move"
  /** Folders offered when moving; "" is the top level. */
  folders?: readonly string[]
  /** The row's menu button, which asked for the dialog. */
  trigger?: () => HTMLElement | undefined
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const graphs = useAccessibleKnowledgeGraphs()
  // The query's own data waits on a refetch, which offline never answers: the
  // Space stayed blank and "Create copy" disabled.
  const cachedGraphs = useCachedAccessibleKnowledgeGraphs()
  const graph = useActiveGraphState()
  const client = useQueryClient()
  // Freeze the file, scope and revision the person saw when opening the dialog.
  const file = snapshot(props.file)
  const { id, agentId, revision, title, path, kgId } = file
  const source = graph().kgID
  const uid = user()?.uid
  const copying = props.action === "copy"
  const initial = copying ? copyFieldValue(file, 1) : moveFieldValue(file)
  const [nextPath, setNextPath] = createSignal(initial)
  const [destination, setDestination] = createSignal(source)
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [resultLink, setResultLink] = createSignal("")
  const [resultName, setResultName] = createSignal("")
  const [resultTitle, setResultTitle] = createSignal("")
  const [edited, setEdited] = createSignal(false)
  // Which copy the field offers: 1 is "… copy", 2 is "… copy 2".
  const [copyNumber, setCopyNumber] = createSignal(1)
  // Frozen, so a list refresh can't change the choices under an open menu.
  const folders = [
    ...new Set(["", fileFolder(file), ...untrack(() => props.folders ?? [])]),
  ].sort((left, right) => left.localeCompare(right))
  const nextFolder = () => fileFolder({ path: nextPath() })
  const pickFolder = (folder: string) => {
    const name = nextPath().slice(fileFolderPath(nextPath()).length)
    setEdited(true)
    setNextPath(folder ? `${folder}/${name}` : name)
    setError("")
  }
  const linkCopy = createCopyFeedback()
  const hintId = createUniqueId()
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const choices = createMemo(() =>
    cachedGraphs().filter(
      (g) =>
        g.canWrite &&
        g.canRead &&
        (g.isMain || (!!g.kgID && !!g.alias?.trim() && g.alias !== "main"))
    )
  )
  const target = () =>
    choices().find((g) => (g.isMain ? "" : g.kgID) === destination())
  const current = () =>
    !disposed &&
    uid &&
    user()?.uid === uid &&
    graph().ready &&
    graph().kgID === source &&
    (kgId === undefined || kgId === source) &&
    props.file.id === id
  const firstCopy = (kg: string) => (kg === source ? 1 : 0)
  const offerCopy = (number: number) => {
    setCopyNumber(number)
    setNextPath(copyFieldValue(file, number))
  }
  // Copies always go to the destination's main agent, so only its files count.
  const isPathTaken = async (kg: string, candidate: string) =>
    (
      await listAgentArtifactsPage("main", {
        kg,
        path: candidate,
        compact: true,
        pageSize: 1,
      })
    ).items.length > 0
  const offerFreeName = async (kg: string) => {
    try {
      const number = await freeCopyNumber(file, firstCopy(kg), (candidate) =>
        isPathTaken(kg, candidate)
      )
      if (disposed || edited() || destination() !== kg) return
      offerCopy(number)
      flush()
    } catch {
      // The first name stays. The server still refuses it if it is taken.
    }
  }
  let freeName = copying ? offerFreeName(source) : Promise.resolve()
  createEffect(
    () => !!current(),
    (valid) => {
      if (!valid) props.onClose()
    }
  )
  const next = () =>
    copying
      ? copiedFile(file, nextPath(), copyNumber())
      : movedFile(file, nextPath())
  // The typed value is checked too: its extension may be the one people see.
  const nameProblem = () =>
    filePathProblem(nextPath(), nextPath()) ??
    filePathProblem(next().path, path)
  const validName = () => nameProblem() === null
  const problemText = (): string => {
    switch (nameProblem()) {
      case "empty":
        return t(msg("Enter a file name."))
      case "ends-with-slash":
        return t(msg("Remove the last /, or add a file name after it."))
      case "starts-with-slash":
        return t(msg("Remove the / at the start."))
      case "empty-folder":
        return t(msg("Remove the extra /. Every folder needs a name."))
      case "dots":
        return t(msg("A folder or file can’t be named “.” or “..”."))
      case "backslash":
        return t(msg("Use / between folders, not \\."))
      case "outer-space":
        return t(msg("Remove the space at the start or end."))
      case "extension": {
        const extension = nameExtension(path)
        return extension
          ? t(
              msg("End the name with {{extension}}, or leave the ending out."),
              { extension }
            )
          : t(msg("Leave {{extension}} out of the name."), {
              extension: nameExtension(nextPath()),
            })
      }
      default:
        return ""
    }
  }
  const nameTaken = () =>
    copying && destination() === source && next().path === path
  const allowed = () =>
    current() &&
    !busy() &&
    !resultLink() &&
    (copying ? !!target() : graph().canWrite) &&
    validName() &&
    (copying ? !nameTaken() : next().path !== path || next().title !== title)

  const failureText = (failure: unknown): string => {
    if (getErrorCode(failure) === "artifact_path_taken")
      return t(
        msg(
          "A file with this name already exists. Choose another name and try again."
        )
      )
    if (hasErrorStatus(failure, 409))
      return t(
        msg(
          "The file changed or that path is already taken. Refresh the Library or choose a different name."
        )
      )
    if (isConnectionError(failure))
      return copying
        ? t(msg("Couldn't copy the file. Check your connection and try again."))
        : t(msg("Couldn't move the file. Check your connection and try again."))
    return t(
      msg(
        "Could not save this file. Check the path and your Space access, then try again."
      )
    )
  }

  const submit = async () => {
    if (!uid || !allowed()) return
    const alias = target()?.alias || "main"
    const name = target()?.isMain ? t(msg("Personal Space")) : alias
    const dest = destination()
    setError("")
    setBusy(true)
    try {
      // A quick press still gets the free name, not the one shown first.
      if (!edited()) await freeName
      if (!current()) return
      const { path: newPath, title: newTitle } = next()
      const saved = copying
        ? await copySpaceFile(
            {
              agentId,
              artifactId: id,
              source: source || "main",
              destination: dest || "main",
              revision,
              path: newPath,
              title: newTitle,
            },
            uid
          )
        : await renameAgentArtifact(
            {
              agentId,
              artifactId: id,
              kg: source,
              path: newPath,
              title: newTitle,
              baseRevision: revision,
            },
            uid
          )
      if (user()?.uid !== uid) return
      void client.invalidateQueries({ queryKey: ["agent-artifacts"] })
      if (!copying)
        void client.invalidateQueries({
          queryKey: ["agent-artifact", agentId, id],
        })
      if (!current()) return
      if (copying) {
        setResultName(name)
        setResultTitle(newTitle)
        setResultLink(spaceFileLink(alias, saved))
      } else {
        toast.success(
          fileFolderPath(newPath) === fileFolderPath(path)
            ? t(msg("File renamed"))
            : t(msg("File moved"))
        )
        // The row leaves the list when it no longer matches the open folder.
        followRow(focusRowOrBeside(props.trigger?.()))
        props.onClose()
      }
    } catch (e) {
      if (isFileGone(e)) {
        rereadArtifactLists(client)
        if (!current()) return
        // The row leaves the list and takes this dialog with it, so the
        // message is a toast.
        toast.error(
          dest === source
            ? t(FILE_GONE)
            : t(
                msg(
                  "This file was deleted, or you no longer have access to it or to the chosen Space."
                )
              )
        )
        followRow(focusRowOrBeside(props.trigger?.()))
        props.onClose()
        return
      }
      if (current()) setError(failureText(e))
    } finally {
      if (!disposed) setBusy(false)
    }
  }

  return (
    <Dialog
      open={!!current()}
      returnFocusTo={props.trigger}
      onOpenChange={(open) => {
        if (!open && !busy()) props.onClose()
      }}
    >
      <DialogContent
        class="max-h-[90dvh] overflow-y-auto max-w-md"
        data-testid="space-file-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {copying ? t(msg("Copy file")) : t(msg("Move to folder"))}
          </DialogTitle>
          <DialogDescription class="break-words">
            <Show when={resultTitle()} fallback={title || path}>
              {resultTitle()}
            </Show>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={!resultLink()}
          fallback={
            <>
              <p class="text-sm break-words">
                {t(msg("Saved in {{space}}"), { space: resultName() })}
              </p>
              <Show when={linkCopy.outcome() === "failed"}>
                <p role="alert" class="text-sm text-destructive">
                  {t(msg("Could not copy the link"))}
                </p>
              </Show>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => void linkCopy.copy(resultLink())}
                >
                  <span aria-live="polite">
                    {linkCopy.copied() ? t(msg("Copied")) : t(msg("Copy link"))}
                  </span>
                </Button>
                <Button
                  onClick={() =>
                    window.open(resultLink(), "_blank", "noopener,noreferrer")
                  }
                >
                  {t(msg("Open copy"))}
                </Button>
              </DialogFooter>
            </>
          }
        >
          <form
            class="grid min-w-0 gap-4"
            onSubmit={(ev) => {
              ev.preventDefault()
              void submit()
            }}
          >
            <Show when={copying}>
              <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                {t(msg("Destination Space"))}
                <select
                  class="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base"
                  disabled={busy() || graphs.isPending}
                  value={destination()}
                  onChange={(event) => {
                    const kg = event.currentTarget.value
                    setDestination(kg)
                    setError("")
                    if (edited()) return
                    offerCopy(firstCopy(kg))
                    freeName = offerFreeName(kg)
                  }}
                >
                  <Show when={!target()}>
                    <option disabled value={destination()}>
                      {graphs.isPending
                        ? t(msg("Loading Spaces…"))
                        : t(msg("Choose a writable Space"))}
                    </option>
                  </Show>
                  <For each={choices()}>
                    {(g) => (
                      <option
                        value={g.isMain ? "" : g.kgID}
                        selected={destination() === (g.isMain ? "" : g.kgID)}
                      >
                        {g.isMain ? t(msg("Personal Space")) : g.alias}
                      </option>
                    )}
                  </For>
                </select>
              </label>
              <Show when={graphs.isError}>
                <p role="alert">{t(msg("Could not load your Spaces."))}</p>
              </Show>
            </Show>
            <Show when={!copying}>
              <label class="grid min-w-0 gap-1.5 text-sm font-medium">
                {t(msg("Folder"))}
                <select
                  class="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base"
                  disabled={busy()}
                  value={nextFolder()}
                  onChange={(event) => pickFolder(event.currentTarget.value)}
                >
                  <Show when={!folders.includes(nextFolder())}>
                    <option value={nextFolder()} selected>
                      {t(msg("New folder: {{name}}"), { name: nextFolder() })}
                    </option>
                  </Show>
                  <For each={folders}>
                    {(folder) => (
                      <option value={folder} selected={nextFolder() === folder}>
                        {folder || t(msg("Top level"))}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
            <label class="grid min-w-0 gap-1.5 text-sm font-medium">
              {t(msg("Folder and file name"))}
              <Input
                value={nextPath()}
                disabled={busy()}
                onInput={(e) => {
                  setEdited(true)
                  setNextPath(e.currentTarget.value)
                  setError("")
                }}
                aria-invalid={validName() && !nameTaken() ? "false" : "true"}
                aria-describedby={hintId}
              />
            </label>
            <p id={hintId} class="text-sm text-muted-foreground">
              {validName()
                ? copying
                  ? nameTaken()
                    ? t(
                        msg(
                          "The original already has this name. Choose a different name or folder."
                        )
                      )
                    : t(
                        msg(
                          "Anyone with access to the destination can read this separate copy. The original and its share links stay where they are."
                        )
                      )
                  : t(
                      msg(
                        "Use / between folders. This moves the file within the current Space and keeps its links."
                      )
                    )
                : problemText()}
            </p>
            <Show when={error()}>
              <p role="alert" class="text-sm text-destructive">
                {error()}
              </p>
            </Show>
            <DialogFooter>
              <Button
                variant="outline"
                type="button"
                disabled={busy()}
                onClick={props.onClose}
              >
                {t(msg("Cancel"))}
              </Button>
              <Button type="submit" disabled={!allowed()}>
                {busy()
                  ? t(msg("Saving…"))
                  : copying
                    ? t(msg("Create copy"))
                    : t(msg("Move file"))}
              </Button>
            </DialogFooter>
          </form>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
