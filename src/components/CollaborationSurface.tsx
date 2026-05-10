import {
  Bot,
  Building2,
  CircleDot,
  FolderKanban,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch,
} from "solid-js"
import type {
  CollaborationAgent,
  Org,
  OrgMembership,
  Project,
  ResourceACL,
} from "@/api/collaboration"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  useAgentACL,
  useAgentResources,
  useCollaborationAgents,
  useCollaborationOrgs,
  useCollaborationProjects,
  useCreateCollaborationAgent,
  useCreateOrg,
  useCreateOrgMember,
  useCreateProject,
  useDeleteOrgMember,
  useDeleteProject,
  useGrantAgentACL,
  useGrantAgentResource,
  useGrantProjectACL,
  useOrgMembers,
  useProjectACL,
  useRevokeAgentACL,
  useRevokeAgentResource,
  useRevokeProjectACL,
  useUpdateAgentACL,
  useUpdateCollaborationAgent,
  useUpdateOrg,
  useUpdateOrgMember,
  useUpdateProject,
  useUpdateProjectACL,
} from "@/hooks/useCollaboration"
import { useThreads } from "@/hooks/useThreads"
import { requestThreadView } from "@/hooks/useHomeScreen"
import { cn } from "@/lib/utils"

type CollaborationTab = "projects" | "agents" | "orgs"

const tabs: Array<{
  id: CollaborationTab
  label: string
  icon: Component<{ class?: string }>
}> = [
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "orgs", label: "Orgs", icon: Building2 },
]

const projectRoles = ["viewer", "commenter", "editor", "admin", "owner"]
const agentRoles = ["viewer", "participant", "editor", "admin", "owner"]
const orgRoles = ["viewer", "member", "admin", "owner"]
const agentResourceRoles = ["runner", "viewer", "editor", "admin", "owner"]
const subjectTypes = ["user", "org", "agent"] as const

const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

const formatTimestamp = (value: string) => {
  if (!value) return "No activity yet"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "No activity yet"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

const subjectLabel = (
  acl: ResourceACL,
  orgs: Org[],
  agents: CollaborationAgent[]
) => {
  if (acl.subjectType === "user") return acl.subjectUserID || "User"
  if (acl.subjectType === "org") {
    return orgs.find((org) => org.id === acl.subjectOrgID)?.name || "Org"
  }
  if (acl.subjectType === "agent") {
    return (
      agents.find((agent) => agent.uuid === acl.subjectAgentUUID)?.title ||
      "Agent"
    )
  }
  return "Subject"
}

const projectLabel = (acl: ResourceACL, projects: Project[]) =>
  projects.find((project) => project.id === acl.resourceID)?.title ||
  acl.resourceID

const ownerLabel = (project: Project, orgs: Org[]) => {
  if (project.ownerType === "org") {
    return orgs.find((org) => org.id === project.orgID)?.name || "Org"
  }
  return "Personal"
}

const emptyText = (value: string, fallback = "None") => value.trim() || fallback

const selectClass =
  "h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary/35"

export default function CollaborationSurface() {
  const [activeTab, setActiveTab] = createSignal<CollaborationTab>("projects")
  const [selectedProjectId, setSelectedProjectId] = createSignal<string | null>(
    null
  )
  const [selectedAgentId, setSelectedAgentId] = createSignal<string | null>(
    null
  )
  const [selectedOrgId, setSelectedOrgId] = createSignal<string | null>(null)

  const projectsQuery = useCollaborationProjects()
  const agentsQuery = useCollaborationAgents()
  const orgsQuery = useCollaborationOrgs()

  const projects = createMemo(() => projectsQuery.data?.items ?? [])
  const agents = createMemo(() => agentsQuery.data?.items ?? [])
  const orgs = createMemo(() => orgsQuery.data?.items ?? [])

  createEffect(() => {
    const projectItems = projects()
    if (!selectedProjectId() && projectItems.length > 0) {
      setSelectedProjectId(projectItems[0].id)
    }
    if (
      selectedProjectId() &&
      !projectItems.some((item) => item.id === selectedProjectId())
    ) {
      setSelectedProjectId(projectItems[0]?.id ?? null)
    }
  })

  createEffect(() => {
    const agentItems = agents()
    if (!selectedAgentId() && agentItems.length > 0) {
      setSelectedAgentId(agentItems[0].id)
    }
    if (
      selectedAgentId() &&
      !agentItems.some((item) => item.id === selectedAgentId())
    ) {
      setSelectedAgentId(agentItems[0]?.id ?? null)
    }
  })

  createEffect(() => {
    const orgItems = orgs()
    if (!selectedOrgId() && orgItems.length > 0) {
      setSelectedOrgId(orgItems[0].id)
    }
    if (
      selectedOrgId() &&
      !orgItems.some((item) => item.id === selectedOrgId())
    ) {
      setSelectedOrgId(orgItems[0]?.id ?? null)
    }
  })

  const selectedProject = createMemo(
    () =>
      projects().find((project) => project.id === selectedProjectId()) ?? null
  )
  const selectedAgent = createMemo(
    () => agents().find((agent) => agent.id === selectedAgentId()) ?? null
  )
  const selectedOrg = createMemo(
    () => orgs().find((org) => org.id === selectedOrgId()) ?? null
  )

  const refreshAll = () => {
    void projectsQuery.refetch()
    void agentsQuery.refetch()
    void orgsQuery.refetch()
  }

  const isLoading = createMemo(
    () =>
      projectsQuery.isLoading || agentsQuery.isLoading || orgsQuery.isLoading
  )

  return (
    <section
      class="main-surface-shell"
      aria-label="Projects and collaboration"
      data-main-surface="projects"
    >
      <div class="main-surface-header">
        <div class="flex min-w-0 items-center gap-3">
          <FolderKanban class="h-5 w-5 text-primary" />
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Workspaces
            </p>
            <h1 class="truncate font-serif text-xl font-bold text-foreground">
              Projects
            </h1>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="text-muted-foreground"
          onClick={refreshAll}
          disabled={isLoading()}
        >
          <RefreshCw class={cn("h-4 w-4", isLoading() && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div class="main-surface-body overflow-hidden">
        <div class="flex h-full min-h-0 flex-col bg-background md:flex-row">
          <aside class="shrink-0 border-b border-border bg-muted/15 md:w-72 md:border-b-0 md:border-r">
            <div class="grid grid-cols-3 gap-1 p-2 md:grid-cols-1">
              <For each={tabs}>
                {(tab) => {
                  const Icon = tab.icon
                  return (
                    <button
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      class={cn(
                        "flex h-10 items-center justify-center gap-2 rounded-md px-2 text-sm font-medium transition-colors md:justify-start",
                        activeTab() === tab.id
                          ? "bg-card text-foreground shadow-paper ring-1 ring-border"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                      aria-current={activeTab() === tab.id ? "page" : undefined}
                    >
                      <Icon class="h-4 w-4" />
                      <span>{tab.label}</span>
                    </button>
                  )
                }}
              </For>
            </div>

            <Switch>
              <Match when={activeTab() === "projects"}>
                <EntityList
                  loading={projectsQuery.isLoading}
                  isEmpty={projects().length === 0}
                  emptyTitle="No projects yet"
                  emptyBody="Create one to group agents, goals, and shared access."
                >
                  <For each={projects()}>
                    {(project) => (
                      <ProjectListItem
                        project={project}
                        orgs={orgs()}
                        selected={selectedProjectId() === project.id}
                        onClick={() => setSelectedProjectId(project.id)}
                      />
                    )}
                  </For>
                </EntityList>
              </Match>

              <Match when={activeTab() === "agents"}>
                <EntityList
                  loading={agentsQuery.isLoading}
                  isEmpty={agents().length === 0}
                  emptyTitle="No v5 agents yet"
                  emptyBody="New shared agents appear here as the backend migrates."
                >
                  <For each={agents()}>
                    {(agent) => (
                      <AgentListItem
                        agent={agent}
                        orgs={orgs()}
                        selected={selectedAgentId() === agent.id}
                        onClick={() => setSelectedAgentId(agent.id)}
                      />
                    )}
                  </For>
                </EntityList>
              </Match>

              <Match when={activeTab() === "orgs"}>
                <EntityList
                  loading={orgsQuery.isLoading}
                  isEmpty={orgs().length === 0}
                  emptyTitle="No orgs yet"
                  emptyBody="Create an org before adding org-owned projects or agents."
                >
                  <For each={orgs()}>
                    {(org) => (
                      <button
                        type="button"
                        onClick={() => setSelectedOrgId(org.id)}
                        class={cn(
                          "w-full rounded-md px-3 py-2 text-left transition-colors",
                          selectedOrgId() === org.id
                            ? "bg-card shadow-paper ring-1 ring-border"
                            : "hover:bg-muted"
                        )}
                      >
                        <div class="flex items-center gap-2">
                          <Building2 class="h-4 w-4 text-primary" />
                          <span class="min-w-0 truncate text-sm font-medium text-foreground">
                            {org.name}
                          </span>
                        </div>
                        <p class="mt-0.5 truncate pl-6 text-xs text-muted-foreground">
                          {org.slug}
                        </p>
                      </button>
                    )}
                  </For>
                </EntityList>
              </Match>
            </Switch>
          </aside>

          <main class="min-w-0 flex-1 overflow-y-auto p-3 sm:p-4">
            <Switch>
              <Match when={activeTab() === "projects"}>
                <ProjectsPanel
                  selectedProject={selectedProject()}
                  selectedProjectId={selectedProjectId}
                  orgs={orgs()}
                  agents={agents()}
                />
              </Match>
              <Match when={activeTab() === "agents"}>
                <AgentsPanel
                  selectedAgent={selectedAgent()}
                  selectedAgentId={selectedAgentId}
                  orgs={orgs()}
                  projects={projects()}
                />
              </Match>
              <Match when={activeTab() === "orgs"}>
                <OrgsPanel
                  selectedOrg={selectedOrg()}
                  selectedOrgId={selectedOrgId}
                />
              </Match>
            </Switch>
          </main>
        </div>
      </div>
    </section>
  )
}

function EntityList(props: {
  loading: boolean
  isEmpty: boolean
  emptyTitle: string
  emptyBody: string
  children: JSX.Element
}) {
  return (
    <div class="max-h-64 space-y-1 overflow-y-auto p-2 md:max-h-none">
      <Show
        when={!props.loading}
        fallback={
          <div class="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading
          </div>
        }
      >
        <Show
          when={!props.isEmpty}
          fallback={
            <div class="px-3 py-6 text-sm">
              <p class="font-medium text-foreground">{props.emptyTitle}</p>
              <p class="mt-1 text-xs leading-5 text-muted-foreground">
                {props.emptyBody}
              </p>
            </div>
          }
        >
          {props.children}
        </Show>
      </Show>
    </div>
  )
}

function ProjectListItem(props: {
  project: Project
  orgs: Org[]
  selected: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "w-full rounded-md px-3 py-2 text-left transition-colors",
        props.selected
          ? "bg-card shadow-paper ring-1 ring-border"
          : "hover:bg-muted"
      )}
    >
      <div class="flex items-center gap-2">
        <FolderKanban class="h-4 w-4 text-primary" />
        <span class="min-w-0 truncate text-sm font-medium text-foreground">
          {props.project.title}
        </span>
      </div>
      <div class="mt-1 flex items-center gap-1.5 pl-6">
        <Badge variant="outline" class="max-w-24 truncate text-[10px]">
          {props.project.visibility}
        </Badge>
        <span class="min-w-0 truncate text-xs text-muted-foreground">
          {ownerLabel(props.project, props.orgs)}
        </span>
      </div>
    </button>
  )
}

function AgentListItem(props: {
  agent: CollaborationAgent
  orgs: Org[]
  selected: boolean
  onClick: () => void
}) {
  const orgName = () =>
    props.orgs.find((org) => org.id === props.agent.ownerOrgID)?.name || "Org"

  return (
    <button
      type="button"
      onClick={props.onClick}
      class={cn(
        "w-full rounded-md px-3 py-2 text-left transition-colors",
        props.selected
          ? "bg-card shadow-paper ring-1 ring-border"
          : "hover:bg-muted"
      )}
    >
      <div class="flex items-center gap-2">
        <AgentAvatar agent={props.agent} size="sm" />
        <span class="min-w-0 truncate text-sm font-medium text-foreground">
          {props.agent.title || "Untitled agent"}
        </span>
      </div>
      <p class="mt-1 truncate pl-8 text-xs text-muted-foreground">
        {props.agent.ownerType === "org" ? orgName() : "Personal"} ·{" "}
        {formatTimestamp(props.agent.updatedAt)}
      </p>
    </button>
  )
}

function ProjectsPanel(props: {
  selectedProject: Project | null
  selectedProjectId: () => string | null
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateProjectPanel orgs={props.orgs} agents={props.agents} />
        <Show
          when={props.selectedProject}
          fallback={
            <EmptyDetail
              icon={FolderKanban}
              title="Select a project"
              body="Project details, direct grants, and default agents appear here."
            />
          }
        >
          {(project) => (
            <ProjectDetail
              project={project()}
              orgs={props.orgs}
              agents={props.agents}
            />
          )}
        </Show>
      </div>
      <ProjectAccessPanel
        project={props.selectedProject}
        projectId={props.selectedProjectId}
        orgs={props.orgs}
        agents={props.agents}
      />
    </div>
  )
}

function CreateProjectPanel(props: {
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  const createProjectMutation = useCreateProject()
  const [title, setTitle] = createSignal("")
  const [slug, setSlug] = createSignal("")
  const [slugTouched, setSlugTouched] = createSignal(false)
  const [ownerType, setOwnerType] = createSignal<"user" | "org">("user")
  const [orgId, setOrgId] = createSignal("")
  const [visibility, setVisibility] = createSignal<
    "private" | "shared" | "org"
  >("private")
  const [defaultAgentId, setDefaultAgentId] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [goals, setGoals] = createSignal("")

  const canSubmit = createMemo(
    () =>
      title().trim().length > 0 &&
      slug().trim().length > 0 &&
      (ownerType() === "user" || orgId().trim().length > 0)
  )

  const submit = async () => {
    if (!canSubmit()) return
    const created = await createProjectMutation.mutateAsync({
      ownerType: ownerType(),
      orgID: ownerType() === "org" ? orgId() : undefined,
      title: title().trim(),
      slug: slug().trim(),
      description: description().trim(),
      goals: goals().trim(),
      visibility: visibility(),
      defaultAgentID: defaultAgentId() || undefined,
    })
    setTitle("")
    setSlug("")
    setSlugTouched(false)
    setDescription("")
    setGoals("")
    setDefaultAgentId("")
    return created
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Plus class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New project</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input
            value={title()}
            onInput={(event) => {
              const next = event.currentTarget.value
              setTitle(next)
              if (!slugTouched()) setSlug(slugify(next))
            }}
            placeholder="Launch workspace"
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => {
              setSlugTouched(true)
              setSlug(slugify(event.currentTarget.value))
            }}
            placeholder="launch-workspace"
          />
        </Field>
        <Field label="Owner">
          <select
            class={selectClass}
            value={ownerType()}
            onChange={(event) =>
              setOwnerType(event.currentTarget.value as "user" | "org")
            }
          >
            <option value="user">Personal</option>
            <option value="org">Org</option>
          </select>
        </Field>
        <Show when={ownerType() === "org"}>
          <Field label="Org">
            <select
              class={selectClass}
              value={orgId()}
              onChange={(event) => setOrgId(event.currentTarget.value)}
            >
              <option value="">Choose org</option>
              <For each={props.orgs}>
                {(org) => <option value={org.id}>{org.name}</option>}
              </For>
            </select>
          </Field>
        </Show>
        <Field label="Visibility">
          <select
            class={selectClass}
            value={visibility()}
            onChange={(event) =>
              setVisibility(
                event.currentTarget.value as "private" | "shared" | "org"
              )
            }
          >
            <option value="private">Private</option>
            <option value="shared">Shared by ACL</option>
            <option value="org">Visible to org</option>
          </select>
        </Field>
        <Field label="Default agent">
          <select
            class={selectClass}
            value={defaultAgentId()}
            onChange={(event) => setDefaultAgentId(event.currentTarget.value)}
          >
            <option value="">None</option>
            <For each={props.agents}>
              {(agent) => <option value={agent.id}>{agent.title}</option>}
            </For>
          </select>
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            placeholder="What this project is for"
          />
        </Field>
        <Field label="Goals" class="sm:col-span-2">
          <Textarea
            value={goals()}
            onInput={(event) => setGoals(event.currentTarget.value)}
            class="min-h-20 border border-input bg-background shadow-xs"
            placeholder="Outcome, constraints, and current priority"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={!canSubmit() || createProjectMutation.isPending}
        >
          <Show
            when={createProjectMutation.isPending}
            fallback={<Plus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Create project
        </Button>
      </div>
    </section>
  )
}

function ProjectDetail(props: {
  project: Project
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  const updateProjectMutation = useUpdateProject()
  const deleteProjectMutation = useDeleteProject()
  const [title, setTitle] = createSignal(props.project.title)
  const [slug, setSlug] = createSignal(props.project.slug)
  const [description, setDescription] = createSignal(props.project.description)
  const [goals, setGoals] = createSignal(props.project.goals)
  const [visibility, setVisibility] = createSignal(props.project.visibility)
  const [defaultAgentUUID, setDefaultAgentUUID] = createSignal(
    props.project.defaultAgentUUID
  )

  createEffect(() => {
    setTitle(props.project.title)
    setSlug(props.project.slug)
    setDescription(props.project.description)
    setGoals(props.project.goals)
    setVisibility(props.project.visibility)
    setDefaultAgentUUID(props.project.defaultAgentUUID)
  })

  const save = async () => {
    await updateProjectMutation.mutateAsync({
      projectId: props.project.id,
      title: title().trim(),
      slug: slug().trim(),
      description: description().trim(),
      goals: goals().trim(),
      visibility: visibility() as "private" | "shared" | "org",
      defaultAgentUUID: defaultAgentUUID(),
    })
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="truncate text-base font-semibold text-foreground">
              {props.project.title}
            </h2>
            <Badge variant="outline">{props.project.visibility}</Badge>
            <Badge variant="secondary">
              {ownerLabel(props.project, props.orgs)}
            </Badge>
          </div>
          <p class="mt-1 text-xs text-muted-foreground">
            Updated {formatTimestamp(props.project.updatedAt)}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive"
          onClick={() => deleteProjectMutation.mutate(props.project.id)}
          disabled={deleteProjectMutation.isPending}
        >
          <Trash2 class="h-4 w-4" />
          Archive
        </Button>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Title">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => setSlug(slugify(event.currentTarget.value))}
          />
        </Field>
        <Field label="Visibility">
          <select
            class={selectClass}
            value={visibility()}
            onChange={(event) => setVisibility(event.currentTarget.value)}
          >
            <option value="private">Private</option>
            <option value="shared">Shared by ACL</option>
            <option value="org">Visible to org</option>
          </select>
        </Field>
        <Field label="Default agent">
          <select
            class={selectClass}
            value={defaultAgentUUID()}
            onChange={(event) => setDefaultAgentUUID(event.currentTarget.value)}
          >
            <option value="">None</option>
            <For each={props.agents}>
              {(agent) => (
                <option value={agent.uuid} disabled={!agent.uuid}>
                  {agent.title}
                </option>
              )}
            </For>
          </select>
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
        <Field label="Goals" class="sm:col-span-2">
          <Textarea
            value={goals()}
            onInput={(event) => setGoals(event.currentTarget.value)}
            class="min-h-28 border border-input bg-background shadow-xs"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={save}
          disabled={updateProjectMutation.isPending}
        >
          <Show
            when={updateProjectMutation.isPending}
            fallback={<Save class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Save project
        </Button>
      </div>
    </section>
  )
}

function ProjectAccessPanel(props: {
  project: Project | null
  projectId: () => string | null
  orgs: Org[]
  agents: CollaborationAgent[]
}) {
  const projectACLQuery = useProjectACL(props.projectId)
  const grantProjectACLMutation = useGrantProjectACL()
  const updateProjectACLMutation = useUpdateProjectACL()
  const revokeProjectACLMutation = useRevokeProjectACL()
  const [subjectType, setSubjectType] =
    createSignal<(typeof subjectTypes)[number]>("user")
  const [subjectUserID, setSubjectUserID] = createSignal("")
  const [subjectOrgID, setSubjectOrgID] = createSignal("")
  const [subjectAgentID, setSubjectAgentID] = createSignal("")
  const [role, setRole] = createSignal("viewer")

  const canGrant = createMemo(() => {
    if (!props.project) return false
    if (subjectType() === "user") return subjectUserID().trim().length > 0
    if (subjectType() === "org") return subjectOrgID().trim().length > 0
    return subjectAgentID().trim().length > 0
  })

  const grant = async () => {
    const project = props.project
    if (!project || !canGrant()) return
    await grantProjectACLMutation.mutateAsync({
      projectId: project.id,
      subjectType: subjectType(),
      subjectUserID: subjectType() === "user" ? subjectUserID().trim() : "",
      subjectOrgID: subjectType() === "org" ? subjectOrgID() : "",
      subjectAgentID: subjectType() === "agent" ? subjectAgentID() : "",
      role: role(),
    })
    setSubjectUserID("")
    setSubjectOrgID("")
    setSubjectAgentID("")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Shield class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Project access</h2>
      </div>
      <Show
        when={props.project}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select a project to view direct ACL grants.
          </p>
        }
      >
        <div class="mt-4 space-y-3">
          <div class="grid gap-2">
            <Field label="Subject type">
              <select
                class={selectClass}
                value={subjectType()}
                onChange={(event) =>
                  setSubjectType(
                    event.currentTarget.value as "user" | "org" | "agent"
                  )
                }
              >
                <For each={subjectTypes}>
                  {(type) => <option value={type}>{type}</option>}
                </For>
              </select>
            </Field>

            <Switch>
              <Match when={subjectType() === "user"}>
                <Field label="User ID">
                  <Input
                    value={subjectUserID()}
                    onInput={(event) =>
                      setSubjectUserID(event.currentTarget.value)
                    }
                    placeholder="firebase_uid"
                  />
                </Field>
              </Match>
              <Match when={subjectType() === "org"}>
                <Field label="Org">
                  <select
                    class={selectClass}
                    value={subjectOrgID()}
                    onChange={(event) =>
                      setSubjectOrgID(event.currentTarget.value)
                    }
                  >
                    <option value="">Choose org</option>
                    <For each={props.orgs}>
                      {(org) => <option value={org.id}>{org.name}</option>}
                    </For>
                  </select>
                </Field>
              </Match>
              <Match when={subjectType() === "agent"}>
                <Field label="Agent">
                  <select
                    class={selectClass}
                    value={subjectAgentID()}
                    onChange={(event) =>
                      setSubjectAgentID(event.currentTarget.value)
                    }
                  >
                    <option value="">Choose agent</option>
                    <For each={props.agents}>
                      {(agent) => (
                        <option value={agent.id}>{agent.title}</option>
                      )}
                    </For>
                  </select>
                </Field>
              </Match>
            </Switch>

            <Field label="Role">
              <select
                class={selectClass}
                value={role()}
                onChange={(event) => setRole(event.currentTarget.value)}
              >
                <For each={projectRoles}>
                  {(item) => <option value={item}>{item}</option>}
                </For>
              </select>
            </Field>

            <Button
              size="sm"
              onClick={grant}
              disabled={!canGrant() || grantProjectACLMutation.isPending}
            >
              <UserPlus class="h-4 w-4" />
              Grant access
            </Button>
          </div>

          <ACLList
            items={projectACLQuery.data?.items ?? []}
            loading={projectACLQuery.isLoading}
            emptyLabel="No direct grants"
            labelFor={(acl) => subjectLabel(acl, props.orgs, props.agents)}
            roles={projectRoles}
            onUpdateRole={(acl, nextRole) =>
              updateProjectACLMutation.mutate({
                projectId: props.project?.id ?? "",
                aclId: acl.id,
                role: nextRole,
              })
            }
            onRevoke={(acl) =>
              revokeProjectACLMutation.mutate({
                projectId: props.project?.id ?? "",
                aclId: acl.id,
              })
            }
          />
        </div>
      </Show>
    </section>
  )
}

function AgentsPanel(props: {
  selectedAgent: CollaborationAgent | null
  selectedAgentId: () => string | null
  orgs: Org[]
  projects: Project[]
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateAgentPanel orgs={props.orgs} />
        <Show
          when={props.selectedAgent}
          fallback={
            <EmptyDetail
              icon={Bot}
              title="Select an agent"
              body="Agent sharing and project runner grants appear here."
            />
          }
        >
          {(agent) => <AgentDetail agent={agent()} orgs={props.orgs} />}
        </Show>
      </div>
      <AgentAccessPanel
        agent={props.selectedAgent}
        agentId={props.selectedAgentId}
        orgs={props.orgs}
        projects={props.projects}
      />
    </div>
  )
}

function CreateAgentPanel(props: { orgs: Org[] }) {
  const createAgentMutation = useCreateCollaborationAgent()
  const [title, setTitle] = createSignal("")
  const [ownerType, setOwnerType] = createSignal<"user" | "org">("user")
  const [orgId, setOrgId] = createSignal("")
  const canSubmit = createMemo(
    () =>
      title().trim().length > 0 &&
      (ownerType() === "user" || orgId().trim().length > 0)
  )

  const submit = async () => {
    if (!canSubmit()) return
    await createAgentMutation.mutateAsync({
      title: title().trim(),
      ownerType: ownerType(),
      orgID: ownerType() === "org" ? orgId() : undefined,
    })
    setTitle("")
    setOwnerType("user")
    setOrgId("")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Bot class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New agent</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
            placeholder="Research agent"
          />
        </Field>
        <Field label="Owner">
          <select
            class={selectClass}
            value={ownerType()}
            onChange={(event) =>
              setOwnerType(event.currentTarget.value as "user" | "org")
            }
          >
            <option value="user">Personal</option>
            <option value="org">Org</option>
          </select>
        </Field>
        <Show when={ownerType() === "org"}>
          <Field label="Org" class="sm:col-span-2">
            <select
              class={selectClass}
              value={orgId()}
              onChange={(event) => setOrgId(event.currentTarget.value)}
            >
              <option value="">Choose org</option>
              <For each={props.orgs}>
                {(org) => <option value={org.id}>{org.name}</option>}
              </For>
            </select>
          </Field>
        </Show>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={!canSubmit() || createAgentMutation.isPending}
        >
          <Plus class="h-4 w-4" />
          Create agent
        </Button>
      </div>
    </section>
  )
}

function AgentDetail(props: { agent: CollaborationAgent; orgs: Org[] }) {
  const updateAgentMutation = useUpdateCollaborationAgent()
  const { setActiveThreadId } = useThreads()
  const [title, setTitle] = createSignal(props.agent.title)

  createEffect(() => setTitle(props.agent.title))

  const orgName = () =>
    props.orgs.find((org) => org.id === props.agent.ownerOrgID)?.name || "Org"

  const openAgent = () => {
    setActiveThreadId(props.agent.mainThreadID || props.agent.id)
    requestThreadView()
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <AgentAvatar agent={props.agent} size="lg" />
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="truncate text-base font-semibold text-foreground">
                {props.agent.title}
              </h2>
              <Badge variant="secondary">
                {props.agent.ownerType === "org" ? orgName() : "Personal"}
              </Badge>
            </div>
            <p class="mt-1 truncate text-xs text-muted-foreground">
              UUID {emptyText(props.agent.uuid, "pending")} · Updated{" "}
              {formatTimestamp(props.agent.updatedAt)}
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={openAgent}>
          <CircleDot class="h-4 w-4" />
          Open
        </Button>
      </div>

      <div class="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="Name">
          <Input
            value={title()}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />
        </Field>
        <div class="flex items-end">
          <Button
            size="sm"
            onClick={() =>
              updateAgentMutation.mutate({
                agentId: props.agent.id,
                title: title().trim(),
              })
            }
            disabled={
              updateAgentMutation.isPending || title().trim().length === 0
            }
          >
            <Save class="h-4 w-4" />
            Save
          </Button>
        </div>
      </div>
    </section>
  )
}

function AgentAccessPanel(props: {
  agent: CollaborationAgent | null
  agentId: () => string | null
  orgs: Org[]
  projects: Project[]
}) {
  const agentACLQuery = useAgentACL(props.agentId)
  const agentResourcesQuery = useAgentResources(props.agentId)
  const grantAgentACLMutation = useGrantAgentACL()
  const updateAgentACLMutation = useUpdateAgentACL()
  const revokeAgentACLMutation = useRevokeAgentACL()
  const grantAgentResourceMutation = useGrantAgentResource()
  const revokeAgentResourceMutation = useRevokeAgentResource()
  const [subjectType, setSubjectType] =
    createSignal<(typeof subjectTypes)[number]>("user")
  const [subjectUserID, setSubjectUserID] = createSignal("")
  const [subjectOrgID, setSubjectOrgID] = createSignal("")
  const [role, setRole] = createSignal("participant")
  const [projectId, setProjectId] = createSignal("")
  const [projectRole, setProjectRole] = createSignal("runner")

  const grantAgentAccess = async () => {
    const agent = props.agent
    if (!agent) return
    await grantAgentACLMutation.mutateAsync({
      agentId: agent.id,
      subjectType: subjectType(),
      subjectUserID: subjectType() === "user" ? subjectUserID().trim() : "",
      subjectOrgID: subjectType() === "org" ? subjectOrgID() : "",
      role: role(),
    })
    setSubjectUserID("")
    setSubjectOrgID("")
  }

  const grantProject = async () => {
    const agent = props.agent
    if (!agent || !projectId()) return
    await grantAgentResourceMutation.mutateAsync({
      agentId: agent.id,
      resourceType: "project",
      resourceID: projectId(),
      role: projectRole() as "runner" | "viewer" | "editor" | "admin" | "owner",
    })
    setProjectId("")
    setProjectRole("runner")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <KeyRound class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Agent access</h2>
      </div>
      <Show
        when={props.agent}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select an agent to manage sharing and project grants.
          </p>
        }
      >
        <div class="mt-4 space-y-5">
          <div class="space-y-2">
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Share agent
            </p>
            <Field label="Subject type">
              <select
                class={selectClass}
                value={subjectType()}
                onChange={(event) =>
                  setSubjectType(
                    event.currentTarget.value as "user" | "org" | "agent"
                  )
                }
              >
                <option value="user">user</option>
                <option value="org">org</option>
              </select>
            </Field>
            <Show
              when={subjectType() === "org"}
              fallback={
                <Field label="User ID">
                  <Input
                    value={subjectUserID()}
                    onInput={(event) =>
                      setSubjectUserID(event.currentTarget.value)
                    }
                    placeholder="firebase_uid"
                  />
                </Field>
              }
            >
              <Field label="Org">
                <select
                  class={selectClass}
                  value={subjectOrgID()}
                  onChange={(event) =>
                    setSubjectOrgID(event.currentTarget.value)
                  }
                >
                  <option value="">Choose org</option>
                  <For each={props.orgs}>
                    {(org) => <option value={org.id}>{org.name}</option>}
                  </For>
                </select>
              </Field>
            </Show>
            <Field label="Role">
              <select
                class={selectClass}
                value={role()}
                onChange={(event) => setRole(event.currentTarget.value)}
              >
                <For each={agentRoles}>
                  {(item) => <option value={item}>{item}</option>}
                </For>
              </select>
            </Field>
            <Button
              size="sm"
              onClick={grantAgentAccess}
              disabled={
                grantAgentACLMutation.isPending ||
                (subjectType() === "user" && !subjectUserID().trim()) ||
                (subjectType() === "org" && !subjectOrgID())
              }
            >
              <UserPlus class="h-4 w-4" />
              Share agent
            </Button>
          </div>

          <ACLList
            items={agentACLQuery.data?.items ?? []}
            loading={agentACLQuery.isLoading}
            emptyLabel="No direct agent grants"
            labelFor={(acl) => subjectLabel(acl, props.orgs, [])}
            roles={agentRoles}
            onUpdateRole={(acl, nextRole) => {
              const agent = props.agent
              if (!agent) return
              updateAgentACLMutation.mutate({
                agentId: agent.id,
                aclId: acl.id,
                role: nextRole,
              })
            }}
            onRevoke={(acl) => {
              const agent = props.agent
              if (!agent) return
              revokeAgentACLMutation.mutate({
                agentId: agent.id,
                aclId: acl.id,
              })
            }}
          />

          <div class="border-t border-border pt-4">
            <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Project grants
            </p>
            <div class="mt-2 grid gap-2">
              <Field label="Project">
                <select
                  class={selectClass}
                  value={projectId()}
                  onChange={(event) => setProjectId(event.currentTarget.value)}
                >
                  <option value="">Choose project</option>
                  <For each={props.projects}>
                    {(project) => (
                      <option value={project.id}>{project.title}</option>
                    )}
                  </For>
                </select>
              </Field>
              <Field label="Role">
                <select
                  class={selectClass}
                  value={projectRole()}
                  onChange={(event) =>
                    setProjectRole(event.currentTarget.value)
                  }
                >
                  <For each={agentResourceRoles}>
                    {(item) => <option value={item}>{item}</option>}
                  </For>
                </select>
              </Field>
              <Button
                size="sm"
                onClick={grantProject}
                disabled={!projectId() || grantAgentResourceMutation.isPending}
              >
                <Link2 class="h-4 w-4" />
                Link project
              </Button>
            </div>
            <ACLList
              items={agentResourcesQuery.data?.items ?? []}
              loading={agentResourcesQuery.isLoading}
              emptyLabel="No linked projects"
              labelFor={(acl) => projectLabel(acl, props.projects)}
              roles={agentResourceRoles}
              onRevoke={(acl) => {
                const agent = props.agent
                if (!agent) return
                revokeAgentResourceMutation.mutate({
                  agentId: agent.id,
                  aclId: acl.id,
                })
              }}
              hideRoleEditor
            />
          </div>
        </div>
      </Show>
    </section>
  )
}

function OrgsPanel(props: {
  selectedOrg: Org | null
  selectedOrgId: () => string | null
}) {
  return (
    <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div class="space-y-4">
        <CreateOrgPanel />
        <Show
          when={props.selectedOrg}
          fallback={
            <EmptyDetail
              icon={Building2}
              title="Select an org"
              body="Org details and member roles appear here."
            />
          }
        >
          {(org) => <OrgDetail org={org()} />}
        </Show>
      </div>
      <OrgMembersPanel org={props.selectedOrg} orgId={props.selectedOrgId} />
    </div>
  )
}

function CreateOrgPanel() {
  const createOrgMutation = useCreateOrg()
  const [name, setName] = createSignal("")
  const [slug, setSlug] = createSignal("")
  const [slugTouched, setSlugTouched] = createSignal(false)
  const [description, setDescription] = createSignal("")

  const submit = async () => {
    if (!name().trim() || !slug().trim()) return
    await createOrgMutation.mutateAsync({
      name: name().trim(),
      slug: slug().trim(),
      description: description().trim(),
    })
    setName("")
    setSlug("")
    setSlugTouched(false)
    setDescription("")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Building2 class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">New org</h2>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={name()}
            onInput={(event) => {
              const next = event.currentTarget.value
              setName(next)
              if (!slugTouched()) setSlug(slugify(next))
            }}
            placeholder="Ditto Labs"
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => {
              setSlugTouched(true)
              setSlug(slugify(event.currentTarget.value))
            }}
            placeholder="ditto-labs"
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
            placeholder="Shared workspace for a team"
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={submit}
          disabled={
            !name().trim() || !slug().trim() || createOrgMutation.isPending
          }
        >
          <Plus class="h-4 w-4" />
          Create org
        </Button>
      </div>
    </section>
  )
}

function OrgDetail(props: { org: Org }) {
  const updateOrgMutation = useUpdateOrg()
  const [name, setName] = createSignal(props.org.name)
  const [slug, setSlug] = createSignal(props.org.slug)
  const [description, setDescription] = createSignal(props.org.description)

  createEffect(() => {
    setName(props.org.name)
    setSlug(props.org.slug)
    setDescription(props.org.description)
  })

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-foreground">
            {props.org.name}
          </h2>
          <p class="mt-1 text-xs text-muted-foreground">
            Created {formatTimestamp(props.org.createdAt)}
          </p>
        </div>
        <Badge variant="outline">{props.org.slug}</Badge>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        <Field label="Slug">
          <Input
            value={slug()}
            onInput={(event) => setSlug(slugify(event.currentTarget.value))}
          />
        </Field>
        <Field label="Description" class="sm:col-span-2">
          <Input
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
      </div>
      <div class="mt-3 flex justify-end">
        <Button
          size="sm"
          onClick={() =>
            updateOrgMutation.mutate({
              orgId: props.org.id,
              name: name().trim(),
              slug: slug().trim(),
              description: description().trim(),
            })
          }
          disabled={
            !name().trim() || !slug().trim() || updateOrgMutation.isPending
          }
        >
          <Save class="h-4 w-4" />
          Save org
        </Button>
      </div>
    </section>
  )
}

function OrgMembersPanel(props: {
  org: Org | null
  orgId: () => string | null
}) {
  const membersQuery = useOrgMembers(props.orgId)
  const createOrgMemberMutation = useCreateOrgMember()
  const updateOrgMemberMutation = useUpdateOrgMember()
  const deleteOrgMemberMutation = useDeleteOrgMember()
  const [userID, setUserID] = createSignal("")
  const [role, setRole] = createSignal("member")

  const addMember = async () => {
    const org = props.org
    if (!org || !userID().trim()) return
    await createOrgMemberMutation.mutateAsync({
      orgId: org.id,
      userID: userID().trim(),
      role: role(),
    })
    setUserID("")
    setRole("member")
  }

  return (
    <section class="rounded-md border border-border bg-card p-4 shadow-paper">
      <div class="flex items-center gap-2">
        <Users class="h-4 w-4 text-primary" />
        <h2 class="text-sm font-semibold text-foreground">Members</h2>
      </div>
      <Show
        when={props.org}
        fallback={
          <p class="mt-3 text-sm leading-6 text-muted-foreground">
            Select an org to manage membership.
          </p>
        }
      >
        <div class="mt-4 space-y-4">
          <div class="grid gap-2">
            <Field label="User ID">
              <Input
                value={userID()}
                onInput={(event) => setUserID(event.currentTarget.value)}
                placeholder="firebase_uid"
              />
            </Field>
            <Field label="Role">
              <select
                class={selectClass}
                value={role()}
                onChange={(event) => setRole(event.currentTarget.value)}
              >
                <For each={orgRoles}>
                  {(item) => <option value={item}>{item}</option>}
                </For>
              </select>
            </Field>
            <Button
              size="sm"
              onClick={addMember}
              disabled={!userID().trim() || createOrgMemberMutation.isPending}
            >
              <UserPlus class="h-4 w-4" />
              Add member
            </Button>
          </div>

          <Show
            when={!membersQuery.isLoading}
            fallback={
              <div class="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 class="h-4 w-4 animate-spin" />
                Loading members
              </div>
            }
          >
            <div class="space-y-2">
              <For
                each={membersQuery.data?.items ?? []}
                fallback={
                  <p class="text-sm text-muted-foreground">No active members</p>
                }
              >
                {(member) => (
                  <OrgMemberRow
                    member={member}
                    onRole={(nextRole) =>
                      updateOrgMemberMutation.mutate({
                        orgId: member.orgID,
                        membershipId: member.id,
                        role: nextRole,
                      })
                    }
                    onRemove={() =>
                      deleteOrgMemberMutation.mutate({
                        orgId: member.orgID,
                        membershipId: member.id,
                      })
                    }
                  />
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function OrgMemberRow(props: {
  member: OrgMembership
  onRole: (role: string) => void
  onRemove: () => void
}) {
  return (
    <div class="rounded-md border border-border bg-background p-2">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-foreground">
            {props.member.userID}
          </p>
          <p class="text-xs text-muted-foreground">{props.member.status}</p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7 text-destructive hover:text-destructive"
          onClick={props.onRemove}
          aria-label={`Remove ${props.member.userID}`}
        >
          <Trash2 class="h-3.5 w-3.5" />
        </Button>
      </div>
      <select
        class={cn(selectClass, "mt-2 w-full")}
        value={props.member.role}
        onChange={(event) => props.onRole(event.currentTarget.value)}
      >
        <For each={orgRoles}>
          {(role) => <option value={role}>{role}</option>}
        </For>
      </select>
    </div>
  )
}

function ACLList(props: {
  items: ResourceACL[]
  loading: boolean
  emptyLabel: string
  roles: string[]
  labelFor: (acl: ResourceACL) => string
  onUpdateRole?: (acl: ResourceACL, role: string) => void
  onRevoke: (acl: ResourceACL) => void
  hideRoleEditor?: boolean
}) {
  return (
    <div class="mt-3 space-y-2">
      <Show
        when={!props.loading}
        fallback={
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading access
          </div>
        }
      >
        <For
          each={props.items}
          fallback={
            <p class="text-sm text-muted-foreground">{props.emptyLabel}</p>
          }
        >
          {(acl) => (
            <div class="rounded-md border border-border bg-background p-2">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium text-foreground">
                    {props.labelFor(acl)}
                  </p>
                  <p class="text-xs text-muted-foreground">
                    {acl.subjectType} · {acl.status}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-7 w-7 text-destructive hover:text-destructive"
                  onClick={() => props.onRevoke(acl)}
                  aria-label={`Revoke ${props.labelFor(acl)}`}
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </Button>
              </div>
              <Show
                when={!props.hideRoleEditor && props.onUpdateRole}
                fallback={
                  <Badge variant="outline" class="mt-2">
                    {acl.role}
                  </Badge>
                }
              >
                <select
                  class={cn(selectClass, "mt-2 w-full")}
                  value={acl.role}
                  onChange={(event) =>
                    props.onUpdateRole?.(acl, event.currentTarget.value)
                  }
                >
                  <For each={props.roles}>
                    {(role) => <option value={role}>{role}</option>}
                  </For>
                </select>
              </Show>
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}

function AgentAvatar(props: { agent: CollaborationAgent; size: "sm" | "lg" }) {
  const initials = () =>
    (props.agent.title || "A")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "A"
  return (
    <div
      class={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-primary ring-1 ring-border",
        props.size === "lg" ? "h-12 w-12" : "h-6 w-6"
      )}
    >
      <Show when={props.agent.profilePictureURL} fallback={initials()}>
        <img
          src={props.agent.profilePictureURL}
          alt=""
          class="h-full w-full object-cover"
        />
      </Show>
    </div>
  )
}

function EmptyDetail(props: {
  icon: Component<{ class?: string }>
  title: string
  body: string
}) {
  const Icon = props.icon
  return (
    <section class="rounded-md border border-dashed border-border bg-card/60 p-8 text-center">
      <Icon class="mx-auto h-8 w-8 text-muted-foreground" />
      <h2 class="mt-3 text-sm font-semibold text-foreground">{props.title}</h2>
      <p class="mx-auto mt-1 max-w-sm text-sm leading-6 text-muted-foreground">
        {props.body}
      </p>
    </section>
  )
}

function Field(props: {
  label: string
  class?: string
  children: JSX.Element
}) {
  return (
    <label class={cn("grid gap-1.5", props.class)}>
      <span class="text-xs font-medium text-muted-foreground">
        {props.label}
      </span>
      {props.children}
    </label>
  )
}
