import "@/components/code/Code.css"
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  For,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  type AgentProjects,
  listAgentProjects,
  setAgentProjects,
} from "@/api/projects"
import { Button } from "@/components/ui/button"
import {
  createDialogFailure,
  DialogFailure,
} from "@/components/ui/DialogFailure"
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
import { useProjects } from "@/hooks/useProjects"
import { msg, T, useT } from "@/i18n"
import { agentNameInSentence } from "@/lib/agentNameLimit"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { isComposingKey } from "@/lib/isComposingKey"
import type { JSX } from "@solidjs/web"
import type { User } from "firebase/auth"

/**
 * "Projects…" for one Ditto: which of the space's projects this agent works
 * with. A project can be attached to many agents and an agent to many
 * projects; an attached project's repositories, files and apps become part of
 * the agent's context in chat, within the agent's own tool allow-list.
 */
export function AgentProjectsDialog(props: {
  agentId: string
  drawerPriority?: boolean
  agentName: string
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const kg = useActiveGraphKgID()
  const projects = useProjects()
  const client = useQueryClient()
  const { user } = useAuth()
  const uid = () => user()?.uid ?? ""
  // Every account's Main Ditto has the same agent and graph ids.
  const attachmentKey = () =>
    ["agent-projects", props.agentId, kg() ?? "", uid()] as const
  const pending = useIsMutating(() => ({
    mutationKey: attachmentKey(),
    exact: true,
  }))
  const saving = () => pending() > 0
  const attached = useQuery(() => {
    const owner = user()
    return {
      queryKey: attachmentKey(),
      queryFn: ({ queryKey, signal }) =>
        listAgentProjects(queryKey[1], queryKey[2] || undefined, {
          user: owner ?? undefined,
          signal,
        }),
      enabled: !!owner && kg() !== undefined && !saving(),
      retry: false,
    }
  })
  // The choice belongs to the account that made it: another account starts from
  // its own projects, and can never save this one's.
  const [choice, setChoice] = createSignal<{
    uid: string
    ids: ReadonlySet<string>
  } | null>(null)
  const selected = () => {
    const current = choice()
    return current?.uid === uid() ? current.ids : null
  }

  const failure = createDialogFailure()
  let failed: ReturnType<typeof failure.begin> | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  // Seed the checkboxes once from what is attached; the dialog edits a copy.
  createEffect(
    () => {
      if (saving() || !attached.isSuccess) return
      // A reopened dialog can still observe the old data as the PUT settles.
      const current =
        client.getQueryData<AgentProjects>(attachmentKey()) ?? attached.data
      return current && { uid: uid(), projects: current.projects }
    },
    (current) => {
      if (!current) return
      setChoice((draft) =>
        draft?.uid === current.uid
          ? draft
          : {
              uid: current.uid,
              ids: new Set(current.projects.map((project) => project.id)),
            }
      )
    }
  )

  const preventRepeatedToggle = (event: KeyboardEvent) => {
    if (event.key === "Enter" && event.repeat && !isComposingKey(event))
      event.preventDefault()
  }

  const toggle = (id: string) => {
    if (saving()) return
    const owner = uid()
    setChoice((current) => {
      const next = new Set(current?.uid === owner ? current.ids : [])
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { uid: owner, ids: next }
    })
  }

  const ready = () => attached.isSuccess && !!selected() && projects.available()
  const retry = () => {
    if (attached.isError) void attached.refetch()
    if (projects.isError()) projects.refetch()
  }

  const update = useMutation(() => ({
    mutationKey: attachmentKey(),
    mutationFn: async ({
      queryKey,
      ids,
      owner,
    }: {
      queryKey: ReturnType<typeof attachmentKey>
      ids: string[]
      owner: User
    }) => {
      const saved = await setAgentProjects(
        queryKey[1],
        ids,
        queryKey[2] || undefined,
        { user: owner }
      )
      // Finish the cache update before another dialog can seed its draft.
      // A slower GET must not overwrite the PUT or recreate a cleared entry.
      const filter = { queryKey, exact: true }
      await client.cancelQueries(filter)
      client.setQueriesData(filter, saved)
    },
    onSuccess: () => {
      if (!disposed) props.onClose()
    },
    onError: (err) => {
      failed?.(err, {
        operation: t(msg("Couldn't update this agent's projects")),
      })
    },
  }))
  const save = () => {
    const ids = selected()
    const owner = user()
    if (!ids || !owner || !ready() || saving()) return
    failed = failure.begin()
    update.mutate({ queryKey: attachmentKey(), ids: [...ids], owner })
  }

  return (
    <Dialog
      open
      drawerPriority={props.drawerPriority}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent class="max-w-md" data-testid="agent-projects-dialog">
        <DialogHeader>
          <DialogTitle>
            <T>Projects</T>
          </DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "Choose the projects {{name}} works with. Their repositories, files and apps join its context in chat, within the tools it may use."
              ),
              { name: agentNameInSentence(props.agentName) }
            )}
          </DialogDescription>
        </DialogHeader>
        <Switch>
          <Match when={attached.isError || projects.isError()}>
            <p class="code-repo-note" role="status">
              <T>Couldn't load this agent's projects.</T>
            </p>
            <Button
              type="button"
              class="justify-self-start"
              variant="outline"
              onClick={retry}
            >
              <T>Try again</T>
            </Button>
          </Match>
          <Match when={!ready()}>
            <p class="code-repo-note" role="status">
              <T>Loading projects…</T>
            </p>
          </Match>
          <Match when={projects.projects().length === 0}>
            <p class="code-repo-note">
              <T>
                No projects in this space yet. Start a Ditto Code task in a
                repository and it becomes a project.
              </T>
            </p>
          </Match>
          <Match when={true}>
            <div class="code-repo-list" role="group">
              <For each={projects.projects()}>
                {(project) => (
                  <button
                    type="button"
                    role="checkbox"
                    {...busyControlAttrs(saving())}
                    aria-checked={
                      (selected()?.has(project.id) ?? false) ? "true" : "false"
                    }
                    class={[
                      "code-repo-option",
                      {
                        "is-current": selected()?.has(project.id) ?? false,
                      },
                    ]}
                    data-testid="agent-project-option"
                    data-project-id={project.id}
                    onKeyDown={preventRepeatedToggle}
                    onClick={() => toggle(project.id)}
                  >
                    <span class="code-repo-check" aria-hidden="true">
                      <Show when={selected()?.has(project.id)}>✓</Show>
                    </span>
                    <span class="code-repo-option-name">{project.name}</span>
                    <span class="code-repo-option-meta">
                      {project.repos.map((repo) => repo.name).join(", ")}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Match>
        </Switch>
        <DialogFailure failure={failure.current()} />
        <DialogFooter class="gap-2">
          <Button
            variant="outline"
            onKeyDown={preventRepeatedToggle}
            onClick={() => props.onClose()}
          >
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!ready() || saving()}
            aria-busy={saving() ? "true" : "false"}
            onClick={save}
            data-testid="agent-projects-save"
          >
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
