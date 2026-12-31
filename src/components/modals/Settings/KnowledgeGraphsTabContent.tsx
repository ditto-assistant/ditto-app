import { isComposingKey } from "@/lib/isComposingKey"
import { deepData, queryData } from "@/lib/queryData"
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
} from "@/components/shell/AppIcons"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  deep,
  flush,
  For,
  Match,
  Switch as MatchSwitch,
  onCleanup,
  Show,
  snapshot,
} from "solid-js"
import { createStore, reconcile } from "solid-js"
import { usePublicSpaceSummary } from "@/hooks/usePublicSpaceSummary"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  shareableAppOrigin,
  subscriptionDestination,
  subscriptionHandle,
} from "@/lib/spaceLink"
import { toast } from "@/lib/toast"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { AppResponse, GraphShare } from "@/api/appStore"
import type { Company } from "@/api/companies"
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
import { msg, T, useT, Var } from "@/i18n"
import { Badge } from "@/components/ui/badge"
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  findKnowledgeGraphByAlias,
  useAccessibleKnowledgeGraphs,
  useDeleteAccessibleKnowledgeGraph,
} from "@/hooks/useAccessibleKnowledgeGraphs"
import {
  useGraphShares,
  useRenameGraphSlug,
  useRevokeGraphShare,
  useShareGraph,
  useSpacePrivacySettings,
  useUpdateSpacePrivacySettings,
} from "@/hooks/useAppStore"
import { SpaceAdoption } from "./SpaceAdoption"
import { useCompanies } from "@/hooks/useCompanies"
import GraphSwitcher from "@/components/GraphSwitcher"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import {
  accessibleGraphToApp,
  canManageAccessibleGraph,
  guestShareDisplayName,
  guestShareInput,
  isProvisionedAppGraph,
} from "@/components/modals/Settings/knowledgeGraphsAccess"
import ClearSearchHistory from "@/components/modals/Settings/ClearSearchHistory"
import { GraphEncryptionPanel } from "@/components/modals/Settings/GraphEncryptionPanel"
import MobileEgressTunnel from "@/components/mobile/MobileEgressTunnel"
import { CompanyShowcaseHandoffCard } from "@/components/modals/Settings/CompanyShowcaseHandoffCard"
import { SpaceMCPServersPanel } from "@/components/modals/Settings/SpaceMCPServersPanel"
import {
  OrgStudentChatBillingCard,
  SpaceStudentChatBillingCard,
} from "@/components/modals/Settings/StudentChatBillingCard"
import { SpaceTemplatesSection } from "@/components/spaceTemplates/SpaceTemplatesSection"
import SpaceMergeDialog from "@/components/merge/SpaceMergeDialog"
import type { ManagedSpace } from "@/components/spaceTemplates/SpaceTemplatePublishCard"
import {
  ArchivedSpacesPanel,
  ArchiveSpaceCard,
} from "@/components/modals/Settings/SpaceArchivePanels"
import { canArchiveAccessibleGraph } from "@/api/spaceArchive"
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
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"
import { serviceURL } from "@/lib/previewEnvironment"

function createRetainedQueryList<T, D>(
  query: { isSuccess: boolean; data?: D; error?: unknown },
  scope: Accessor<string>,
  select: (data: D) => readonly T[],
  key: keyof T & string
) {
  const { user } = useAuth()
  const [items, setItems] = createStore<T[]>([])
  let retainedScope = `${user()?.uid ?? ""}:${scope()}`
  createEffect(
    () => [user()?.uid, scope()],
    () => {
      const nextScope = `${user()?.uid ?? ""}:${scope()}`
      if (nextScope !== retainedScope || !user()?.uid) {
        retainedScope = nextScope
        setItems(reconcile([], (item) => item[key]))
      }
    }
  )
  createEffect(
    () => [
      query.error,
      query.isSuccess,
      query.isSuccess ? deep(query.data) : undefined,
    ],
    () => {
      if (
        hasErrorStatus(query.error, 401) ||
        hasErrorStatus(query.error, 403)
      ) {
        setItems(reconcile([], (item) => item[key]))
      } else if (query.isSuccess && query.data !== undefined) {
        setItems(
          reconcile([...select(snapshot(query.data))], (item) => item[key])
        )
      }
    }
  )
  return items
}

/**
 * One subscribed Space. An archived Space (graphArchived) is out of memory
 * search because its owner archived it, not because they stopped sharing, so
 * it says that rather than "No access".
 */
export function GraphIdentity(props: { graph: KnowledgeGraphSubscription }) {
  const archived = () => props.graph.graphArchived === true
  return (
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <p class="truncate text-sm font-medium">
          {knowledgeGraphDisplayName(props.graph)}
        </p>
        <MatchSwitch>
          <Match when={archived()}>
            <Badge variant="outline">
              <T>Archived</T>
            </Badge>
          </Match>
          <Match when={!props.graph.graphEnabled}>
            <Badge variant="outline">
              <T>No access</T>
            </Badge>
          </Match>
        </MatchSwitch>
      </div>
      <p class="truncate text-xs text-muted-foreground">
        @{props.graph.graphUsername}
      </p>
      <MatchSwitch
        fallback={
          <Show when={props.graph.graphDescription}>
            <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
              {props.graph.graphDescription}
            </p>
          </Show>
        }
      >
        <Match when={archived()}>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Its owner archived this Space, so it's left out of memory search.
              It comes back if they restore it.
            </T>
          </p>
        </Match>
        <Match when={!props.graph.graphEnabled}>
          {/* Not unpausable by you — the owner controls sharing. */}
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              The owner stopped sharing this Space, so it's excluded from memory
              search. Remove it, or it resumes if they share again.
            </T>
          </p>
        </Match>
      </MatchSwitch>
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

// Guard for the sharing panel's visibility writes. Every write path derives
// its payload from query data — persistPublic echoes back title/description
// from the sharing-settings read, and the main-memory make-private flow
// revokes the friend-shares list. Firing from a pending/cold-error default would
// PATCH blank metadata or "revoke" an empty list while the UI claims Private.
// Retained data after a background error remains safe and usable.
// Friend shares only participate for main memory (kg === ""); groups never
// touch them. Exported for tests.
export function canEditVisibility(state: {
  kg: string
  settingsReady: boolean
  sharesReady: boolean
}): boolean {
  if (!state.settingsReady) return false
  return state.kg !== "" || state.sharesReady
}

const VISIBILITY_OPTIONS: {
  id: Visibility
  label: string
  icon: Component<DittoAppIconProps>
  description: string
}[] = [
  {
    id: "private",
    label: msg("Private"),
    icon: Lock,
    description: msg("Only you can access your Space."),
  },
  {
    id: "friends",
    label: msg("Specific friends"),
    icon: Users,
    description: msg(
      "Only the friends you choose can search and read your Space."
    ),
  },
  {
    id: "public",
    label: msg("Public"),
    icon: Globe,
    description: msg(
      "Anyone can search and read your Space, but cannot edit it."
    ),
  },
]

const GROUP_VISIBILITY_OPTIONS = [
  {
    id: "private" as const,
    label: msg("Restricted"),
    icon: Lock,
    description: msg(
      "Only people and members of Spaces with access can open this Space."
    ),
  },
  {
    id: "public" as const,
    label: msg("Public"),
    icon: Globe,
    description: msg(
      "Anyone can read this Space. Editors listed below can also contribute."
    ),
  },
]

// Connected chat apps save their history to the personal Space.
const historyShared = msg(
  "This includes chat history saved from apps you've connected."
)

// FriendShareManager is the allow-list shown when sharing with specific friends:
// add a friend by username, see who has access, revoke per-friend.
function FriendShareManager(props: {
  shares: KnowledgeGraphFriendShare[]
  kg: Accessor<string>
}) {
  const t = useT()
  const sharesQuery = useKnowledgeGraphFriendShares(props.kg)
  const share = useShareKnowledgeGraphWithFriend(props.kg)
  const revoke = useRevokeKnowledgeGraphFriendShare(props.kg)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [username, setUsername] = createSignal("")
  const normalized = () => username().trim().replace(/^@/, "")

  // A dialog can outlive the settings panel that opened it.
  let active = true
  onCleanup(() => {
    active = false
  })

  const submit = () => {
    const friend = normalized()
    if (!friend || share.isPending || props.kg() !== "") return
    showConfirmationDialog({
      title: t(msg("Share your entire Personal Space?")),
      content: `${t(
        msg(
          "@{{username}} gets read-only access immediately. They can read and search existing and future memories in your Personal Space. If they subscribe, Ditto includes this Space in memory searches. To stop sharing, choose Revoke beside their name in Spaces & sharing."
        ),
        { username: friend }
      )} ${t(historyShared)}`,
      confirmLabel: t(msg("Share entire Space")),
      onConfirm: async () => {
        if (
          !active ||
          props.kg() !== "" ||
          normalized() !== friend ||
          share.isPending
        )
          return
        await share.mutate(friend)
        setUsername("")
      },
    })
  }

  const confirmRevoke = (s: KnowledgeGraphFriendShare) => {
    showConfirmationDialog({
      title: t(msg("Revoke access")),
      content: t(msg("Revoke Space access for @{{username}}?"), {
        username: s.friendUsername,
      }),
      confirmLabel: t(msg("Revoke")),
      variant: "destructive",
      onConfirm: () => {
        if (active && props.kg() === "") return revoke.mutate(s.friendUsername)
      },
    })
  }

  return (
    <div class="mt-4 space-y-3">
      <p class="text-sm">
        <T>
          Sharing one tip? Use Copy on the chat message and send just the tip
          without granting access to your Space.
        </T>
      </p>
      <p class="text-sm font-medium">
        <T>Accepted friend’s @handle</T>
      </p>
      <div class="flex max-w-md flex-col gap-2 sm:flex-row">
        <UsernameAutocomplete
          value={username()}
          aria-label={t(msg("Accepted friend’s @handle"))}
          placeholder={t(msg("@friend"))}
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
          <T>Review access</T>
        </Button>
      </div>
      <MatchSwitch>
        <Match when={sharesQuery.isError && props.shares.length === 0}>
          <p class="text-sm text-destructive">
            <T>Could not load shares.</T>
          </p>
        </Match>
        <Match when={props.shares.length === 0}>
          <p class="text-sm text-muted-foreground">
            <T>Not shared with any friends yet.</T>
          </p>
        </Match>
        <Match when={props.shares.length > 0}>
          <ul
            class="space-y-2"
            aria-label={t(msg("Friends your Space is shared with"))}
          >
            <For each={props.shares} keyed={(item) => item.id}>
              {(s) => (
                <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium">
                      {friendShareDisplayName(s())}
                    </p>
                    <p class="truncate text-xs text-muted-foreground">
                      @{s().friendUsername}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    class="text-destructive"
                    disabled={revoke.isPending}
                    onClick={() => confirmRevoke(s())}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    <T>Revoke</T>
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
  { value: "viewer", label: msg("Viewer") },
  { value: "student", label: msg("Student") },
  { value: "editor", label: msg("Editor") },
]

const SpaceThreadPrivacyCard: Component<{ appId: Accessor<string> }> = (
  props
) => {
  const t = useT()
  const settingsQuery = useSpacePrivacySettings(props.appId)
  const update = useUpdateSpacePrivacySettings(props.appId)
  const settings = () => queryData(settingsQuery)

  // The checkbox is uncontrolled between renders: a failed save leaves the
  // cached value unchanged, so Solid never rewrites `checked` and the browser
  // would keep showing the rejected click. Put the box back on failure.
  const togglePrivateThreads = (input: HTMLInputElement) => {
    const checked = input.checked
    void update.mutate({ privateMemberThreads: checked }).catch(() => {
      input.checked = !checked
    })
  }
  const toggleAdminView = (input: HTMLInputElement) => {
    const checked = input.checked
    void update.mutate({ adminCanViewPrivateThreads: checked }).catch(() => {
      input.checked = !checked
    })
  }
  const togglesDisabled = () =>
    settingsQuery.isPending || settingsQuery.isError || update.isPending

  return (
    <SettingsGroup
      title={<T>Thread privacy</T>}
      description={
        <T>
          Control whether member conversations stay private per person. Student
          conversations are always private to that student and never shared with
          other students.
        </T>
      }
    >
      <SettingsRow
        title={<T>Private member threads</T>}
        description={
          <T>
            Keep every member's new conversations with Space agents private to
            that member.
          </T>
        }
        action={
          <input
            type="checkbox"
            class="h-4 w-4 cursor-pointer accent-primary"
            aria-label={t(msg("Private member threads"))}
            data-testid="space-private-member-threads-toggle"
            checked={settings()?.privateMemberThreads ?? false}
            disabled={togglesDisabled()}
            onChange={(e) => togglePrivateThreads(e.currentTarget)}
          />
        }
      />
      <SettingsRow
        title={<T>Allow admins to view private threads</T>}
        description={
          <T>
            Off by default. When enabled, Space owners and admins can view
            private member threads read-only. Other students never see them.
          </T>
        }
        action={
          <input
            type="checkbox"
            class="h-4 w-4 cursor-pointer accent-primary"
            aria-label={t(msg("Allow admins to view private threads"))}
            data-testid="space-admin-view-private-threads-toggle"
            checked={settings()?.adminCanViewPrivateThreads ?? false}
            disabled={togglesDisabled()}
            onChange={(e) => toggleAdminView(e.currentTarget)}
          />
        }
      />
    </SettingsGroup>
  )
}

const PeopleAccessManager: Component<{ appId: Accessor<string> }> = (props) => {
  const t = useT()
  const sharesQuery = useGraphShares(props.appId)
  const share = useShareGraph(props.appId)
  const revoke = useRevokeGraphShare(props.appId)
  const { showConfirmationDialog } = useConfirmationDialog()
  const [principal, setPrincipal] = createSignal("")
  const [role, setRole] = createSignal("viewer")
  const [pendingGuest, setPendingGuest] = createSignal<string | null>(null)
  const retainedShares = createRetainedQueryList(
    sharesQuery,
    props.appId,
    (data) => data.shares,
    "id"
  )
  const guests = createMemo(() =>
    retainedShares.filter((entry) => entry.subjectType === "user")
  )
  const normalized = () => principal().trim()

  const addGuest = () => {
    if (!normalized() || share.isPending) return
    void share
      .mutate({ ...guestShareInput(normalized()), role: role() })
      .then(() => {
        setPrincipal("")
      })
      .catch(() => {})
  }

  const updateRole = (guest: GraphShare, nextRole: string) => {
    if (guest.role === nextRole) return
    setPendingGuest(guest.id)
    flush()
    void share
      .mutate({ userUid: guest.subjectId, role: nextRole })
      .catch(() => {})
      .finally(() => {
        setPendingGuest(null)
      })
  }

  const removeGuest = (guest: GraphShare) => {
    showConfirmationDialog({
      title: t(msg("Remove guest access")),
      content: t(msg("Remove {{name}} from this Space?"), {
        name: guestShareDisplayName(guest),
      }),
      confirmLabel: t(msg("Remove")),
      variant: "destructive",
      onConfirm: () => revoke.mutate(guest.id),
    })
  }

  return (
    <div class="space-y-3">
      <div>
        <h4 class="flex items-center gap-1.5 text-sm font-medium">
          <Users class="h-4 w-4" /> <T>Guests</T>
        </h4>
        <p class="mt-1 text-xs text-muted-foreground">
          <T>Add a registered Ditto user without adding them to the company.</T>
        </p>
      </div>
      <div class="flex flex-col gap-2 sm:flex-row">
        <UsernameAutocomplete
          value={principal()}
          placeholder={t(msg("@username or exact email"))}
          onInput={setPrincipal}
          onSelect={setPrincipal}
          onEnter={addGuest}
        />
        <select
          class="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-32"
          value={role()}
          onChange={(event) => setRole(event.currentTarget.value)}
          aria-label={t(msg("Guest access role"))}
        >
          <For each={GUEST_ROLE_OPTIONS}>
            {(option) => (
              <option value={option.value}>{t(option.label)}</option>
            )}
          </For>
        </select>
        <Button disabled={!normalized() || share.isPending} onClick={addGuest}>
          <Show
            when={share.isPending}
            fallback={<UserRoundPlus class="h-4 w-4" />}
          >
            <Loader2 class="h-4 w-4 animate-spin" />
          </Show>
          <T>Add</T>
        </Button>
      </div>
      <Show when={sharesQuery.isError && guests().length === 0}>
        <p class="text-sm text-destructive">
          <T>Could not load guest access.</T>
        </p>
      </Show>
      <Show when={guests().length > 0}>
        <ul class="space-y-2" aria-label={t(msg("Guests with access"))}>
          <For each={guests()} keyed={(item) => item.id}>
            {(guest) => (
              <li class="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <p class="truncate text-sm font-medium">
                      {guestShareDisplayName(guest())}
                    </p>
                    <Badge variant="outline">
                      <T>Guest</T>
                    </Badge>
                  </div>
                  <Show when={guest().subjectUsername || guest().subjectEmail}>
                    <p class="truncate text-xs text-muted-foreground">
                      {guest().subjectUsername
                        ? `@${guest().subjectUsername}`
                        : guest().subjectEmail}
                    </p>
                  </Show>
                </div>
                <div class="flex items-center gap-2">
                  <select
                    class="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-32"
                    value={guest().role}
                    disabled={pendingGuest() === guest().id}
                    onChange={(event) =>
                      updateRole(guest(), event.currentTarget.value)
                    }
                    aria-label={t(msg("Access for {{name}}"), {
                      name: guestShareDisplayName(guest()),
                    })}
                  >
                    <For each={GUEST_ROLE_OPTIONS}>
                      {(option) => (
                        <option value={option.value}>{t(option.label)}</option>
                      )}
                    </For>
                  </select>
                  <Button
                    size="icon"
                    variant="ghost"
                    class="text-muted-foreground hover:text-destructive"
                    aria-label={t(msg("Remove {{name}}"), {
                      name: guestShareDisplayName(guest()),
                    })}
                    disabled={revoke.isPending}
                    onClick={() => removeGuest(guest())}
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

const ACCESS_ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: "none", label: msg("No access") },
  { value: "viewer", label: msg("Viewer") },
  { value: "editor", label: msg("Editor") },
  { value: "admin", label: msg("Admin") },
]

// A group is also an ACL principal: members of the selected group inherit its
// role on this group. The backend resolves membership recursively and rejects
// cycles, so nested team structures remain safe.
const GroupAccessManager: Component<{ appId: Accessor<string> }> = (props) => {
  const t = useT()
  const groupsQuery = useAccessibleKnowledgeGraphs()
  const sharesQuery = useGraphShares(props.appId)
  const share = useShareGraph(props.appId)
  const revoke = useRevokeGraphShare(props.appId)
  const [pendingGroup, setPendingGroup] = createSignal<string | null>(null)

  const retainedGroups = createRetainedQueryList(
    groupsQuery,
    () => "accessible",
    (data) => data.knowledgeGraphs,
    "kgID"
  )
  const retainedShares = createRetainedQueryList(
    sharesQuery,
    props.appId,
    (data) => data.shares,
    "id"
  )
  const groups = createMemo(() =>
    retainedGroups.filter(
      (group) =>
        !group.isMain &&
        group.appID &&
        group.appID !== props.appId() &&
        group.canWrite
    )
  )
  const groupShares = createMemo(() =>
    retainedShares.filter((entry) => entry.subjectType === "graph")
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
    flush()
    const request =
      role === "none"
        ? existing
          ? revoke.mutate(existing.id)
          : Promise.resolve()
        : share.mutate({ groupId: appID, role })
    void request
      .then(() => {
        toast.success(t(msg("{{label}} access updated"), { label }))
      })
      .catch(() => {})
      .finally(() => {
        setPendingGroup(null)
      })
  }

  return (
    <Show when={groups().length > 0}>
      <div class="space-y-3 border-t border-border/60 pt-3">
        <div>
          <h4 class="flex items-center gap-1.5 text-sm font-medium">
            <Network class="h-4 w-4" /> <T>Space access</T>
          </h4>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>
              Give another Space's members access here. To share with everyone
              in a company, choose that company's Main Space. Nested membership
              stays in sync automatically.
            </T>
          </p>
        </div>
        <Show
          when={sharesQuery.isError && groupShares().length === 0}
          fallback={
            <ul class="space-y-2" aria-label={t(msg("Space access"))}>
              <For each={groups()} keyed={(item) => item.kgID}>
                {(group) => {
                  const role = () => shareFor(group().kgID)?.role ?? "none"
                  return (
                    <li class="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium">
                          {group().name || group().alias}
                        </p>
                        <p class="truncate text-xs text-muted-foreground">
                          @{group().alias}
                        </p>
                      </div>
                      <select
                        class="h-9 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 sm:w-40"
                        value={role()}
                        disabled={pendingGroup() === group().appID}
                        onChange={(event) =>
                          setRole(
                            group().appID,
                            group().kgID,
                            group().name || group().alias,
                            event.currentTarget.value
                          )
                        }
                        aria-label={t(msg("Access for {{name}}"), {
                          name: group().name || group().alias,
                        })}
                      >
                        <For each={ACCESS_ROLE_OPTIONS}>
                          {(option) => (
                            <option value={option.value}>
                              {t(option.label)}
                            </option>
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
          <p class="text-sm text-destructive">
            <T>Could not load Space access.</T>
          </p>
        </Show>
      </div>
    </Show>
  )
}

// Exported for tests (zero-mutation guarantees while source queries are
// pending/error); rendered via KnowledgeGraphsTabContent in the app.
export function GraphSharingPanel(props: {
  kg: Accessor<string>
  appId?: Accessor<string>
  handle?: string
}) {
  const t = useT()
  const settingsQuery = useKnowledgeGraphSharingSettings(props.kg)
  const updateSettings = useUpdateKnowledgeGraphSharingSettings(props.kg)
  const sharesQuery = useKnowledgeGraphFriendShares(props.kg)
  const revoke = useRevokeKnowledgeGraphFriendShare(props.kg)
  const { showConfirmationDialog } = useConfirmationDialog()

  const { user } = useAuth()
  const [retainedShares, setRetainedShares] = createStore<
    KnowledgeGraphFriendShare[]
  >([])
  const [retainedPublic, setRetainedPublic] = createSignal(false)
  let retainedScope = `${user()?.uid ?? ""}:${props.kg()}`
  createEffect(
    () => [user()?.uid, props.kg()],
    () => {
      const scope = `${user()?.uid ?? ""}:${props.kg()}`
      if (scope !== retainedScope || !user()?.uid) {
        retainedScope = scope
        setRetainedShares(reconcile([], (item) => item["id"]))
        setRetainedPublic(false)
      }
    }
  )
  createEffect(
    () => [
      sharesQuery.error,
      sharesQuery.isSuccess,
      deepData(queryData(sharesQuery)),
    ],
    () => {
      if (
        hasErrorStatus(sharesQuery.error, 401) ||
        hasErrorStatus(sharesQuery.error, 403)
      )
        setRetainedShares(reconcile([], (item) => item["id"]))
      else if (sharesQuery.isSuccess && sharesQuery.data)
        setRetainedShares(
          reconcile(snapshot(sharesQuery.data), (item) => item["id"])
        )
    }
  )
  createEffect(
    () =>
      [
        settingsQuery.error,
        settingsQuery.isSuccess,
        deepData(queryData(settingsQuery)),
      ] as const,
    ([error, isSuccess, data]) => {
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403))
        setRetainedPublic(false)
      else if (isSuccess && data)
        setRetainedPublic(data.publicSubscriptionsEnabled)
    }
  )
  const shares = () => retainedShares
  const isPublic = retainedPublic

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

  // ZERO mutations may fire from pending/cold-error defaults: persistPublic
  // echoes settings data back to the server, and the make-private flow revokes
  // the shares list. Retained data from a failed background refetch is valid.
  // Drives both the radio buttons' disabled state and a defensive guard in
  // selectMode/persistPublic.
  // Read through queryData: a raw `.data` read on a query that errored with
  // nothing cached throws to the nearest <Errored>, and a company Space answers
  // the friend-shares read with 403 by design.
  const visibilityWritesReady = () =>
    canEditVisibility({
      kg: props.kg(),
      settingsReady: queryData(settingsQuery) !== undefined,
      sharesReady: queryData(sharesQuery) !== undefined,
    })

  const persistPublic = (next: boolean) => {
    // Never PATCH from a pending/cold-error read — it would wipe
    // title/description with blanks before authoritative data lands.
    const s = queryData(settingsQuery)
    if (s === undefined) return
    // Preserve the (now hidden) title/description rather than wiping them; the
    // toggle auto-saves, so there is no Save button.
    updateSettings.mutate({
      publicSubscriptionsEnabled: next,
      title: s.title ?? "",
      description: s.description ?? "",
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
        title: t(msg("Make Space private")),
        content:
          existing.length === 1
            ? t(
                msg(
                  "This stops sharing with 1 friend and turns off public access. Only you will be able to read your Space."
                )
              )
            : t(
                msg(
                  "This stops sharing with {{count}} friends and turns off public access. Only you will be able to read your Space."
                ),
                { count: existing.length }
              ),
        confirmLabel: t(msg("Make private")),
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
          {props.kg() === "" ? <T>Space sharing</T> : <T>General access</T>}
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          {props.kg() === "" ? (
            <>
              <T>
                Choose who can subscribe to your Space as read-only context.
              </T>{" "}
              {t(historyShared)}
            </>
          ) : (
            <T>
              Set whether this Space is restricted to people with access or
              readable by anyone.
            </T>
          )}
        </p>
      </div>

      <div
        role="radiogroup"
        aria-label={t(msg("Space visibility"))}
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
                aria-checked={selected() ? "true" : "false"}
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
                <span class="text-sm font-medium">{t(option.label)}</span>
              </button>
            )
          }}
        </For>
      </div>
      <p class="flex items-center gap-2 text-xs text-muted-foreground">
        <Show when={updateSettings.isPending}>
          <Loader2 class="h-3.5 w-3.5 animate-spin" />
        </Show>
        {activeDescription() && t(activeDescription())}
      </p>

      <Show
        when={
          isPublic() &&
          mode() === "public" &&
          subscriptionHandle(props.handle ?? "")
        }
        keyed
      >
        {(handle) => {
          // Only offer a link that the public page can resolve. Check before
          // the click so the clipboard write keeps the browser user gesture.
          const info = usePublicSpaceSummary(() => handle)
          return (
            <Show when={info.isSuccess && queryData(info)}>
              <Button
                variant="outline"
                onClick={async () => {
                  const link =
                    shareableAppOrigin() + subscriptionDestination(handle)
                  if (await copyTextToClipboard(link))
                    toast.success(t(msg("Subscription link copied")))
                  else toast.error(t(msg("Could not copy the link")))
                }}
              >
                <T>Copy subscription link</T>
              </Button>
            </Show>
          )
        }}
      </Show>

      <Show when={props.kg() === "" && mode() === "friends"}>
        <FriendShareManager shares={shares()} kg={props.kg} />
      </Show>

      {/* People and group access — dedicated graphs only; main memory (kg="")
          has no app to share. Organization access is managed in the Admin
          console. */}
      <Show when={(props.appId ?? props.kg)() !== ""}>
        <div class="space-y-3 border-t border-border/60 pt-4">
          <div>
            <h3 class="text-sm font-semibold">
              <T>People and Spaces with access</T>
            </h3>
            <p class="mt-1 text-sm text-muted-foreground">
              <T>
                Guests only see this group. Company and group access is
                inherited.
              </T>
            </p>
          </div>
          <PeopleAccessManager appId={props.appId ?? props.kg} />
          <GroupAccessManager appId={props.appId ?? props.kg} />
          <p class="text-xs text-muted-foreground">
            <T>
              To share this group with an organization, use the{" "}
              <a
                class="underline underline-offset-2"
                href={serviceURL("admin")}
                target="_blank"
                rel="noopener noreferrer"
              >
                Admin console
              </a>
              .
            </T>
          </p>
        </div>
      </Show>
    </section>
  )
}

// SharedWithYouPanel is the recipient's consent inbox: graphs a friend has shared
// with you that you haven't accepted or dismissed. Subscribing includes the graph
// in memory search; dismissing hides the invitation. Hidden when empty.
function SharedWithYouPanel() {
  const t = useT()
  const sharesQuery = useKnowledgeGraphSharesToMe()
  const subscribe = useSubscribeKnowledgeGraph()
  const dismiss = useDismissKnowledgeGraphShare()
  const shares = createRetainedQueryList<
    KnowledgeGraphShareToMe,
    KnowledgeGraphShareToMe[]
  >(
    sharesQuery,
    () => "incoming",
    (data) => data,
    "id"
  )

  return (
    <Show when={sharesQuery.isError || shares.length > 0}>
      <section aria-labelledby="kg-shared-with-me-heading" class="space-y-3">
        <div>
          <h3 id="kg-shared-with-me-heading" class="text-sm font-semibold">
            <T>Shared with you</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>
              Subscribe to include this Space in memory searches. Dismiss hides
              the invitation without removing access.
            </T>
          </p>
        </div>
        <Show when={sharesQuery.isError}>
          <div class="flex flex-wrap items-center gap-2">
            <p role="alert" class="text-sm text-destructive">
              <T>Could not load shares.</T>
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={sharesQuery.isFetching}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  event.repeat &&
                  !isComposingKey(event)
                )
                  event.preventDefault()
              }}
              onClick={() => void sharesQuery.refetch()}
            >
              <T>Retry</T>
            </Button>
          </div>
        </Show>
        <ul
          hidden={shares.length === 0}
          class="space-y-2"
          aria-label={t(msg("Spaces shared with you"))}
        >
          <For each={shares} keyed={(item) => item.id}>
            {(s) => (
              <li class="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div class="min-w-0 flex-1 basis-40">
                  <p class="truncate text-sm font-medium">
                    {s().kgId === `user_memories_${s().graphUserId}` ? (
                      <T>Personal Space</T>
                    ) : (
                      shareToMeDisplayName(s())
                    )}
                  </p>
                  <p class="truncate text-xs text-muted-foreground">
                    @{s().graphUsername}
                  </p>
                  <Show when={s().graphDescription}>
                    <p class="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {s().graphDescription}
                    </p>
                  </Show>
                </div>
                <div class="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    disabled={subscribe.isPending || dismiss.isPending}
                    onClick={() => subscribe.mutate(s())}
                  >
                    <Show
                      when={subscribe.isPending}
                      fallback={<Network class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    <T>Subscribe</T>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={subscribe.isPending || dismiss.isPending}
                    onClick={() => dismiss.mutate(s())}
                  >
                    <T>Dismiss</T>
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
  const t = useT()
  const subscribe = useSubscribeKnowledgeGraph({ inlineNotFound: true })
  const [username, setUsername] = createSignal("")
  const [notFound, setNotFound] = createSignal(false)
  const errorId = "kg-subscribe-error"
  const normalized = () => username().trim().replace(/^@/, "")

  const editUsername = (value: string) => {
    setUsername(value)
    setNotFound(false)
  }

  const submit = () => {
    const target = normalized()
    if (!target || subscribe.isPending) return
    // Clearing first lets a second failure be announced again.
    setNotFound(false)
    void subscribe
      .mutate(target)
      .then(() => {
        setUsername("")
      })
      .catch((error) => {
        // The field stays editable while the request runs.
        if (hasErrorStatus(error, 404) && normalized() === target) {
          setNotFound(true)
        }
      })
  }

  return (
    <section aria-labelledby="kg-subscribe-heading" class="space-y-3">
      <div>
        <h3 id="kg-subscribe-heading" class="text-sm font-semibold">
          <T>Subscribe to a Space</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>Subscribed Spaces are included in memory search and fetch.</T>
        </p>
      </div>
      <div class="flex max-w-md gap-2">
        <UsernameAutocomplete
          value={username()}
          placeholder="@minos"
          aria-label={t(msg("Space handle to subscribe to"))}
          aria-invalid={notFound() ? "true" : undefined}
          aria-describedby={notFound() ? errorId : undefined}
          onInput={editUsername}
          onSelect={editUsername}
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
          <T>Subscribe</T>
        </Button>
      </div>
      <Show when={notFound()}>
        <p
          id={errorId}
          role="alert"
          class="text-sm text-destructive"
          // The field can sit at the bottom edge, with this line out of view.
          ref={(line) =>
            requestAnimationFrame(() =>
              line.scrollIntoView?.({ block: "nearest" })
            )
          }
        >
          <T>No public Space with that handle.</T>
        </p>
      </Show>
    </section>
  )
}

function SubscriptionsList() {
  const t = useT()
  const { user } = useAuth()
  const subscriptionsQuery = useKnowledgeGraphSubscriptions()
  const unsubscribe = useUnsubscribeKnowledgeGraph()
  const [subscriptions, setSubscriptions] = createStore<
    KnowledgeGraphSubscription[]
  >([])
  let retainedUserID = user()?.uid
  createEffect(
    () => [user()?.uid],
    () => {
      const userID = user()?.uid
      if (retainedUserID !== userID || !userID) {
        retainedUserID = userID
        setSubscriptions(reconcile([], (item) => item["id"]))
      }
    }
  )
  createEffect(
    () => [
      subscriptionsQuery.error,
      subscriptionsQuery.isSuccess,
      deepData(queryData(subscriptionsQuery)),
    ],
    () => {
      if (
        hasErrorStatus(subscriptionsQuery.error, 401) ||
        hasErrorStatus(subscriptionsQuery.error, 403)
      ) {
        setSubscriptions(reconcile([], (item) => item["id"]))
        return
      }
      if (subscriptionsQuery.isSuccess && subscriptionsQuery.data) {
        setSubscriptions(
          reconcile(snapshot(subscriptionsQuery.data), (item) => item["id"])
        )
      }
    }
  )

  return (
    <section aria-labelledby="kg-subscriptions-heading" class="space-y-3">
      <h3 id="kg-subscriptions-heading" class="text-sm font-semibold">
        <T>Subscribed Spaces</T>
      </h3>
      <MatchSwitch>
        <Match when={subscriptionsQuery.isError && subscriptions.length === 0}>
          <p class="text-sm text-destructive">
            <T>Could not load Space subscriptions.</T>
          </p>
        </Match>
        <Match
          when={subscriptionsQuery.isPending && subscriptions.length === 0}
        >
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Loading Spaces...</T>
          </div>
        </Match>
        <Match when={subscriptions.length === 0}>
          <div class="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <Network class="h-6 w-6 text-muted-foreground" />
            <p class="text-sm text-muted-foreground">
              <T>No Space subscriptions yet.</T>
            </p>
          </div>
        </Match>
        <Match when={subscriptions.length > 0}>
          <ul class="space-y-2" aria-label={t(msg("Subscribed Spaces"))}>
            <For each={subscriptions} keyed={(item) => item.id}>
              {(graph) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <GraphIdentity graph={graph()} />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={unsubscribe.isPending}
                    onClick={() => unsubscribe.mutate(graph().graphUsername)}
                  >
                    <UserRoundMinus class="h-4 w-4" />
                    <T>Remove</T>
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
  const t = useT()
  const { user } = useAuth()
  const subscribersQuery = useKnowledgeGraphSubscribers(props.kg)
  const [subscribers, setSubscribers] = createStore<KnowledgeGraphSubscriber[]>(
    []
  )
  let retainedScope = `${user()?.uid ?? ""}:${props.kg()}`
  createEffect(
    () => [user()?.uid, props.kg()],
    () => {
      const scope = `${user()?.uid ?? ""}:${props.kg()}`
      if (retainedScope !== scope || !user()?.uid) {
        retainedScope = scope
        setSubscribers(reconcile([], (item) => item["id"]))
      }
    }
  )
  createEffect(
    () => [
      subscribersQuery.error,
      subscribersQuery.isSuccess,
      deepData(queryData(subscribersQuery)),
    ],
    () => {
      if (
        hasErrorStatus(subscribersQuery.error, 401) ||
        hasErrorStatus(subscribersQuery.error, 403)
      ) {
        setSubscribers(reconcile([], (item) => item["id"]))
        return
      }
      if (subscribersQuery.isSuccess && subscribersQuery.data) {
        setSubscribers(
          reconcile(snapshot(subscribersQuery.data), (item) => item["id"])
        )
      }
    }
  )

  return (
    <section aria-labelledby="kg-subscribers-heading" class="space-y-3">
      <h3 id="kg-subscribers-heading" class="text-sm font-semibold">
        <T>Subscribers</T>
      </h3>
      <MatchSwitch>
        <Match when={subscribersQuery.isError && subscribers.length === 0}>
          <p class="text-sm text-destructive">
            <T>Could not load subscribers.</T>
          </p>
        </Match>
        <Match when={subscribersQuery.isPending && subscribers.length === 0}>
          <div class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <T>Loading subscribers...</T>
          </div>
        </Match>
        <Match when={subscribers.length === 0}>
          <p class="text-sm text-muted-foreground">
            <T>No one is subscribed to your Space.</T>
          </p>
        </Match>
        <Match when={subscribers.length > 0}>
          <ul class="space-y-2" aria-label={t(msg("Space subscribers"))}>
            <For each={subscribers} keyed={(item) => item.id}>
              {(subscriber) => (
                <li class="flex items-center gap-3 rounded-lg border bg-card p-3">
                  <SubscriberIdentity subscriber={subscriber()} />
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
  const t = useT()
  const rename = useRenameGraphSlug()
  const current = () => props.graph.slug || props.graph.appID
  const [draft, setDraft] = createSignal(current())
  // Reset the draft whenever the selected graph changes.
  createEffect(
    () => props.graph.slug || props.graph.appID,
    (value) => {
      setDraft(value)
    }
  )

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
        <h3 class="text-sm font-semibold">
          <T>Space address</T>
        </h3>
        <p class="mt-1 text-sm text-muted-foreground">
          <T>
            A handle-namespaced slug, like a GitHub repo. Renaming keeps the old
            address working via a permanent redirect.
          </T>
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Input
          value={draft()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          placeholder="space-name"
          class="h-8 font-mono text-xs"
          aria-label={t(msg("Space address"))}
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
          <T>Save</T>
        </Button>
      </div>
    </section>
  )
}

// AppGraphsPanel lists the app knowledge graphs another app provisioned for the
// user (not their own dedicated graphs, and not their personal Space) and lets them
// permanently delete their data in any one — the "delete the graph, not the app"
// action. The app keeps existing and can re-provision a fresh empty graph if the
// user uses it again. Hidden when the user has no such graphs.
function AppGraphsPanel() {
  const t = useT()
  const graphsQuery = useAccessibleKnowledgeGraphs()
  const deleteGraph = useDeleteAccessibleKnowledgeGraph()
  const { showConfirmationDialog } = useConfirmationDialog()

  // Only third-party-provisioned app graphs: has an appID, not main, not owned
  // (owned dedicated graphs are deleted from the Developer tab, app and all).
  const retainedGraphs = createRetainedQueryList(
    graphsQuery,
    () => "accessible",
    (data) => data.knowledgeGraphs,
    "kgID"
  )
  const appGraphs = createMemo<AccessibleKnowledgeGraph[]>(() =>
    retainedGraphs.filter(isProvisionedAppGraph)
  )

  const confirmDelete = (g: AccessibleKnowledgeGraph) => {
    const label = g.name || g.alias || g.appID
    showConfirmationDialog({
      title: t(msg("Delete your data in {{label}}?"), { label }),
      content: t(
        msg(
          "This permanently deletes your memories and content in this app Space. The app itself is unaffected and can create a fresh empty Space if you use it again. This can't be undone."
        )
      ),
      confirmLabel: t(msg("Delete Space")),
      cancelLabel: t(msg("Cancel")),
      variant: "destructive",
      onConfirm: () => deleteGraph.mutate(g.appID),
    })
  }

  return (
    <Show when={appGraphs().length > 0}>
      <section aria-labelledby="kg-app-graphs-heading" class="space-y-3">
        <div>
          <h3 id="kg-app-graphs-heading" class="text-sm font-semibold">
            <T>App Spaces</T>
          </h3>
          <p class="mt-1 text-sm text-muted-foreground">
            <T>
              Spaces other apps created for you. Deleting one removes your data
              in it without affecting the app.
            </T>
          </p>
        </div>
        <ul class="space-y-2" aria-label={t(msg("App Spaces"))}>
          <For each={appGraphs()} keyed={(item) => item.kgID}>
            {(g) => (
              <li class="flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
                <div class="min-w-0">
                  <p class="truncate text-sm font-medium">
                    {g().name || g().alias || g().appID}
                  </p>
                  <p class="truncate font-mono text-xs text-muted-foreground">
                    {g().appID}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  class="text-destructive"
                  disabled={deleteGraph.isPending}
                  onClick={() => confirmDelete(g())}
                  aria-label={t(msg("Delete your data in {{label}}"), {
                    label: g().name || g().appID,
                  })}
                >
                  <Trash2 class="h-4 w-4" />
                  <T>Delete</T>
                </Button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}

/**
 * Spaces & sharing, or (view="encryption") the Encryption tab of Privacy &
 * security. Both views share the Space picker and the managed-Space gate, so
 * encryption is offered for exactly the Spaces the caller can manage.
 */
export default function KnowledgeGraphsTabContent(props: {
  sovereignPersonal?: boolean
  view?: "sharing" | "encryption"
  /** Sharing view: opens the Encryption tab. */
  onOpenEncryption?: () => void
  /** Encryption view: opens Spaces & sharing. */
  onOpenSharing?: () => void
}) {
  const isEncryptionView = () => props.view === "encryption"
  const t = useT()
  const { user } = useAuth()
  const accessibleQuery = useAccessibleKnowledgeGraphs()
  const companiesQuery = useCompanies()
  const [retainedAccess, setRetainedAccess] = createStore<
    AccessibleKnowledgeGraph[]
  >([])
  const [retainedCompanies, setRetainedCompanies] = createStore<Company[]>([])
  let retainedUserID = user()?.uid
  createEffect(
    () => [user()?.uid],
    () => {
      const userID = user()?.uid
      if (retainedUserID !== userID || !userID) {
        retainedUserID = userID
        setRetainedAccess(reconcile([], (item) => item["kgID"]))
        setRetainedCompanies(reconcile([], (item) => item["id"]))
      }
    }
  )
  createEffect(
    () => [
      accessibleQuery.error,
      companiesQuery.error,
      accessibleQuery.isSuccess,
      companiesQuery.isSuccess,
      deepData(queryData(accessibleQuery)),
      deepData(queryData(companiesQuery)),
    ],
    () => {
      const revoked =
        hasErrorStatus(accessibleQuery.error, 401) ||
        hasErrorStatus(accessibleQuery.error, 403) ||
        hasErrorStatus(companiesQuery.error, 401) ||
        hasErrorStatus(companiesQuery.error, 403)
      if (revoked) {
        setRetainedAccess(reconcile([], (item) => item["kgID"]))
        setRetainedCompanies(reconcile([], (item) => item["id"]))
        return
      }
      if (accessibleQuery.isSuccess && accessibleQuery.data)
        setRetainedAccess(
          reconcile(
            [...snapshot(accessibleQuery.data.knowledgeGraphs)],
            (item) => item["kgID"]
          )
        )
      if (companiesQuery.isSuccess && companiesQuery.data)
        setRetainedCompanies(
          reconcile(
            snapshot(companiesQuery.data.companies),
            (item) => item["id"]
          )
        )
    }
  )
  const activeAccessGraph = createMemo(() => {
    return findKnowledgeGraphByAlias(retainedAccess, activeGraphAlias())
  })
  // A person's main memory that an organization took over is listed twice: as
  // their own "main" and as the organization's Space with the same storage.
  const ownMainUID = createMemo(() => {
    const graph = activeAccessGraph()
    if (!graph?.isMain || graph.companyID || graph.mode !== "personal") return
    if (retainedAccess.some((g) => g.companyID && g.kgID === graph.kgID)) return
    return user()?.uid
  })
  const manageableCompanies = createMemo(() =>
    retainedCompanies.map((company) => ({ id: company.id, role: company.role }))
  )
  const managedCompany = createMemo(() => {
    const companyID = activeAccessGraph()?.companyID
    if (!companyID) return undefined
    return retainedCompanies.find(
      (company) =>
        company.id === companyID &&
        (company.role === "owner" || company.role === "admin")
    )
  })
  const managedMainCompany = createMemo(() =>
    activeAccessGraph()?.isCompanyMain ? managedCompany() : undefined
  )
  // The accessible-workspaces response is the identity and permission source.
  // Company membership answers only whether this caller may manage the owning
  // company's graph; aliases and storage ids never participate in that decision.
  const selectedGraph = createMemo<AppResponse | null>(() => {
    const graph = activeAccessGraph()
    if (!graph || !canManageAccessibleGraph(graph, manageableCompanies()))
      return null
    return accessibleGraphToApp(graph)
  })
  const selectedAppId = createMemo<string>(() => selectedGraph()?.appID ?? "")
  const publicHandle = () => {
    const graph = activeAccessGraph()
    const company = managedCompany()
    if (!graph || !company) return
    if (graph.isCompanyMain) return company.slug
    const leaf = graph.graphSlug || graph.appID
    return leaf ? company.slug + "/" + leaf : undefined
  }
  const metricsURL = createMemo(() => {
    const company = managedMainCompany()
    if (company)
      return `/api/v5/companies/${encodeURIComponent(company.id)}/metrics/subscribers`
    if (selectedAppId())
      return `/api/v5/graphs/${encodeURIComponent(selectedAppId())}/metrics/subscribers`
    return activeAccessGraph()?.isMain
      ? "/api/v5/me/metrics/subscribers"
      : undefined
  })
  // The same managed-Space decision, shaped for the template publish card.
  const managedTemplateSpace = createMemo<ManagedSpace | null>(() => {
    const graph = selectedGraph()
    const access = activeAccessGraph()
    if (!graph || !access) return null
    const company = access.mode === "company" ? access.companyID : undefined
    return {
      appID: graph.appID,
      name: graph.name || access.name,
      companyId: company || undefined,
      companyName: company ? access.companyName : undefined,
    }
  })
  // Archive belongs on Spaces the caller manages, never Personal Main or an
  // organization's own main Space.
  const archivableGraph = createMemo(() => {
    const graph = activeAccessGraph()
    return graph && canArchiveAccessibleGraph(graph, !!selectedGraph())
      ? graph
      : undefined
  })
  const isMainSelected = createMemo(() => {
    const alias = activeGraphAlias()
    return !alias || alias === "main"
  })
  // A Space the caller owns outright can be merged into another of theirs
  // (DITTO-2669); team Spaces and the personal Space cannot be the source.
  const mergeableSpace = createMemo(() => {
    const graph = activeAccessGraph()
    return graph &&
      !graph.isMain &&
      graph.owned &&
      graph.mode === "personal" &&
      !graph.companyID &&
      graph.appID
      ? graph
      : undefined
  })
  const [mergeOpen, setMergeOpen] = createSignal(false)
  // Hold company config only while membership is actually resolving. A loaded
  // member/editor/viewer is a stable non-manager state, not a loading state.
  const isConfigLoading = createMemo(
    () =>
      !isMainSelected() &&
      (!activeAccessGraph() ||
        (activeAccessGraph()?.mode === "company" && !managedCompany()))
  )
  // A non-main alias that doesn't resolve to a graph the user owns/manages (e.g.
  // a subscribed/foreign graph) — once the owned list AND the companies list have
  // loaded, the active alias's kg_id has resolved, and the graph isn't one the
  // caller manages via a company.
  const isForeignSelected = createMemo(
    () =>
      !isMainSelected() &&
      !accessibleQuery.isPending &&
      !companiesQuery.isPending &&
      !selectedGraph()
  )

  return (
    <SettingsPage class="settings-groups-page">
      <SettingsGroup
        title={<T>Active Space</T>}
        description={
          isEncryptionView() ? (
            <T>
              Choose a Space to manage extra protection for its cloud memories.
            </T>
          ) : (
            <T>Choose a Space to manage its privacy and access.</T>
          )
        }
        bodyClass="settings-form-body"
      >
        <GraphSwitcher />
        <Show when={activeAccessGraph()?.mode === "company"}>
          <div class="settings-context-note mt-3 flex items-center gap-3">
            <Building2 class="h-4 w-4 shrink-0 text-primary" />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium">
                <T>
                  Owned by{" "}
                  <Var>
                    {activeAccessGraph()?.companyName || t(msg("this company"))}
                  </Var>
                </T>
              </p>
              <p class="truncate text-xs text-muted-foreground">
                @{activeAccessGraph()?.companySlug} ·{" "}
                <T>
                  Your role: <Var>{activeAccessGraph()?.role}</Var>
                </T>
              </p>
            </div>
            <Badge variant="outline">
              <T>Company Memory</T>
            </Badge>
          </div>
        </Show>
        {/* Shown to everyone whose searches start them, also to guests who
            cannot manage the Space. */}
        <Show when={activeAccessGraph()?.searchWorkflows}>
          <p class="mt-3 text-sm text-muted-foreground">
            <T>
              Workflows in this Space receive the text of searches made here.
              Ditto deletes it from finished workflow runs after 30 days.
            </T>
          </p>
        </Show>
      </SettingsGroup>

      <Show
        when={!isForeignSelected()}
        fallback={
          <div class="space-y-4">
            <p class="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
              <T>
                You don't manage this Space. Switch to your personal Space or a
                Space you manage to change its settings.
              </T>
            </p>
            <Show when={!isEncryptionView() && activeAccessGraph()?.appID}>
              <SpaceMCPServersPanel
                appId={() => activeAccessGraph()?.appID ?? ""}
              />
            </Show>
          </div>
        }
      >
        {/* Hold controls only while authoritative access/membership is loading. */}
        <Show
          when={!isConfigLoading()}
          fallback={
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 class="h-4 w-4 animate-spin" />
              <T>Loading Spaces & sharing...</T>
            </div>
          }
        >
          {/* Encryption lives on Privacy & security (DITTO-2597); Spaces &
              sharing points there. Encryption and visibility use the full kg_id. */}
          <Show
            when={isEncryptionView()}
            fallback={
              <Show when={props.onOpenEncryption}>
                {(open) => (
                  <SettingsGroup title={<T>Encryption</T>}>
                    <SettingsRow
                      title={<T>Manage protection for this Space</T>}
                      description={
                        <T>Encryption is in Settings › Privacy & security.</T>
                      }
                      action={
                        <ModalButton onClick={() => open()()}>
                          <T>Manage encryption</T>
                        </ModalButton>
                      }
                    />
                  </SettingsGroup>
                )}
              </Show>
            }
          >
            <Show when={user()?.uid} keyed>
              {(_uid) => (
                <GraphEncryptionPanel
                  managedBySovereign={
                    props.sovereignPersonal &&
                    activeAccessGraph()?.isMain &&
                    !activeAccessGraph()?.companyID &&
                    activeAccessGraph()?.mode === "personal"
                  }
                  kg={() => activeAccessGraph()?.kgID ?? ""}
                />
              )}
            </Show>
          </Show>
          <Show when={!isEncryptionView()}>
            <Show when={ownMainUID()} keyed>
              {(uid) => <ClearSearchHistory uid={uid} />}
            </Show>
            {/* Personal and company child graphs use their authoritative graph
              slug. Only a company main graph is addressed by the company handle. */}
            <Show
              when={managedMainCompany()}
              fallback={
                <Show when={selectedGraph()}>
                  {(g) => <SlugRenameCard graph={g()} />}
                </Show>
              }
            >
              {(company) => (
                <section class="space-y-1">
                  <h3 class="text-sm font-semibold">
                    <T>Space address</T>
                  </h3>
                  <p class="text-sm text-muted-foreground">
                    <T>
                      This company Space uses the company handle: @
                      <Var>{company().slug}</Var>. Change it in the{" "}
                      <a
                        class="underline underline-offset-2"
                        href={serviceURL("admin")}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Admin console
                      </a>
                      .
                    </T>
                  </p>
                </section>
              )}
            </Show>

            {/* Visibility + subscribers for the SELECTED graph (main or a graph you
              own) — same controls as your personal Space, per graph. */}
            <Show when={metricsURL()} keyed>
              {(url) => <SpaceAdoption url={url} />}
            </Show>
            <GraphSharingPanel
              kg={() =>
                selectedAppId() || managedMainCompany()
                  ? (activeAccessGraph()?.kgID ?? "")
                  : ""
              }
              appId={selectedAppId}
              handle={publicHandle()}
            />
            <Show when={selectedAppId()}>
              <SpaceMCPServersPanel appId={selectedAppId} />
              <SpaceThreadPrivacyCard appId={selectedAppId} />
            </Show>
            {/* The server refuses this for a Space no organization owns. */}
            <Show when={selectedAppId() && activeAccessGraph()?.companyID}>
              <SpaceStudentChatBillingCard appId={selectedAppId} />
            </Show>
            <Show when={managedCompany()}>
              {(company) => <CompanyShowcaseHandoffCard company={company()} />}
            </Show>
            <Show when={managedCompany()?.id} keyed>
              {(companyId) => (
                <OrgStudentChatBillingCard companyId={companyId} />
              )}
            </Show>
            <SubscribersList kg={selectedAppId} />
            <Show when={archivableGraph()}>
              {(graph) => <ArchiveSpaceCard graph={graph()} />}
            </Show>
            <Show when={mergeableSpace()}>
              {(space) => (
                <SettingsGroup title={<T>Merge</T>}>
                  <SettingsRow
                    title={<T>Merge into another Space</T>}
                    description={
                      <T>
                        Move{" "}
                        <Var name="space">{space().name || space().alias}</Var>
                        's memories, chats and files into another Space, then
                        delete{" "}
                        <Var name="space">{space().name || space().alias}</Var>.
                      </T>
                    }
                    action={
                      <ModalButton
                        variant="outline"
                        onClick={() => setMergeOpen(true)}
                        data-testid="space-settings-merge"
                      >
                        <T>Merge Space</T>
                      </ModalButton>
                    }
                  />
                  <SpaceMergeDialog
                    open={mergeOpen()}
                    onOpenChange={setMergeOpen}
                    sourceAppID={space().appID}
                  />
                </SettingsGroup>
              )}
            </Show>
          </Show>
        </Show>
      </Show>

      <MobileEgressTunnel />
      <Show
        when={!isEncryptionView()}
        fallback={
          <>
            <Show when={props.onOpenSharing}>
              {(open) => (
                <p class="text-sm text-muted-foreground">
                  <T>Who can see a Space is set in</T>{" "}
                  <button
                    type="button"
                    class="underline underline-offset-2"
                    onClick={() => open()()}
                  >
                    <T>Spaces & sharing</T>
                  </button>
                  .
                </p>
              )}
            </Show>
          </>
        }
      >
        <SharedWithYouPanel />
        <SubscribePanel />
        <SubscriptionsList />

        {/* Outside the managed-Space gate: anyone can start a Space from a
          template; only a Space the caller manages gets the publish card. */}
        <SpaceTemplatesSection managedSpace={managedTemplateSpace} />

        {/* Archived Spaces are out of the switcher above; this is where they
          are found and restored. Hidden when there are none. */}
        <ArchivedSpacesPanel />

        <AppGraphsPanel />
      </Show>
    </SettingsPage>
  )
}
