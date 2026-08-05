import {
  Building2,
  type DittoAppIconProps,
  Globe,
  Loader2,
  Lock,
  Network,
  Trash2,
  UserRoundMinus,
  UserRoundPlus,
  Users,
} from "@/components/v2/V2AppIcons"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Switch as MatchSwitch,
  Show,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { AppResponse, CompanyGraph, GraphShare } from "@/api/appStore"
import {
  friendShareDisplayName,
  knowledgeGraphDisplayName,
  type KnowledgeGraphFriendShare,
  type KnowledgeGraphShareToMe,
  type KnowledgeGraphSubscriber,
  type KnowledgeGraphSubscription,
  shareToMeDisplayName,
  subscriberDisplayName,
} from "@/api/knowledgeGraphs"
import { UsernameAutocomplete } from "@/components/UsernameAutocomplete"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  useAccessibleKnowledgeGraphs,
  useDeleteAccessibleKnowledgeGraph,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  useCompanyGraphs,
  useGraphs,
  useGraphShares,
  useRenameGraphSlug,
  useRevokeGraphShare,
  useShareGraph,
} from "@/hooks/useAppStore"
import { useCompanies } from "@/hooks/useCompanies"
import GraphSwitcher from "@/components/GraphSwitcher"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useActiveGraphKgID, useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import {
  applyOptimisticCompanyShare,
  guestShareDisplayName,
  guestShareInput,
  isProvisionedAppGraph,
  type ManageableCompany,
  managedCompanyIdForKg,
  matchManagedCompanyGraph,
  matchManagedGraph,
} from "@/components/modals/Settings/knowledgeGraphsAccess"
import DedicatedGraphsSection from "@/components/modals/Settings/DedicatedGraphsSection"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import {
  useDismissKnowledgeGraphShare,
  useKnowledgeGraphFriendShares,
  useKnowledgeGraphSharesToMe,
  useKnowledgeGraphSharingSettings,
  useKnowledgeGraphSubscribers,
  useKnowledgeGraphSubscriptions,
  useRevokeKnowledgeGraphFriendShare,
  useShareKnowledgeGraphWithFriend,
  useSubscribableGraphSearch,
  useSubscribeKnowledgeGraph,
  useUnsubscribeKnowledgeGraph,
  useUpdateKnowledgeGraphSharingSettings,
} from "@/hooks/useKnowledgeGraphs"
import { cn } from "@/lib/utils"

function GraphIdentity(props: { graph: KnowledgeGraphSubscription }) {
  return (
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <p class="truncate text-sm font-medium">
          {knowledgeGraphDisplayName(props.graph)}
        </p>
        <Show when={!props.graph.graphEnabled}>
          <Badge variant="outline">No access</Badge>
        </Show>
      </div>
      <p class="truncate text-xs text-muted-foreground">
        @{props.graph.graphUsername}
      </p>
      <Show
        when={!props.graph.graphEnabled}
        fallback={
          <Show when={props.graph.graphDescription}>
            <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
              {props.graph.graphDescription}
            </p>
          </Show>
        }
      >
        {/* Not unpausable by you — the owner controls sharing. */}
        <p class="mt-1 text-xs text-muted-foreground">
          The owner stopped sharing this workspace, so it's excluded from memory
          search. Remove it, or it resumes if they share again.
        </p>
      </Show>
    </div>
  )
}

function SubscriberIdentity(props: { subscriber: KnowledgeGraphSubscriber }) {
  return (
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-medium">
        {subscriberDisplayName(props.subscriber)}
      </p>
      <p class="truncate text-xs text-muted-foreground">
        @{props.subscriber.subscriberUsername}
      </p>
    </div>
  )
}

type Visibility = "private" | "friends" | "public"

// Retained-data-safe read of the owner's graphs list. TanStack RETAINS .data
// when a background refetch fails (status flips to "error" but data keeps the
// last value), so guard on isPending only — an isSuccess guard would collapse
// to [] on a failed poll, misclassifying the active owned graph as foreign and
// blowing away the sharing panel. Exported for tests.
export function retainedOwnedGraphs(query: {
  isPending: boolean
  data?: { graphs?: AppResponse[] }
}): AppResponse[] {
  return query.isPending
    ? []
    : (query.data?.graphs ?? []).filter((a) => !a.archived)
}

// Guard for the sharing panel's visibility writes. Every write path derives
// its payload from query data — persistPublic echoes back title/description
// from the sharing-settings read, and the main-memory make-private flow
// revokes the friend-shares list. Firing from a pending/error default would
// PATCH blank metadata or "revoke" an empty list while the UI claims Private,
// so writes stay disabled until the source queries have actually succeeded.
// Friend shares only participate for main memory (kg === ""); groups never
// touch them. Exported for tests.
export function canEditVisibility(state: {
  kg: string
  settingsSucceeded: boolean
  sharesSucceeded: boolean
}): boolean {
  if (!state.settingsSucceeded) return false
  return state.kg !== "" || state.sharesSucceeded
}

const VISIBILITY_OPTIONS: {
  id: Visibility
  label: string
  icon: Component<DittoAppIconProps>
  description: string
}[] = [
  {
    id: "private",
    label: "Private",
    icon: Lock,
    description: "Only you can access your workspace.",
  },
  {
    id: "friends",
    label: "Specific friends",
    icon: Users,
    description:
      "Only the friends you choose can search and read your workspace.",
  },
  {
    id: "public",
    label: "Public",
    icon: Globe,
    description:
      "Anyone can search and read your workspace, but cannot edit it.",
  },
]

const GROUP_VISIBILITY_OPTIONS = [
  {
    id: "private" as const,
    label: "Restricted",
    icon: Lock,
    description: "Only people and groups with access can open this group.",
  },
  {
    id: "public" as const,
    label: "Public",
    icon: Globe,
    description:
      "Anyone can read this group. Editors listed below can also contribute.",
  },
]

// FriendShareManager is the allow-list shown when sharing with specific friends:
// add a friend by username, see who has access, revoke per-friend.
function FriendShareManager(props: {
  shares: KnowledgeGraphFriendShare[]
  kg: Accessor<string>
}) {
  const sharesQuery = useKnowledgeGraphFriendShares(props.kg)
  const share = useShareKnowledgeGraphWithFriend(props.kg)
  const revoke = useRevokeKnowledgeGraphFriendShare(props.kg)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [username, setUsername] = createSignal("")
  const normalized = () => username().trim().replace(/^@/, "")

  const submit = () => {
    if (!normalized() || share.isPending) return
    share.mutate(normalized(), { onSuccess: () => setUsername("") })
  }

  const confirmRevoke = (s: KnowledgeGraphFriendShare) => {
    showConfirmationDialog({
      title: "Revoke access",
      content: `Revoke workspace access for @${s.friendUsername}?`,
      confirmLabel: "Revoke",
      variant: "destructive",
      onConfirm: () => revoke.mutate(s.friendUsername),
    })
  }

  return (
    <div class="mt-4 space-y-3">
      <div class="flex max-w-md gap-2">
        <UsernameAutocomplete
          value={username()}
          placeholder="@friend"
          onInput={setUsername}
          onSelect={setUsername}
          onEnter={submit}
        />
        <Button disabled={!normalized() || share.isPending} onClick={submit}>
          <Show
            when={share.isPending}
            fallback={<UserRoundPlus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Share
        </Button>
      </div>
      <MatchSwitch>
        <Match when={sharesQuery.isError && props.shares.length === 0}>
          <p class="text-sm text-destructive">Could not load shares.</p>
        </Match>
        <Match when={props.shares.length === 0}>
          <p class="text-sm text-muted-foreground">
            Not shared with any friends yet.
          </p>
        </Match>
        <Match when={props.shares.length > 0}>
          <ul
            class="space-y-2"
            aria-label="Friends your workspace is shared with"
          >
            <For each={props.shares}>
              {(s) => (
                <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium">
                      {friendShareDisplayName(s)}
                    </p>
                    <p class="truncate text-xs text-muted-foreground">
                      @{s.friendUsername}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    class="text-destructive"
                    disabled={revoke.isPending}
                    onClick={() => confirmRevoke(s)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    Revoke
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </div>
  )
}

const GUEST_ROLE_OPTIONS = [
  { value: "viewer", label: "Viewer" },
  { value: "editor", label: "Editor" },
]

const PeopleAccessManager: Component<{ appId: Accessor<string> }> = (props) => {
  const sharesQuery = useGraphShares(props.appId)
  const share = useShareGraph(props.appId)
  const revoke = useRevokeGraphShare(props.appId)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [principal, setPrincipal] = createSignal("")
  const [role, setRole] = createSignal("viewer")
  const [pendingGuest, setPendingGuest] = createSignal<string | null>(null)
  const guests = createMemo(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data?.shares ?? []).filter(
          (entry) => entry.subjectType === "user"
        )
  )
  const normalized = () => principal().trim()

  const addGuest = () => {
    if (!normalized() || share.isPending) return
    share.mutate(
      { ...guestShareInput(normalized()), role: role() },
      { onSuccess: () => setPrincipal("") }
    )
  }

  const updateRole = (guest: GraphShare, nextRole: string) => {
    if (guest.role === nextRole) return
    setPendingGuest(guest.id)
    share.mutate(
      { userUid: guest.subjectId, role: nextRole },
      { onSettled: () => setPendingGuest(null) }
    )
  }

  const removeGuest = (guest: GraphShare) => {
    showConfirmationDialog({
      title: "Remove guest access",
      content: `Remove ${guestShareDisplayName(guest)} from this group?`,
      confirmLabel: "Remove",
      variant: "destructive",
      onConfirm: () => revoke.mutate(guest.id),
    })
  }

  return (
    <div class="space-y-3">
      <div>
        <h4 class="flex items-center gap-1.5 text-sm font-medium">
          <Users class="h-4 w-4" /> Guests
        </h4>
        <p class="mt-1 text-xs text-muted-foreground">
          Add a registered Ditto user without adding them to the company.
        </p>
      </div>
      <div class="flex flex-col gap-2 sm:flex-row">
        <UsernameAutocomplete
          value={principal()}
          placeholder="@username or exact email"
          onInput={setPrincipal}
          onSelect={setPrincipal}
          onEnter={addGuest}
        />
        <select
          class="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-32"
          value={role()}
          onChange={(event) => setRole(event.currentTarget.value)}
          aria-label="Guest access role"
        >
          <For each={GUEST_ROLE_OPTIONS}>
            {(option) => <option value={option.value}>{option.label}</option>}
          </For>
        </select>
        <Button disabled={!normalized() || share.isPending} onClick={addGuest}>
          <Show
            when={share.isPending}
            fallback={<UserRoundPlus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Add
        </Button>
      </div>
      <Show when={sharesQuery.isError && guests().length === 0}>
        <p class="text-sm text-destructive">Could not load guest access.</p>
      </Show>
      <Show when={guests().length > 0}>
        <ul class="space-y-2" aria-label="Guests with access">
          <For each={guests()}>
            {(guest) => (
              <li class="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <p class="truncate text-sm font-medium">
                      {guestShareDisplayName(guest)}
                    </p>
                    <Badge variant="outline">Guest</Badge>
                  </div>
                  <Show when={guest.subjectUsername || guest.subjectEmail}>
                    <p class="truncate text-xs text-muted-foreground">
                      {guest.subjectUsername
                        ? `@${guest.subjectUsername}`
                        : guest.subjectEmail}
                    </p>
                  </Show>
                </div>
                <div class="flex items-center gap-2">
                  <select
                    class="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-32"
                    value={guest.role}
                    disabled={pendingGuest() === guest.id}
                    onChange={(event) =>
                      updateRole(guest, event.currentTarget.value)
                    }
                    aria-label={`Access for ${guestShareDisplayName(guest)}`}
                  >
                    <For each={GUEST_ROLE_OPTIONS}>
                      {(option) => (
                        <option value={option.value}>{option.label}</option>
                      )}
                    </For>
                  </select>
                  <Button
                    size="icon"
                    variant="ghost"
                    class="text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${guestShareDisplayName(guest)}`}
                    disabled={revoke.isPending}
                    onClick={() => removeGuest(guest)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                  </Button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

// CompanyAccessManager is the "Company access" block of the sharing panel
// (Google-Docs "share with a group"): for each company the user belongs to, set
// the company's role on this graph (No access / Viewer / Editor / Admin). Backed
// by resource_acl shares. Members inherit the company's role; Editor+ can mint
// read-write keys, Viewer can mint read-only keys.
const COMPANY_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "none", label: "No access" },
  { value: "viewer", label: "Viewer" },
  { value: "editor", label: "Editor" },
  { value: "admin", label: "Admin" },
]

const CompanyAccessManager: Component<{ appId: Accessor<string> }> = (
  props
) => {
  const companies = useCompanies()
  const sharesQuery = useGraphShares(props.appId)
  const share = useShareGraph(props.appId)
  const revoke = useRevokeGraphShare(props.appId)
  const queryClient = useQueryClient()
  // The per-company change in flight, so only its own selector shows a spinner /
  // disables — the rest stay interactive.
  const [pendingCompany, setPendingCompany] = createSignal<string | null>(null)

  const myCompanies = createMemo(() =>
    companies.isLoading || companies.isPending
      ? []
      : (companies.data?.companies ?? []).filter((c) => c.kind === "company")
  )
  const companyShares = createMemo(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data?.shares ?? []).filter(
          (s) => s.subjectType === "company"
        )
  )
  const shareFor = (companyId: string) =>
    companyShares().find((s) => s.subjectId === companyId)

  // Prefix-matched key (useDittoQuery appends the userId), so optimistic writes
  // and rollback hit the same cache entry the query reads.
  const sharesKey = () => ["graphShares", props.appId()]

  // Wire the selector to the share mutation with an optimistic cache update,
  // a success toast, and rollback + refetch on error. Persistence is the
  // resource_acl grant (upserted server-side), so it survives a refresh.
  const setRole = (companyId: string, role: string) => {
    const existing = shareFor(companyId)
    const current = existing?.role ?? "none"
    if (role === current) return

    const snapshot = queryClient.getQueriesData<{ shares: GraphShare[] }>({
      queryKey: sharesKey(),
    })
    queryClient.setQueriesData<{ shares: GraphShare[] }>(
      { queryKey: sharesKey() },
      (old) =>
        old
          ? {
              ...old,
              shares: applyOptimisticCompanyShare(
                old.shares,
                companyId,
                role,
                `optimistic-${companyId}`
              ),
            }
          : old
    )
    setPendingCompany(companyId)

    const callbacks = {
      onError: () =>
        snapshot.forEach(([key, data]) => queryClient.setQueryData(key, data)),
      onSuccess: () => toast.success("Company access updated"),
      onSettled: () => {
        setPendingCompany(null)
        queryClient.invalidateQueries({ queryKey: sharesKey() })
      },
    }

    if (role === "none") {
      if (existing) revoke.mutate(existing.id, callbacks)
      else setPendingCompany(null)
      return
    }
    share.mutate({ companyId, role }, callbacks)
  }

  return (
    <Show when={myCompanies().length > 0}>
      <div class="space-y-3 border-t border-border/60 pt-3">
        <div>
          <h4 class="flex items-center gap-1.5 text-sm font-medium">
            <Building2 class="h-4 w-4" /> Company access
          </h4>
          <p class="mt-1 text-xs text-muted-foreground">
            Share this workspace with a whole company. Members inherit the role:
            Viewer reads (and can mint read-only keys), Editor reads & writes
            (and can mint read-write keys for their agents).
          </p>
        </div>
        <Show
          when={sharesQuery.isError && companyShares().length === 0}
          fallback={
            <ul class="space-y-2" aria-label="Company access">
              <For each={myCompanies()}>
                {(c) => {
                  const role = () => shareFor(c.id)?.role ?? "none"
                  const pending = () => pendingCompany() === c.id
                  const selectId = `company-access-${c.id}`
                  return (
                    <li class="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium">{c.name}</p>
                        <p class="truncate text-xs text-muted-foreground">
                          @{c.slug}
                        </p>
                      </div>
                      <div class="flex items-center gap-2 sm:shrink-0">
                        <label
                          for={selectId}
                          class="text-xs text-muted-foreground"
                        >
                          Access
                        </label>
                        <div class="relative flex-1 sm:flex-none">
                          <select
                            id={selectId}
                            class="h-9 w-full rounded-md border border-input bg-background px-3 pr-8 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:w-40"
                            value={role()}
                            disabled={pending()}
                            onChange={(e) =>
                              setRole(c.id, e.currentTarget.value)
                            }
                            aria-label={`Company access for ${c.name}`}
                          >
                            <For each={COMPANY_ROLE_OPTIONS}>
                              {(o) => (
                                <option value={o.value}>{o.label}</option>
                              )}
                            </For>
                          </select>
                          <Show when={pending()}>
                            <Loader2 class="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                          </Show>
                        </div>
                      </div>
                    </li>
                  )
                }}
              </For>
            </ul>
          }
        >
          <p class="text-sm text-destructive">Could not load company access.</p>
        </Show>
      </div>
    </Show>
  )
}

// A group is also an ACL principal: members of the selected group inherit its
// role on this group. The backend resolves membership recursively and rejects
// cycles, so nested team structures remain safe.
const GroupAccessManager: Component<{ appId: Accessor<string> }> = (props) => {
  const groupsQuery = useAccessibleKnowledgeGraphs()
  const sharesQuery = useGraphShares(props.appId)
  const share = useShareGraph(props.appId)
  const revoke = useRevokeGraphShare(props.appId)
  const [pendingGroup, setPendingGroup] = createSignal<string | null>(null)

  const groups = createMemo(() =>
    groupsQuery.isLoading || groupsQuery.isPending
      ? []
      : (groupsQuery.data?.knowledgeGraphs ?? []).filter(
          (group) =>
            !group.isMain &&
            group.appID &&
            group.appID !== props.appId() &&
            group.canWrite
        )
  )
  const groupShares = createMemo(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data?.shares ?? []).filter(
          (entry) => entry.subjectType === "graph"
        )
  )
  const shareFor = (kgID: string) =>
    groupShares().find((entry) => entry.subjectId === kgID)

  const setRole = (
    appID: string,
    kgID: string,
    label: string,
    role: string
  ) => {
    const existing = shareFor(kgID)
    if ((existing?.role ?? "none") === role) return
    setPendingGroup(appID)
    const callbacks = {
      onSuccess: () => toast.success(`${label} access updated`),
      onSettled: () => setPendingGroup(null),
    }
    if (role === "none") {
      if (existing) revoke.mutate(existing.id, callbacks)
      else setPendingGroup(null)
      return
    }
    share.mutate({ groupId: appID, role }, callbacks)
  }

  return (
    <Show when={groups().length > 0}>
      <div class="space-y-3 border-t border-border/60 pt-3">
        <div>
          <h4 class="flex items-center gap-1.5 text-sm font-medium">
            <Network class="h-4 w-4" /> Group access
          </h4>
          <p class="mt-1 text-xs text-muted-foreground">
            Give every member of another group a role here. Membership follows
            nested groups automatically.
          </p>
        </div>
        <Show
          when={sharesQuery.isError && groupShares().length === 0}
          fallback={
            <ul class="space-y-2" aria-label="Group access">
              <For each={groups()}>
                {(group) => {
                  const role = () => shareFor(group.kgID)?.role ?? "none"
                  return (
                    <li class="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium">
                          {group.name || group.alias}
                        </p>
                        <p class="truncate text-xs text-muted-foreground">
                          @{group.alias}
                        </p>
                      </div>
                      <select
                        class="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:w-40"
                        value={role()}
                        disabled={pendingGroup() === group.appID}
                        onChange={(event) =>
                          setRole(
                            group.appID,
                            group.kgID,
                            group.name || group.alias,
                            event.currentTarget.value
                          )
                        }
                        aria-label={`Access for ${group.name || group.alias}`}
                      >
                        <For each={COMPANY_ROLE_OPTIONS}>
                          {(option) => (
                            <option value={option.value}>{option.label}</option>
                          )}
                        </For>
                      </select>
                    </li>
                  )
                }}
              </For>
            </ul>
          }
        >
          <p class="text-sm text-destructive">Could not load group access.</p>
        </Show>
      </div>
    </Show>
  )
}

// Exported for tests (zero-mutation guarantees while source queries are
// pending/error); rendered via KnowledgeGraphsTabContent in the app.
export function GraphSharingPanel(props: { kg: Accessor<string> }) {
  const settingsQuery = useKnowledgeGraphSharingSettings(props.kg)
  const updateSettings = useUpdateKnowledgeGraphSharingSettings(props.kg)
  const sharesQuery = useKnowledgeGraphFriendShares(props.kg)
  const revoke = useRevokeKnowledgeGraphFriendShare(props.kg)
  const { showConfirmationDialog } = useConfirmationDialog()

  const shares = createMemo<KnowledgeGraphFriendShare[]>(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data ?? [])
  )
  const isPublic = createMemo(() =>
    settingsQuery.isLoading || settingsQuery.isPending
      ? false
      : (settingsQuery.data?.publicSubscriptionsEnabled ?? false)
  )

  // Mode is derived from server state by default, but an explicit user selection
  // wins. Without that override, choosing "Specific friends" (which saves
  // public=false but has no shares yet) would refetch and re-derive to "private",
  // snapping the selection back. Cleared selections (e.g. a fresh load) fall back
  // to the derived value.
  const derivedMode = (): Visibility =>
    isPublic()
      ? "public"
      : props.kg() === "" && shares().length > 0
        ? "friends"
        : "private"
  const [explicitMode, setExplicitMode] = createSignal<Visibility | null>(null)
  const mode = (): Visibility => explicitMode() ?? derivedMode()

  // ZERO mutations may fire from pending/error-derived defaults: persistPublic
  // echoes settings data back to the server, and the make-private flow revokes
  // the shares list — both need their source query to have actually succeeded.
  // Drives both the radio buttons' disabled state and a defensive guard in
  // selectMode/persistPublic.
  const visibilityWritesReady = () =>
    canEditVisibility({
      kg: props.kg(),
      settingsSucceeded: settingsQuery.isSuccess,
      sharesSucceeded: sharesQuery.isSuccess,
    })

  const persistPublic = (next: boolean) => {
    // Never PATCH from a pending/error read — it would wipe title/description
    // with blanks before the settings read lands.
    if (!settingsQuery.isSuccess) return
    const s = settingsQuery.data
    // Preserve the (now hidden) title/description rather than wiping them; the
    // toggle auto-saves, so there is no Save button.
    updateSettings.mutate({
      publicSubscriptionsEnabled: next,
      title: s?.title ?? "",
      description: s?.description ?? "",
    })
  }

  const selectMode = (next: Visibility) => {
    if (!visibilityWritesReady()) return
    if (next === mode() || updateSettings.isPending) return
    if (props.kg() !== "") {
      setExplicitMode(next === "public" ? "public" : "private")
      persistPublic(next === "public")
      return
    }
    if (next === "public") {
      setExplicitMode("public")
      persistPublic(true)
      return
    }
    if (next === "friends") {
      setExplicitMode("friends")
      if (isPublic()) persistPublic(false)
      return
    }
    // private = nothing shared: turn off public AND revoke existing friend shares.
    const existing = shares()
    const goPrivate = () => {
      setExplicitMode("private")
      if (isPublic()) persistPublic(false)
      existing.forEach((s) => revoke.mutate(s.friendUsername))
    }
    if (existing.length > 0) {
      showConfirmationDialog({
        title: "Make workspace private",
        content: `This stops sharing with ${existing.length} ${
          existing.length === 1 ? "friend" : "friends"
        } and turns off public access. Only you will be able to read your workspace.`,
        confirmLabel: "Make private",
        variant: "destructive",
        onConfirm: goPrivate,
      })
    } else {
      goPrivate()
    }
  }

  const activeDescription = () =>
    (props.kg() === "" ? VISIBILITY_OPTIONS : GROUP_VISIBILITY_OPTIONS).find(
      (option) => option.id === mode()
    )?.description ?? ""

  return (
    <section aria-labelledby="kg-sharing-heading" class="space-y-3">
      <div>
        <h3 id="kg-sharing-heading" class="text-sm font-semibold">
          {props.kg() === "" ? "Graph sharing" : "General access"}
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          {props.kg() === ""
            ? "Choose who can subscribe to your graph as read-only context."
            : "Set whether this group is restricted to people with access or readable by anyone."}
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label="Graph visibility"
        class={cn(
          "grid gap-2",
          props.kg() === "" ? "grid-cols-3" : "grid-cols-2"
        )}
      >
        <For
          each={
            props.kg() === "" ? VISIBILITY_OPTIONS : GROUP_VISIBILITY_OPTIONS
          }
        >
          {(option) => {
            const selected = () => mode() === option.id
            return (
              <button
                type="button"
                role="radio"
                aria-checked={selected()}
                disabled={updateSettings.isPending || !visibilityWritesReady()}
                onClick={() => selectMode(option.id)}
                class={cn(
                  "flex flex-col items-center gap-1.5 rounded-lg border p-3 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                  selected()
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted"
                )}
              >
                <option.icon
                  class={cn("h-5 w-5", selected() && "text-primary")}
                />
                <span class="text-sm font-medium">{option.label}</span>
              </button>
            )
          }}
        </For>
      </div>
      <p class="flex items-center gap-2 text-xs text-muted-foreground">
        <Show when={updateSettings.isPending}>
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
        </Show>
        {activeDescription()}
      </p>

      <Show when={props.kg() === "" && mode() === "friends"}>
        <FriendShareManager shares={shares()} kg={props.kg} />
      </Show>

      {/* Company access (Google-Docs "share with a group") — dedicated graphs
          only; main memory (kg="") has no app to share. */}
      <Show when={props.kg() !== ""}>
        <div class="space-y-3 border-t border-border/60 pt-4">
          <div>
            <h3 class="text-sm font-semibold">People and groups with access</h3>
            <p class="mt-1 text-sm text-muted-foreground">
              Guests only see this group. Company and group access is inherited.
            </p>
          </div>
          <PeopleAccessManager appId={props.kg} />
          <CompanyAccessManager appId={props.kg} />
          <GroupAccessManager appId={props.kg} />
        </div>
      </Show>
    </section>
  )
}

// SharedWithYouPanel is the recipient's consent inbox: graphs a friend has shared
// with you that you haven't accepted or dismissed. Subscribing includes the graph
// in memory search; dismissing hides the invitation. Hidden when empty.
function SharedWithYouPanel() {
  const sharesQuery = useKnowledgeGraphSharesToMe()
  const subscribe = useSubscribeKnowledgeGraph()
  const dismiss = useDismissKnowledgeGraphShare()
  const shares = createMemo<KnowledgeGraphShareToMe[]>(() =>
    sharesQuery.isLoading || sharesQuery.isPending
      ? []
      : (sharesQuery.data ?? [])
  )

  return (
    <Show when={shares().length > 0}>
      <section aria-labelledby="kg-shared-with-me-heading" class="space-y-3">
        <div>
          <h3 id="kg-shared-with-me-heading" class="text-sm font-semibold">
            Shared with you
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            A friend shared their workspace with you. Subscribe to include it in
            memory search, or dismiss the invitation.
          </p>
        </div>
        <ul class="space-y-2" aria-label="Workspaces shared with you">
          <For each={shares()}>
            {(s) => (
              <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-medium">
                    {shareToMeDisplayName(s)}
                  </p>
                  <p class="truncate text-xs text-muted-foreground">
                    @{s.graphUsername}
                  </p>
                  <Show when={s.graphDescription}>
                    <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {s.graphDescription}
                    </p>
                  </Show>
                </div>
                <div class="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    disabled={subscribe.isPending}
                    onClick={() => subscribe.mutate(s)}
                  >
                    <Show
                      when={subscribe.isPending}
                      fallback={<Network class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    Subscribe
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={dismiss.isPending}
                    onClick={() => dismiss.mutate(s)}
                  >
                    Dismiss
                  </Button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}

function SubscribePanel() {
  const subscribe = useSubscribeKnowledgeGraph()
  const [username, setUsername] = createSignal("")
  const normalized = () => username().trim().replace(/^@/, "")

  const submit = () => {
    if (!normalized() || subscribe.isPending) return
    subscribe.mutate(normalized(), {
      onSuccess: () => setUsername(""),
    })
  }

  return (
    <section aria-labelledby="kg-subscribe-heading" class="space-y-3">
      <div>
        <h3 id="kg-subscribe-heading" class="text-sm font-semibold">
          Subscribe to a workspace
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          Subscribed workspaces are included in memory search and fetch.
        </p>
      </div>
      <div class="flex max-w-md gap-2">
        <UsernameAutocomplete
          value={username()}
          placeholder="@minos"
          onInput={setUsername}
          onSelect={setUsername}
          onEnter={submit}
          useSuggestions={useSubscribableGraphSearch}
        />
        <Button
          disabled={!normalized() || subscribe.isPending}
          onClick={submit}
        >
          <Show
            when={subscribe.isPending}
            fallback={<Network class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          Subscribe
        </Button>
      </div>
    </section>
  )
}

function SubscriptionsList() {
  const subscriptionsQuery = useKnowledgeGraphSubscriptions()
  const unsubscribe = useUnsubscribeKnowledgeGraph()
  const subscriptions = createMemo<KnowledgeGraphSubscription[]>(() =>
    subscriptionsQuery.isLoading || subscriptionsQuery.isPending
      ? []
      : (subscriptionsQuery.data ?? [])
  )

  return (
    <section aria-labelledby="kg-subscriptions-heading" class="space-y-3">
      <h3 id="kg-subscriptions-heading" class="text-sm font-semibold">
        Subscribed workspaces
      </h3>
      <MatchSwitch>
        <Match
          when={subscriptionsQuery.isError && subscriptions().length === 0}
        >
          <p class="text-sm text-destructive">
            Could not load workspace subscriptions.
          </p>
        </Match>
        <Match
          when={subscriptionsQuery.isLoading || subscriptionsQuery.isPending}
        >
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading workspaces...
          </div>
        </Match>
        <Match when={subscriptions().length === 0}>
          <div class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <Network class="h-6 w-6 text-muted-foreground" />
            <p class="text-sm text-muted-foreground">
              No workspace subscriptions yet.
            </p>
          </div>
        </Match>
        <Match when={subscriptions().length > 0}>
          <ul class="space-y-2" aria-label="Subscribed workspaces">
            <For each={subscriptions()}>
              {(graph) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <GraphIdentity graph={graph} />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={unsubscribe.isPending}
                    onClick={() => unsubscribe.mutate(graph.graphUsername)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    Remove
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </section>
  )
}

function SubscribersList(props: { kg: Accessor<string> }) {
  const subscribersQuery = useKnowledgeGraphSubscribers(props.kg)
  const subscribers = createMemo<KnowledgeGraphSubscriber[]>(() =>
    subscribersQuery.isLoading || subscribersQuery.isPending
      ? []
      : (subscribersQuery.data ?? [])
  )

  return (
    <section aria-labelledby="kg-subscribers-heading" class="space-y-3">
      <h3 id="kg-subscribers-heading" class="text-sm font-semibold">
        Subscribers
      </h3>
      <MatchSwitch>
        <Match when={subscribersQuery.isError && subscribers().length === 0}>
          <p class="text-sm text-destructive">Could not load subscribers.</p>
        </Match>
        <Match when={subscribersQuery.isLoading || subscribersQuery.isPending}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            Loading subscribers...
          </div>
        </Match>
        <Match when={subscribers().length === 0}>
          <p class="text-sm text-muted-foreground">
            No one is subscribed to your workspace.
          </p>
        </Match>
        <Match when={subscribers().length > 0}>
          <ul class="space-y-2" aria-label="Workspace subscribers">
            <For each={subscribers()}>
              {(subscriber) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <SubscriberIdentity subscriber={subscriber} />
                </li>
              )}
            </For>
          </ul>
        </Match>
      </MatchSwitch>
    </section>
  )
}

// SlugRenameCard renames a dedicated graph's handle-namespaced slug (GitHub-repo
// style). The previous slug keeps resolving via a permanent redirect.
function SlugRenameCard(props: { graph: AppResponse }) {
  const rename = useRenameGraphSlug()
  const current = () => props.graph.slug || props.graph.appID
  const [draft, setDraft] = createSignal(current())
  // Reset the draft whenever the selected graph changes.
  createEffect(() => setDraft(props.graph.slug || props.graph.appID))

  const dirty = () => {
    const next = draft().trim()
    return next !== "" && next !== current()
  }
  const save = () => {
    if (!dirty() || rename.isPending) return
    rename.mutate({ appId: props.graph.appID, slug: draft().trim() })
  }

  return (
    <section class="space-y-3">
      <div>
        <h3 class="text-sm font-semibold">Workspace address</h3>
        <p class="mt-1 text-sm text-muted-foreground">
          A handle-namespaced slug, like a GitHub repo. Renaming keeps the old
          address working via a permanent redirect.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Input
          value={draft()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          placeholder="workspace-slug"
          class="h-8 font-mono text-xs"
          aria-label="Workspace slug"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              save()
            }
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!dirty() || rename.isPending}
          onClick={save}
        >
          <Show when={rename.isPending}>
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
          </Show>
          Save
        </Button>
      </div>
    </section>
  )
}

// AppGraphsPanel lists the app knowledge graphs another app provisioned for the
// user (not their own dedicated graphs, and not their main memory) and lets them
// permanently delete their data in any one — the "delete the graph, not the app"
// action. The app keeps existing and can re-provision a fresh empty graph if the
// user uses it again. Hidden when the user has no such graphs.
function AppGraphsPanel() {
  const graphsQuery = useAccessibleKnowledgeGraphs()
  const deleteGraph = useDeleteAccessibleKnowledgeGraph()
  const { showConfirmationDialog } = useConfirmationDialog()

  // Only third-party-provisioned app graphs: has an appID, not main, not owned
  // (owned dedicated graphs are deleted from the Developer tab, app and all).
  const appGraphs = createMemo<AccessibleKnowledgeGraph[]>(() =>
    graphsQuery.isLoading || graphsQuery.isPending
      ? []
      : (graphsQuery.data?.knowledgeGraphs ?? []).filter(isProvisionedAppGraph)
  )

  const confirmDelete = (g: AccessibleKnowledgeGraph) => {
    const label = g.name || g.alias || g.appID
    showConfirmationDialog({
      title: `Delete your data in ${label}?`,
      content: `This permanently deletes your memories and content in this app workspace. The app itself is unaffected and can create a fresh empty workspace if you use it again. This can't be undone.`,
      confirmLabel: "Delete workspace",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => deleteGraph.mutate(g.appID),
    })
  }

  return (
    <Show when={appGraphs().length > 0}>
      <section aria-labelledby="kg-app-graphs-heading" class="space-y-3">
        <div>
          <h3 id="kg-app-graphs-heading" class="text-sm font-semibold">
            App workspaces
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            Workspaces other apps created for you. Deleting one removes your
            data in it without affecting the app.
          </p>
        </div>
        <ul class="space-y-2" aria-label="App workspaces">
          <For each={appGraphs()}>
            {(g) => (
              <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium">
                    {g.name || g.alias || g.appID}
                  </p>
                  <p class="truncate font-mono text-xs text-muted-foreground">
                    {g.appID}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  class="text-destructive"
                  disabled={deleteGraph.isPending}
                  onClick={() => confirmDelete(g)}
                  aria-label={`Delete your data in ${g.name || g.appID}`}
                >
                  <Trash2 class="h-4 w-4" />
                  Delete
                </Button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}

export default function KnowledgeGraphsTabContent() {
  const graphsQuery = useGraphs()
  const companiesQuery = useCompanies()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const activeGraphState = useActiveGraphState()
  // The owner's dedicated graphs (excluding archived). Main memory is implicit.
  // Uses the lightweight owner-scoped graphs list (no developer org required).
  // isPending-guarded (not isSuccess) so data retained through a failed
  // background refetch keeps the active owned graph recognised — see
  // retainedOwnedGraphs.
  const ownedGraphs = createMemo<AppResponse[]>(() =>
    retainedOwnedGraphs(graphsQuery)
  )
  // The caller's companies (with their role + mainKgID), used to recognise a
  // company MAIN graph the caller manages — that graph is absent from ownedGraphs
  // above (excluded from /api/v5/graphs on purpose), so it can only be resolved
  // here. Guarded so a cold load reports "no managed companies" rather than crash.
  const managedCompanies = createMemo<ManageableCompany[]>(() =>
    companiesQuery.isLoading || companiesQuery.isPending
      ? []
      : (companiesQuery.data?.companies ?? []).map((c) => ({
          id: c.id,
          role: c.role,
          mainKgID: c.mainKgID,
        }))
  )
  // The company (if any) whose MAIN graph is the active graph AND that the caller
  // manages (owner/admin). Drives a scoped company-graphs fetch below to recover
  // the graph's appID/name. "" for everything else (main memory, owned dedicated
  // graphs, and true foreign subscriptions) — so the extra fetch stays disabled.
  const managedCompanyId = createMemo(() =>
    managedCompanyIdForKg(managedCompanies(), activeKgID())
  )
  const managedCompany = createMemo(() => {
    if (
      companiesQuery.isLoading ||
      companiesQuery.isPending ||
      companiesQuery.status !== "success"
    )
      return undefined
    return (companiesQuery.data?.companies ?? []).find(
      (company) => company.id === managedCompanyId()
    )
  })
  const companyGraphsQuery = useCompanyGraphs(managedCompanyId)
  const companyGraphs = createMemo<CompanyGraph[]>(() =>
    companyGraphsQuery.isLoading || companyGraphsQuery.isPending
      ? []
      : (companyGraphsQuery.data?.graphs ?? [])
  )
  const managedCompanyGraph = createMemo<AppResponse | null>(() =>
    matchManagedCompanyGraph(managedCompanies(), companyGraphs(), activeKgID())
  )
  // The graph being configured follows the SAME ?graph= active-graph selection as
  // the rest of the app (via the shared GraphSwitcher), so it survives reloads and
  // stays in sync with the sidebar/Memories. "main" (or absent) = main memory; a
  // graph the caller owns/manages maps to its card; any other alias (a
  // subscription you don't own) is "foreign" — we can't configure its sharing.
  // matchManagedGraph correlates owned/dedicated graphs by slug + kg_id;
  // matchManagedCompanyGraph then catches a COMPANY MAIN graph (aliased by the
  // company handle, not in the owned list) the caller manages — so a company owner
  // configures it instead of falsely reading as foreign.
  const selectedGraph = createMemo<AppResponse | null>(
    () =>
      matchManagedGraph(
        ownedGraphs(),
        activeGraphAlias(),
        activeKgID(),
        user()?.uid
      ) ?? managedCompanyGraph()
  )
  const selectedAppId = createMemo<string>(() => selectedGraph()?.appID ?? "")
  const isMainSelected = createMemo(() => {
    const alias = activeGraphAlias()
    return !alias || alias === "main"
  })
  // A managed company MAIN graph whose appID hasn't loaded yet: we KNOW the caller
  // manages it (managedCompanyId resolved) but the company-graphs fetch is still in
  // flight, so selectedGraph is momentarily null. Show a loader, never the foreign
  // banner or (worse) main-memory controls keyed on the empty appID.
  const isConfigLoading = createMemo(
    () => managedCompanyId() !== "" && !selectedGraph()
  )
  // A non-main alias that doesn't resolve to a graph the user owns/manages (e.g.
  // a subscribed/foreign graph) — once the owned list AND the companies list have
  // loaded, the active alias's kg_id has resolved, and the graph isn't one the
  // caller manages via a company (managedCompanyId === "").
  const isForeignSelected = createMemo(
    () =>
      !isMainSelected() &&
      !graphsQuery.isLoading &&
      !graphsQuery.isPending &&
      !companiesQuery.isLoading &&
      !companiesQuery.isPending &&
      activeGraphState().status !== "loading" &&
      managedCompanyId() === "" &&
      !selectedGraph()
  )

  return (
    <div class="space-y-8 p-4">
      <section class="space-y-2">
        <label class="text-sm font-semibold">Group</label>
        <GraphSwitcher />
        <p class="text-xs text-muted-foreground">
          Configure addressing and sharing for your main memory or any group you
          own. This follows the group you have active across the app.
        </p>
      </section>

      <Show
        when={!isForeignSelected()}
        fallback={
          <p class="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
            You're viewing a group you don't manage, so there's nothing to
            configure here. Switch to your main memory or a group you manage.
          </p>
        }
      >
        {/* A managed company MAIN graph resolves its appID from a follow-up fetch;
            hold the config controls until it lands so they never render against an
            empty (main-memory) appID. */}
        <Show
          when={!isConfigLoading()}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              Loading group settings...
            </div>
          }
        >
          {/* Dedicated graphs have their own slug. A company main graph is
              addressed by the company handle, which is edited in Companies. */}
          <Show
            when={managedCompany()}
            fallback={
              <Show when={selectedGraph()}>
                {(g) => <SlugRenameCard graph={g()} />}
              </Show>
            }
          >
            {(company) => (
              <section class="space-y-1">
                <h3 class="text-sm font-semibold">Group address</h3>
                <p class="text-sm text-muted-foreground">
                  This company group uses the company handle: @{company().slug}.
                  Change it in Settings → Companies.
                </p>
              </section>
            )}
          </Show>

          {/* Visibility + subscribers for the SELECTED graph (main or a graph you
              own) — same controls as your main memory, per graph. */}
          <GraphSharingPanel kg={selectedAppId} />
          <SubscribersList kg={selectedAppId} />
        </Show>
      </Show>

      {/* Graphs you follow — these are about you as a subscriber, independent of
          which of your own graphs is selected above. */}
      <div class="space-y-8 border-t pt-6">
        <SharedWithYouPanel />
        <SubscribePanel />
        <SubscriptionsList />
        <AppGraphsPanel />
      </div>

      {/* Dedicated graphs (a developer tool) live last — create + manage
          single-purpose graphs for agents/CI, below the everyday sharing UI. */}
      <div class="border-t pt-6">
        <DedicatedGraphsSection />
      </div>
    </div>
  )
}
