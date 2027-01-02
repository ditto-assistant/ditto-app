import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  flush,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { createStore, snapshot } from "solid-js"
import {
  type AgentSkill,
  AgentSkillsSchema,
  agentSkillsUrl,
  type AgentSkillsView,
  getAgentSkills,
  importAgentSkill,
  saveAgentSkills,
} from "@/api/agentSkills"
import { mergeAgentSkills } from "./mergeAgentSkills"
import { appKey, findRequiredApps, isAppSlug } from "./requiredApps"
import { skillFailureText, SkillNotice } from "./skillFailure"
import { SpaceSkills } from "./SpaceSkills"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { abortable } from "@/lib/abortable"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { downloadSkill, isSkillName } from "@/lib/skillMarkdown"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

const APPS_LOOKUP_TIMEOUT_MS = 10_000
const REQUEST_TIMEOUT_MS = 30_000

/** Required apps that no app matches, for the field to name. */
class UnknownAppsError extends Error {
  constructor(
    readonly skillIndex: number,
    readonly apps: string[]
  ) {
    super("Unknown required apps")
  }
}

/** Mounted only after opening an agent's Skills menu; no per-row requests. */
export function AgentSkillsDialog(props: {
  agentId: string
  drawerPriority?: boolean
  agentName?: string
  onClose: () => void
}) {
  const t = useT()
  const auth = useAuth()
  const { requestConfirmation } = useConfirmationDialog()
  const kg = useActiveGraphKgID()
  const queryClient = useQueryClient()
  const principal = untrack(auth.user)
  const initialGraph = untrack(kg) ?? ""
  const initialAgent = untrack(() => props.agentId)
  const accountVersion = untrack(auth.accountScopedStateVersion)
  const [draft, setDraft] = createStore<{ view: AgentSkillsView | null }>({
    view: null,
  })
  // The saved skills this draft started from, to tell what was changed here.
  let opened: AgentSkill[] = []
  const [selected, setSelected] = createSignal(-1)
  let saveButton: HTMLButtonElement | undefined
  let dialog: HTMLElement | undefined
  let skillList: HTMLDivElement | undefined
  const [dirty, setDirty] = createSignal(false)
  const [status, setStatus] = createSignal({ text: "", download: false })
  const setMessage = (text: string) => setStatus({ text, download: false })
  const setDownloadMessage = (text: string) =>
    setStatus({ text, download: true })
  let newFolderDirty = false
  let editedFoldersDirty = false
  let markdownFile: HTMLInputElement | undefined
  const [source, setSource] = createSignal("")
  const [reloading, setReloading] = createSignal(false)
  const [requiredAppsText, setRequiredAppsText] = createSignal("")
  /** A skill that can't be saved, shown beside the field that needs a change. */
  const [problem, setProblem] = createSignal<{
    index: number
    field: "name" | "markdown" | "requiredApps"
    duplicateName?: string
    text: string
  } | null>(null)
  const problemWith = (field: keyof AgentSkill) => {
    const found = problem()
    return found?.index === selected() && found.field === field
      ? found.text
      : undefined
  }
  let nameInput: HTMLInputElement | undefined
  let markdownInput: HTMLTextAreaElement | undefined
  let requiredAppsInput: HTMLInputElement | undefined
  /** Slugs by what was typed. Apps the server already saved need no check. */
  const knownApps = new Map<string, string>()
  const rememberSaved = (view: AgentSkillsView) => {
    opened = structuredClone(snapshot(view.skills))
    rememberSavedApps(view)
  }
  const rememberSavedApps = (view: AgentSkillsView) => {
    for (const app of view.skills.flatMap((skill) => skill.requiredApps))
      knownApps.set(appKey(app), app)
  }
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const sameScope = () =>
    !disposed &&
    auth.user()?.uid === principal?.uid &&
    auth.accountScopedStateVersion() === accountVersion &&
    (kg() ?? "") === initialGraph &&
    props.agentId === initialAgent
  createEffect(sameScope, (same) => {
    if (!same) props.onClose()
  })
  const query = useDittoQuery({
    queryKey: () => ["agentSkills", initialAgent, initialGraph],
    url: () => agentSkillsUrl(initialAgent, initialGraph),
    schema: AgentSkillsSchema,
    enabled: () => kg() !== undefined && sameScope(),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 0,
  })
  // The list saved in the browser can be older than the server's, for example
  // after a merge. Only the answer to this opening's own request may start the
  // draft, because the draft then stays put to protect edits.
  createEffect(
    () =>
      sameScope() && query.isSuccess && query.isFetchedAfterMount
        ? query.data
        : undefined,
    (view) => {
      if (!view || draft.view !== null) return
      rememberSaved(view)
      setDraft((draft) => {
        draft.view = structuredClone(snapshot(view))
      })
      setSelected(view.skills.length ? 0 : -1)
    }
  )
  // Offline, the request waits instead of failing.
  const loadFailed = () => query.isError || query.isPaused
  const requirePrincipal = () => {
    if (!sameScope() || !principal)
      throw new SkillNotice("Account or workspace changed. Reopen Skills.")
    return principal
  }
  /**
   * The skills with each required app as the slug the server keeps. Throws
   * when an app can't be found.
   */
  const withAppSlugs = async (skills: AgentSkill[]): Promise<AgentSkill[]> => {
    const typed = new Map(
      skills
        .flatMap((skill) => skill.requiredApps)
        .map((app) => [appKey(app), app])
    )
    const missing = [...typed]
      .filter(([key]) => !knownApps.has(key))
      .map(([, app]) => app)
    if (missing.length) {
      const controller = new AbortController()
      const deadline = setTimeout(
        () => controller.abort(),
        APPS_LOOKUP_TIMEOUT_MS
      )
      const { slugs, unknown, unchecked } = await abortable(
        controller.signal,
        () => findRequiredApps(missing, requirePrincipal().uid)
      )
        .catch(() => ({
          slugs: new Map<string, string>(),
          unknown: [] as string[],
          unchecked: missing,
        }))
        .finally(() => clearTimeout(deadline))
      for (const [key, slug] of slugs) knownApps.set(key, slug)
      const unknownKeys = new Set(unknown.map(appKey))
      const index = skills.findIndex((skill) =>
        skill.requiredApps.some((app) => unknownKeys.has(appKey(app)))
      )
      if (index >= 0)
        throw new UnknownAppsError(
          index,
          skills[index].requiredApps.filter((app) =>
            unknownKeys.has(appKey(app))
          )
        )
      // The app list can be down while saving works. A slug can still be saved.
      if (unchecked.some((app) => !isAppSlug(app)))
        throw new SkillNotice(
          t(
            msg(
              "Couldn't check the required apps. Check your connection and try again."
            )
          )
        )
    }
    return skills.map((skill) => ({
      ...skill,
      requiredApps: [
        ...new Set(
          skill.requiredApps.map((app) => knownApps.get(appKey(app)) ?? app)
        ),
      ],
    }))
  }
  const showUnknownApps = (index: number, apps: string[]) => {
    setMessage("")
    setProblem({
      index,
      field: "requiredApps",
      text: t(
        msg(
          "Not found in Connectors: {{apps}}. Check the spelling, or remove what you don't need."
        ),
        { apps: apps.join(", ") }
      ),
    })
    setSelected(index)
    // The fields are disabled until the save has settled. Focus can still be on
    // the button that was pressed.
    scheduleRestoreFocusIfDropped(() => requiredAppsInput, {
      extraDropped: (active) => active instanceof HTMLButtonElement,
    })
  }
  // Cancels a request and stops waiting even if a transport ignores abort.
  const withDeadline = async <T,>(
    request: (signal: AbortSignal) => Promise<T>,
    timeoutText: string
  ) => {
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      return await abortable(controller.signal, () =>
        request(controller.signal)
      )
    } catch (error) {
      if (!controller.signal.aborted) throw error
      throw new SkillNotice(timeoutText)
    } finally {
      clearTimeout(deadline)
    }
  }
  /**
   * The skills were saved elsewhere since they were opened here. Returns what
   * to save so that both sets of changes stay, or undefined when a skill was
   * changed in both places and the person chose to keep editing.
   */
  const mergeWithLatest = async (mine: AgentSkill[]) => {
    const user = requirePrincipal()
    const latest = await withDeadline(
      (signal) => getAgentSkills(initialAgent, initialGraph, user, signal),
      t(msg("Couldn't save skills. Check your connection and try again."))
    )
    requirePrincipal()
    rememberSavedApps(latest)
    const { skills, conflicts } = mergeAgentSkills({
      mine,
      opened,
      latest: latest.skills,
    })
    if (conflicts.length > 0) {
      const replace = await requestConfirmation({
        drawerPriority: true,
        title: t(msg("Skills were changed elsewhere")),
        content: t(
          msg(
            "Since you opened this window, these were also changed or removed somewhere else: {{names}}. Saving replaces that with your version."
          ),
          {
            names: conflicts
              .map(({ name, goneHere }) =>
                goneHere
                  ? t(msg("{{name}} (not in your version)"), { name })
                  : name
              )
              .join(", "),
          }
        ),
        confirmLabel: t(msg("Replace with mine")),
        cancelLabel: t(msg("Keep editing")),
        variant: "destructive",
      })
      if (!replace) return
      requirePrincipal()
    }
    return { ...latest, skills }
  }
  const save = useMutation(() => ({
    // An offline mutation must not pause before the deadline starts.
    networkMode: "always" as const,
    retry: false,
    mutationFn: async () => {
      const user = requirePrincipal()
      if (!draft.view) throw new SkillNotice("Skills have not loaded")
      let view = JSON.parse(JSON.stringify(draft.view)) as AgentSkillsView
      const mine = await withAppSlugs(view.skills)
      view.skills = mine
      // Another save can land between reading the skills and writing them. The
      // server refuses this one then, and it starts over from a new read.
      for (let tries = 3; ; tries--) {
        requirePrincipal()
        try {
          // The server may already have accepted a save that timed out. Never
          // replay it.
          return await withDeadline(
            (signal) =>
              saveAgentSkills(initialAgent, initialGraph, view, user, signal),
            t(
              msg(
                "Couldn't confirm whether skills were saved. Copy your changes before reloading saved skills."
              )
            )
          )
        } catch (error) {
          if (tries <= 1 || !hasErrorStatus(error, 409)) throw error
        }
        const merged = await mergeWithLatest(mine)
        if (!merged) return null
        view = merged
      }
    },
    onSuccess: (view) => {
      if (!sameScope()) return
      if (!view) {
        // Back to editing. Save was disabled when the question closed, so it
        // could not take focus back.
        setMessage("")
        scheduleRestoreFocusIfDropped(() => saveButton, {
          extraDropped: (active) => active === dialog,
        })
        return
      }
      const open = current()?.name
      rememberSaved(view)
      setDraft((draft) => {
        draft.view = view
      })
      // Skills saved elsewhere can move the open one, change it or remove it.
      let index = view.skills.findIndex((skill) => skill.name === open)
      if (index < 0 && open && view.skills.length) index = 0
      setSelected(index)
      const apps = view.skills[index]?.requiredApps
      const typed = requiredAppsText()
        .split(",")
        .filter((app) => app.trim())
        .map((app) => knownApps.get(appKey(app)) ?? app.trim())
      if (apps && [...new Set(typed)].join() !== apps.join())
        setRequiredAppsText(apps.join(", "))
      setDirty(false)
      setMessage(
        view.skills.length && view.skills.every((skill) => skill.enabled)
          ? t(msg("Saved. Available to this agent in all its chats."))
          : t(msg("Saved"))
      )
      void queryClient.invalidateQueries({
        queryKey: ["agentSkills", initialAgent, initialGraph],
      })
    },
    onError: (err: Error) => {
      if (!sameScope()) return
      if (err instanceof UnknownAppsError)
        showUnknownApps(err.skillIndex, err.apps)
      else setMessage(skillFailureText(err, t(msg("Couldn't save skills.")), t))
    },
  }))
  const imported = useMutation(() => ({
    mutationFn: () =>
      importAgentSkill(
        initialAgent,
        initialGraph,
        source(),
        requirePrincipal()
      ),
    onSuccess: (skill) => {
      if (!sameScope() || !draft.view) return
      if (draft.view.skills.some((s) => s.name === skill.name)) {
        setMessage(
          "A skill with this name already exists. Edit it or choose another name."
        )
        return
      }
      const index = draft.view.skills.length
      setDraft((draft) => {
        draft.view!.skills.push(skill)
      })
      setSelected(index)
      setDirty(true)
      if (markdownFile) markdownFile.value = ""
      setSource("")
      setMessage(
        t(
          msg(
            "Imported as a draft. Review it and save to add it to this agent."
          )
        )
      )
    },
    onError: (err: Error) => {
      if (sameScope())
        setMessage(
          skillFailureText(err, t(msg("Couldn't import this skill.")), t)
        )
    },
  }))
  const busy = () => save.isPending || imported.isPending || reloading()
  const current = () => draft.view?.skills[selected()]
  createEffect(selected, () => {
    // Download feedback describes only the editor we just left.
    if (status().download) setMessage("")
    setRequiredAppsText(current()?.requiredApps.join(", ") ?? "")
  })
  function change<K extends keyof AgentSkill>(key: K, value: AgentSkill[K]) {
    if (!current()) return
    const index = selected()
    setDraft((draft) => {
      draft.view!.skills[index][key] = value
    })
    setDirty(true)
    setMessage("")
    const found = problem()
    if (problemWith(key)) setProblem(null)
    else if (key === "name" && found?.duplicateName) {
      // Renaming the other skill can resolve the conflict too.
      const stillDuplicate = draft.view?.skills.some(
        (skill, i) =>
          i !== found.index &&
          (i === index ? value : skill.name) === found.duplicateName
      )
      if (!stillDuplicate) setProblem(null)
    }
  }
  const findProblem = () => {
    const names = new Set<string>()
    for (const [index, skill] of (draft.view?.skills ?? []).entries()) {
      if (!isSkillName(skill.name))
        return {
          index,
          field: "name" as const,
          text: t(
            msg("Use lowercase words joined by hyphens, like meeting-prep.")
          ),
        }
      if (names.has(skill.name))
        return {
          index,
          field: "name" as const,
          duplicateName: skill.name,
          text: "Each skill must have a unique name. Rename the duplicate before saving.",
        }
      names.add(skill.name)
      if (!skill.markdown.trim())
        return {
          index,
          field: "markdown" as const,
          text: t(msg("Add instructions before saving.")),
        }
    }
    return null
  }
  let enterFromSave = false
  const submit = (event: MouseEvent) => {
    const found = findProblem()
    setProblem(found)
    if (!found) {
      save.mutate()
      return
    }
    setMessage("")
    setSelected(found.index)
    // Show the skill's fields before moving focus to the one to change.
    flush()
    const field = found.field === "name" ? nameInput : markdownInput
    // Validation can move focus before the Save key is released.
    enterFromSave = found.field === "markdown" && event.detail === 0
    field?.focus()
  }
  const newSkill = () => {
    if (!draft.view) return
    let name = "new-skill"
    let n = 2
    while (draft.view.skills.some((s) => s.name === name))
      name = `new-skill-${n++}`
    const index = draft.view.skills.length
    setDraft((draft) => {
      draft.view!.skills.push({
        name,
        description: "",
        markdown: "",
        requiredApps: [],
        enabled: true,
      })
    })
    setSelected(index)
    setDirty(true)
  }
  const [fileError, setFileError] = createSignal("")
  const [readingFile, setReadingFile] = createSignal(false)
  let readId = 0
  const loadFile = async (input: HTMLInputElement) => {
    const id = ++readId
    const file = input.files?.[0]
    setReadingFile(false)
    if (!file) return
    if (!file.name.toLowerCase().endsWith(".md") || file.size > 65536) {
      input.value = ""
      setFileError("Choose a Markdown (.md) file of at most 64 KiB.")
      return
    }
    setFileError("")
    setReadingFile(true)
    try {
      const text = await file.text()
      if (sameScope() && id === readId) setSource(text)
    } catch {
      if (!sameScope() || id !== readId) return
      input.value = ""
      setFileError("Couldn't read this file.")
    } finally {
      if (sameScope() && id === readId) setReadingFile(false)
    }
  }
  const download = async (skill: AgentSkill, index: number) => {
    try {
      // App names need a lookup; slugs go into the file as they are.
      if (!skill.requiredApps.every(isAppSlug)) {
        ;[skill] = await withAppSlugs([skill])
        if (!sameScope() || selected() !== index) return
      }
      downloadSkill(skill)
      setDownloadMessage(
        "Downloaded SKILL.md with the current editor contents."
      )
    } catch (error) {
      if (!sameScope() || selected() !== index) return
      if (error instanceof UnknownAppsError) showUnknownApps(index, error.apps)
      else
        setDownloadMessage(
          error instanceof Error
            ? error.message
            : "Couldn’t download the skill."
        )
    }
  }
  let confirmingDiscard = false
  const discardAllowed = async (action: "close" | "reload") => {
    // Reload preserves the pending Markdown and folder drafts.
    const losingDraft =
      action === "close" &&
      (newFolderDirty || editedFoldersDirty || source().trim())
    if (!dirty() && !losingDraft) return true
    if (confirmingDiscard) return false
    confirmingDiscard = true
    try {
      return await requestConfirmation({
        drawerPriority: true,
        title: "Discard skill changes?",
        content: "Your unsaved changes to these skills will be discarded.",
        confirmLabel: "Discard changes",
        cancelLabel: "Keep editing",
        variant: "destructive",
      })
    } finally {
      confirmingDiscard = false
    }
  }
  const requestClose = async () => {
    // A submitted save cannot be discarded while it is in flight.
    if (save.isPending) return
    if ((await discardAllowed("close")) && sameScope()) props.onClose()
  }
  const reload = async () => {
    if (busy() || !(await discardAllowed("reload")) || !sameScope() || busy())
      return
    setReloading(true)
    try {
      const result = await query.refetch()
      if (!sameScope()) return
      if (!result.data || result.isError) {
        setMessage("Couldn't load the saved skills. Try again.")
        return
      }
      rememberSaved(result.data)
      setDraft((draft) => {
        draft.view = structuredClone(snapshot(result.data!))
      })
      setDirty(false)
      setProblem(null)
      setSelected(result.data.skills.length ? 0 : -1)
      setRequiredAppsText(result.data.skills[0]?.requiredApps.join(", ") ?? "")
      setMessage("Loaded the latest saved skills.")
    } finally {
      setReloading(false)
    }
  }
  return (
    <Dialog
      open
      drawerPriority={props.drawerPriority}
      onOpenChange={(open) => !open && requestClose()}
    >
      <DialogContent
        hideCloseButton={save.isPending}
        class="max-h-[90dvh] overflow-y-auto focus-visible:outline-none sm:max-w-3xl"
        data-testid="agent-skills-dialog"
        ref={(element: HTMLElement) => {
          dialog = element
        }}
        onOpenAutoFocus={(event) => {
          // Start on the window. While the skills load, its first control is
          // at the bottom, and the skills then push that out of view.
          event.preventDefault()
          // This can run after someone has already picked a control.
          if (!dialog?.contains(document.activeElement))
            dialog?.focus({ preventScroll: true })
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Skills</T>
            <Show when={props.agentName}> · {props.agentName}</Show>
          </DialogTitle>
          <DialogDescription>
            <T>
              Type / in chat to use a skill. Space skills follow this space.
              Agent skills stay with this agent.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show when={loadFailed() && !draft.view}>
          <p role="alert">
            <T>Couldn't load skills.</T>
          </p>
          <Button
            class="justify-self-start"
            onClick={() => void query.refetch()}
          >
            <T>Retry</T>
          </Button>
        </Show>
        <Show when={!loadFailed() && !draft.view}>
          <p role="status">
            <T>Loading skills…</T>
          </p>
        </Show>
        <Show when={draft.view}>
          <fieldset disabled={busy()} class="min-w-0 space-y-4">
            <Show when={sameScope() && principal}>
              <SpaceSkills
                // A failed refresh retains the last data. Unmounting the
                // folder editors would also discard their local drafts.
                folders={query.isPending ? [] : (query.data?.folders ?? [])}
                kg={initialGraph}
                principal={requirePrincipal}
                sameScope={sameScope}
                refresh={() => query.refetch({ throwOnError: true })}
                onEditedFoldersDirtyChange={(dirty) => {
                  editedFoldersDirty = dirty
                }}
                onNewFolderDirtyChange={(dirty) => {
                  newFolderDirty = dirty
                }}
              />
            </Show>
            <h3 class="font-semibold">
              <T>Agent skills</T>
            </h3>
            <div
              ref={(el) => {
                skillList = el
              }}
              class="flex flex-wrap gap-2"
              role="group"
              aria-label={t(msg("Agent skills"))}
            >
              <For each={draft.view?.skills}>
                {(skill, index) => (
                  <Button
                    class="h-auto min-h-9 min-w-0 max-w-full whitespace-normal wrap-anywhere"
                    aria-pressed={selected() === index() ? "true" : "false"}
                    variant={selected() === index() ? "default" : "outline"}
                    onClick={() => setSelected(index())}
                  >
                    {skill.name.trim() || t(msg("Unnamed skill"))}
                    {!skill.enabled && ` (${t(msg("Disabled"))})`}
                  </Button>
                )}
              </For>
              <Button
                variant="outline"
                disabled={(draft.view?.skills.length ?? 0) >= 32}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.repeat)
                    event.preventDefault()
                }}
                onClick={newSkill}
              >
                <T>New skill</T>
              </Button>
            </div>
            <Show when={current()}>
              <div class="grid gap-3">
                <div class="grid gap-1">
                  <label class="grid gap-1 text-sm">
                    <T>Name</T>
                    <input
                      ref={(el) => {
                        nameInput = el
                      }}
                      aria-invalid={problemWith("name") ? "true" : undefined}
                      aria-describedby={
                        problemWith("name")
                          ? "agent-skill-name-error"
                          : undefined
                      }
                      class="rounded-md border bg-background p-2"
                      value={current()?.name ?? ""}
                      maxlength={64}
                      onInput={(e) => change("name", e.currentTarget.value)}
                    />
                  </label>
                  <Show when={problemWith("name")}>
                    {(text) => (
                      <p
                        id="agent-skill-name-error"
                        class="text-xs text-destructive"
                      >
                        {text()}
                      </p>
                    )}
                  </Show>
                </div>
                <label class="grid gap-1 text-sm">
                  <T>When to use it</T>
                  <input
                    class="rounded-md border bg-background p-2"
                    value={current()?.description ?? ""}
                    maxlength={400}
                    onInput={(e) =>
                      change("description", e.currentTarget.value)
                    }
                  />
                </label>
                <div class="grid gap-1">
                  <label class="grid gap-1 text-sm">
                    <T>Markdown instructions</T>
                    <textarea
                      ref={(el) => {
                        markdownInput = el
                      }}
                      aria-invalid={
                        problemWith("markdown") ? "true" : undefined
                      }
                      aria-describedby={
                        problemWith("markdown")
                          ? "agent-skill-markdown-error"
                          : undefined
                      }
                      class="min-h-48 rounded-md border bg-background p-2 font-mono text-sm"
                      value={current()?.markdown ?? ""}
                      onInput={(e) => change("markdown", e.currentTarget.value)}
                      onBlur={() => {
                        enterFromSave = false
                      }}
                      onKeyDown={(event) => {
                        if (!event.repeat) enterFromSave = false
                        if (
                          enterFromSave &&
                          event.key === "Enter" &&
                          !isComposingKey(event)
                        )
                          event.preventDefault()
                      }}
                    />
                  </label>
                  <Show when={problemWith("markdown")}>
                    {(text) => (
                      <p
                        id="agent-skill-markdown-error"
                        class="text-xs text-destructive"
                      >
                        {text()}
                      </p>
                    )}
                  </Show>
                </div>
                <div class="grid gap-1">
                  <label class="grid gap-1 text-sm">
                    <T>Required apps (comma separated)</T>
                    <input
                      ref={(el) => {
                        requiredAppsInput = el
                      }}
                      aria-invalid={
                        problemWith("requiredApps") ? "true" : undefined
                      }
                      aria-describedby={
                        problemWith("requiredApps")
                          ? "agent-skill-apps-error"
                          : undefined
                      }
                      class="rounded-md border bg-background p-2"
                      placeholder="Google Calendar, Jira"
                      value={requiredAppsText()}
                      onInput={(e) => {
                        const raw = e.currentTarget.value
                        change(
                          "requiredApps",
                          raw
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        )
                        setRequiredAppsText(raw)
                      }}
                    />
                  </label>
                  <Show when={problemWith("requiredApps")}>
                    {(text) => (
                      <p
                        id="agent-skill-apps-error"
                        role="alert"
                        class="text-xs text-destructive wrap-anywhere"
                      >
                        {text()}
                      </p>
                    )}
                  </Show>
                </div>
                <label class="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={current()?.enabled ?? false}
                    onChange={(e) => change("enabled", e.currentTarget.checked)}
                  />
                  <T>Available to this agent</T>
                </label>
                <div class="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={(event) => {
                      const index = selected()
                      const focused =
                        document.activeElement === event.currentTarget
                      setDraft((draft) => {
                        draft.view!.skills.splice(index, 1)
                      })
                      setSelected(-1)
                      setProblem(null)
                      setDirty(true)
                      setMessage("")
                      // Prefer the next skill, then the previous, or New skill if empty.
                      if (focused)
                        scheduleRestoreFocusIfDropped(() => {
                          const buttons = skillList?.querySelectorAll("button")
                          if (!buttons) return
                          return buttons[
                            Math.max(0, Math.min(index, buttons.length - 2))
                          ]
                        })
                    }}
                  >
                    <T>Remove skill</T>
                  </Button>
                  <Button
                    variant="outline"
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.repeat)
                        event.preventDefault()
                    }}
                    onClick={() => {
                      const skill = current()
                      if (!skill || !sameScope()) return
                      void download(snapshot(skill), selected())
                    }}
                  >
                    <T>Download SKILL.md</T>
                  </Button>
                </div>
              </div>
            </Show>
            <details class="rounded-md border p-3">
              <summary
                class="cursor-pointer text-sm font-medium"
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    event.repeat &&
                    !isComposingKey(event)
                  )
                    event.preventDefault()
                }}
              >
                <T>Import a SKILL.md</T>
              </summary>
              <div class="mt-3 grid gap-3">
                <p class="text-sm text-muted-foreground">
                  <T>
                    Keep the Markdown as reusable instructions for this agent.
                    To turn a skill into saved steps or a guided conversation,
                    use Import a skill in Workflows instead.
                  </T>
                </p>
                <label class="grid gap-1 text-sm">
                  <T>Choose Markdown file</T>
                  <input
                    ref={markdownFile}
                    type="file"
                    class="w-full min-w-0"
                    accept=".md,text/markdown"
                    onChange={(e) => void loadFile(e.currentTarget)}
                  />
                </label>
                <Show when={fileError()}>
                  <p role="alert" class="text-sm text-destructive">
                    {fileError()}
                  </p>
                </Show>
                <label class="grid gap-1 text-sm">
                  <T>Or paste a skill</T>
                  <textarea
                    class="min-h-28 rounded-md border bg-background p-2 font-mono text-sm"
                    value={source()}
                    onInput={(e) => {
                      // A slow file read must not overwrite a later paste.
                      readId++
                      setReadingFile(false)
                      setFileError("")
                      if (markdownFile) markdownFile.value = ""
                      setSource(e.currentTarget.value)
                    }}
                  />
                </label>
                <Button
                  class="justify-self-start"
                  variant="outline"
                  disabled={
                    readingFile() ||
                    !source().trim() ||
                    (draft.view?.skills.length ?? 0) >= 32
                  }
                  onClick={() => imported.mutate()}
                >
                  <T>Import as draft</T>
                </Button>
              </div>
            </details>
            <p class="text-xs text-muted-foreground">
              <T>
                Markdown only. Scripts and companion files aren't imported or
                run. App requirements don't connect apps or grant permissions.
              </T>
            </p>
          </fieldset>
        </Show>
        <Show when={status().text}>
          <p role="status" class="text-sm">
            {status().text}
          </p>
        </Show>
        <DialogFooter class="gap-2">
          {/* Until skills have loaded, Retry above does this. */}
          <Show when={draft.view}>
            <Button
              variant="outline"
              disabled={busy()}
              onClick={() => void reload()}
            >
              <T>Reload saved skills</T>
            </Button>
          </Show>
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={requestClose}
          >
            <T>Close</T>
          </Button>
          <Button
            ref={(el: HTMLButtonElement) => {
              saveButton = el
            }}
            disabled={!draft.view || !dirty() || busy()}
            aria-busy={save.isPending ? "true" : "false"}
            onClick={submit}
          >
            <T>Save skills</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
