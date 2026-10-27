import {
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Show,
  untrack,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  type Project,
  type ProjectResource,
  setProjectRepos,
  setProjectResources,
  updateProject,
} from "@/api/projects"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { V2Icon } from "@/components/v2/V2Brand"
import { MAIN_SESSION_ID } from "@/lib/chatSocketBridge"
import { useAgentMentionArtifacts } from "@/hooks/useAgentArtifacts"
import { useComposioApps } from "@/hooks/useComposioApps"
import type { ProjectsController } from "@/hooks/useProjects"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { NO_REPO_KEY, repoRefFromUrl } from "./codeTasks"
import type { JSX } from "@solidjs/web"

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, i) => value === right[i])

const resourceKey = (resource: ProjectResource) =>
  `${resource.kind}\u0000${resource.ref}`

/**
 * "Edit project…" from the Code panel: rename a project and choose what it is
 * about — its repositories, the Ditto files it carries, and the apps its tasks
 * are meant to use. Each part saves through its own endpoint, and only when it
 * changed.
 */
export function V2CodeProjectEditor(props: {
  projectId: string
  projects: ProjectsController
  onClose: () => void
}): JSX.Element {
  const t = useT()
  const nameId = createUniqueId()
  const descriptionId = createUniqueId()
  const project = createMemo<Project | undefined>(() =>
    props.projects.byId().get(props.projectId)
  )
  // Seeded once from the project; the dialog edits a copy.
  const initial = untrack(project)
  const [name, setName] = createSignal(initial?.name ?? "")
  const [description, setDescription] = createSignal(initial?.description ?? "")
  // Keep each repository's own spelling (the stored url is lower case).
  const repoUrl = (repo: { url: string; fullName: string }) =>
    repo.fullName ? `https://github.com/${repo.fullName}` : repo.url
  const [repos, setRepos] = createSignal<string[]>(
    initial?.repos.map(repoUrl) ?? []
  )
  const [resources, setResources] = createSignal<ProjectResource[]>(
    initial?.resources ?? []
  )
  const [repoInput, setRepoInput] = createSignal("")
  const [fileQuery, setFileQuery] = createSignal("")
  const [saving, setSaving] = createSignal(false)

  const apps = useComposioApps(() => ({ status: "connected", limit: 100 }))
  const connectedApps = createMemo(() =>
    apps.status !== "success"
      ? []
      : (untrackedQueryData(apps)?.pages ?? [])
          .flatMap((page) => page.apps)
          .filter((app) => app.connectionStatus === "connected")
  )
  const files = useAgentMentionArtifacts(() => MAIN_SESSION_ID, {
    enabled: () => fileQuery().trim().length > 0,
    query: () => fileQuery(),
  })
  const fileMatches = createMemo(() => {
    void fileQuery()
    if (files.status !== "success") return []
    const chosen = new Set(resources().map(resourceKey))
    return (untrackedQueryData(files) ?? [])
      .filter((file) => !chosen.has(`artifact\u0000${file.id}`))
      .slice(0, 6)
  })

  const hasResource = (kind: ProjectResource["kind"], ref: string) =>
    resources().some(
      (resource) => resource.kind === kind && resource.ref === ref
    )
  const toggleApp = (slug: string, label: string) =>
    setResources((current) =>
      hasResource("app", slug)
        ? current.filter(
            (resource) => !(resource.kind === "app" && resource.ref === slug)
          )
        : [...current, { kind: "app", ref: slug, label }]
    )
  const removeResource = (target: ProjectResource) =>
    setResources((current) =>
      current.filter(
        (resource) => resourceKey(resource) !== resourceKey(target)
      )
    )
  const addRepo = () => {
    const ref = repoRefFromUrl(repoInput())
    if (ref.key === NO_REPO_KEY) return
    if (!repos().some((url) => repoRefFromUrl(url).key === ref.key)) {
      setRepos((current) => [...current, ref.url])
    }
    setRepoInput("")
  }

  let savePending = false
  const save = async () => {
    const current = project()
    if (!current || savePending) return
    const trimmed = name().trim()
    if (!trimmed) {
      toast.info(t(msg("Give the project a name.")))
      return
    }
    savePending = true
    setSaving(true)
    try {
      let next = current
      if (
        trimmed !== current.name ||
        description().trim() !== current.description
      ) {
        next = await updateProject(current.id, {
          name: trimmed,
          description: description().trim(),
        })
      }
      if (
        !sameList(
          repos().map((url) => repoRefFromUrl(url).key),
          current.repos.map((repo) => repoRefFromUrl(repo.url).key)
        )
      ) {
        next = await setProjectRepos(current.id, repos())
      }
      if (
        !sameList(
          resources().map(resourceKey),
          current.resources.map(resourceKey)
        )
      ) {
        next = await setProjectResources(current.id, resources())
      }
      props.projects.applyProject(next)
      props.onClose()
    } catch (err) {
      notifyError(err, t, { operation: t(msg("Couldn't save the project")) })
    } finally {
      savePending = false
      setSaving(false)
    }
  }

  const files_ = () => resources().filter((resource) => resource.kind !== "app")

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent class="max-w-lg" data-testid="code-project-editor">
        <DialogHeader>
          <DialogTitle>
            <T>Edit project</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              A project is what your tasks work on: its repositories, the files
              it carries, and the apps it uses.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={project()}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>This project is no longer available.</T>
            </p>
          }
        >
          <div class="v2-code-project-editor">
            <label class="v2-code-project-field" for={nameId}>
              <span>
                <T>Name</T>
              </span>
              <input
                id={nameId}
                class="v2-code-repo-search"
                value={name()}
                maxlength={120}
                onInput={(event) => setName(event.currentTarget.value)}
              />
            </label>
            <label class="v2-code-project-field" for={descriptionId}>
              <span>
                <T>Description</T>
              </span>
              <input
                id={descriptionId}
                class="v2-code-repo-search"
                value={description()}
                maxlength={400}
                placeholder={t(msg("Optional"))}
                onInput={(event) => setDescription(event.currentTarget.value)}
              />
            </label>

            <section aria-label={t(msg("Repositories"))}>
              <h3 class="v2-code-project-heading">
                <T>Repositories</T>
              </h3>
              <ul class="v2-code-project-list">
                <For each={repos()}>
                  {(url) => (
                    <li class="v2-code-project-item">
                      <span>{repoRefFromUrl(url).fullName}</span>
                      <button
                        type="button"
                        class="v2-studio-icon-button"
                        aria-label={t(msg("Remove {{name}}"), {
                          name: repoRefFromUrl(url).fullName,
                        })}
                        onClick={() =>
                          setRepos((current) =>
                            current.filter((entry) => entry !== url)
                          )
                        }
                      >
                        <V2Icon name="close" size={14} />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <form
                class="v2-code-project-add"
                onSubmit={(event) => {
                  event.preventDefault()
                  addRepo()
                }}
              >
                <input
                  class="v2-code-repo-search"
                  value={repoInput()}
                  placeholder={t(msg("owner/name or a GitHub URL"))}
                  aria-label={t(msg("Add a repository"))}
                  onInput={(event) => setRepoInput(event.currentTarget.value)}
                />
                <Button type="submit" variant="outline" size="sm">
                  <T>Add</T>
                </Button>
              </form>
            </section>

            <section aria-label={t(msg("Apps"))}>
              <h3 class="v2-code-project-heading">
                <T>Apps</T>
              </h3>
              <Show
                when={connectedApps().length > 0}
                fallback={
                  <p class="v2-code-repo-note">
                    <T>Connect apps in Connections to add them here.</T>
                  </p>
                }
              >
                <div class="v2-code-project-apps">
                  <For each={connectedApps()}>
                    {(app) => (
                      <button
                        type="button"
                        class="v2-code-project-app"
                        aria-pressed={
                          hasResource("app", app.slug) ? "true" : "false"
                        }
                        onClick={() => toggleApp(app.slug, app.name)}
                      >
                        <Show when={app.iconUrl}>
                          <img
                            src={app.iconUrl}
                            alt=""
                            width={16}
                            height={16}
                          />
                        </Show>
                        <span>{app.name}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </section>

            <section aria-label={t(msg("Files"))}>
              <h3 class="v2-code-project-heading">
                <T>Files</T>
              </h3>
              <ul class="v2-code-project-list">
                <For each={files_()}>
                  {(resource) => (
                    <li class="v2-code-project-item">
                      <span>{resource.label || resource.ref}</span>
                      <button
                        type="button"
                        class="v2-studio-icon-button"
                        aria-label={t(msg("Remove {{name}}"), {
                          name: resource.label || resource.ref,
                        })}
                        onClick={() => removeResource(resource)}
                      >
                        <V2Icon name="close" size={14} />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <input
                class="v2-code-repo-search"
                value={fileQuery()}
                placeholder={t(msg("Search your Ditto files"))}
                aria-label={t(msg("Search your Ditto files"))}
                onInput={(event) => setFileQuery(event.currentTarget.value)}
              />
              <ul class="v2-code-project-list">
                <For each={fileMatches()}>
                  {(file) => (
                    <li>
                      <button
                        type="button"
                        class="v2-code-repo-option"
                        onClick={() => {
                          setResources((current) => [
                            ...current,
                            {
                              kind: "artifact",
                              ref: file.id,
                              label: file.title || file.path,
                            },
                          ])
                          setFileQuery("")
                        }}
                      >
                        <span class="v2-code-repo-option-name">
                          {file.title || file.path}
                        </span>
                        <span class="v2-code-repo-option-meta">
                          {file.path}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          </div>
        </Show>
        <DialogFooter class="gap-2">
          <Button variant="outline" onClick={() => props.onClose()}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!project() || saving()}
            aria-busy={saving() ? "true" : "false"}
            onClick={() => void save()}
            data-testid="code-project-save"
          >
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
