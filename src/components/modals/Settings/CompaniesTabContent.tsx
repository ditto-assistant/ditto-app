import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Check,
  ChevronDown,
  Copy,
  Link2,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "@/components/v2/V2AppIcons"
import { useSearchParams } from "@solidjs/router"
import { requestSettings, setSettingsSurfaceTab } from "@/hooks/useHomeScreen"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { toast } from "sonner-solid"
import {
  type Company,
  type CompanyInviteLink,
  type CompanyLifecycleSummary,
  type CompanyMember,
  joinLinkFor,
} from "@/api/companies"
import { Button } from "@/components/ui/button"
import {
  V2SettingsIntro,
  V2SettingsPage,
} from "@/components/v2/V2SettingsPrimitives"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  useAddCompanyDomain,
  useAddCompanyMember,
  useCompanies,
  useCompanyDomains,
  useCompanyInviteLinks,
  useCompanyInvites,
  useCompanyJoinOptions,
  useCompanyLifecycle,
  useCompanyMCPConnectionRequests,
  useCompanyMembers,
  useCompanyMetrics,
  useCreateCompany,
  useCreateCompanyInviteLink,
  useDeleteCompany,
  useDeleteCompanyDomain,
  useJoinCompanyByDomain,
  useMergeCompany,
  useMyCompanyInvitations,
  usePromoteCompanyToTeam,
  useRemoveCompanyMember,
  useRespondToCompanyInvitation,
  useReviewCompanyMCPConnectionRequest,
  useRevokeCompanyInvite,
  useRevokeCompanyInviteLink,
  useUpdateCompany,
  useUpdateCompanyMember,
  useUpdateCompanySlug,
} from "@/hooks/useCompanies"
import {
  useCompanyGraphs,
  useCreateDedicatedGraph,
  useProvisionCompanyGraph,
} from "@/hooks/useAppStore"
import GraphManagementCard from "./GraphManagementCard"
import { msg, T, useT, Var } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { useUser } from "@/hooks/useUser"
import { useAuth } from "@/hooks/useAuth"
import { usageFor, useEntitlements } from "@/hooks/useEntitlements"
import { atLimit, RESOURCE_COMPANY, usageLabel } from "@/api/entitlements"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { COMPANY_TIER, useCompanyTierName } from "@/hooks/usePlanTierName"
import { getErrorMessage, hasErrorStatus } from "@/types/errors"
import UpgradeHandleSection from "./UpgradeHandleSection"
import { FLAG_COMPANY_CREATION_WHITELIST } from "@/api/features"
import { useFeature } from "@/hooks/useFeatures"

type RetainedQuery<D> = {
  isSuccess: boolean
  data?: D
  error?: unknown
  /**
   * Present when the query seeds `initialData` for its disabled key (see
   * `useCompanyMembers`). Those seeds carry `initialDataUpdatedAt: 0`, which is
   * how we tell "nothing has ever been fetched" apart from "the server really
   * did return an empty list" — a distinction a plain `isSuccess` check cannot
   * make, and the difference between retaining the visible rows and wiping
   * them.
   */
  dataUpdatedAt?: number
}

function createRetainedQueryProjection<D>(
  query: RetainedQuery<D>,
  scope: Accessor<string>,
  clear: () => void,
  adopt: (data: D) => void
) {
  const { user } = useAuth()
  let retainedScope = `${user()?.uid ?? ""}:${scope()}`
  let lastData: D | undefined
  let lastDataScope = retainedScope
  createEffect(() => {
    const userID = user()?.uid
    const nextScope = `${userID ?? ""}:${scope()}`
    const error = query.error
    // Read the query dependencies before a scope-change return so a delayed
    // response can still populate the new scope. Pending never replaces an
    // already-visible form with an empty list.
    // `dataUpdatedAt === 0` is the disabled-key seed, never a real response.
    // Adopting it would replace an already-visible list with an empty one:
    // resetting a live query restores that seed, so the members list, the
    // expanded company form and any in-progress invite draft all disappeared
    // mid-refetch.
    const seeded = query.dataUpdatedAt === 0
    const data = query.isSuccess && userID && !seeded ? query.data : undefined
    if (!userID || nextScope !== retainedScope) {
      retainedScope = nextScope
      clear()
    }
    if (!userID) return
    if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
      clear()
      return
    }
    if (data === undefined) return
    // The observer can briefly still expose its previous successful result
    // while its account/parameter key changes. Do not adopt that result into
    // another scope; a cached or freshly fetched result for the new key has
    // its own identity. Returning to the original scope may reuse its cache.
    if (data === lastData && nextScope !== lastDataScope) return
    lastData = data
    lastDataScope = nextScope
    adopt(data)
  })
}

function createRetainedQueryList<T, D>(
  query: RetainedQuery<D>,
  scope: Accessor<string>,
  select: (data: D) => readonly T[],
  key: keyof T & string
) {
  const [items, setItems] = createStore<T[]>([])
  createRetainedQueryProjection(
    query,
    scope,
    () => setItems(reconcile([], { key })),
    (data) => setItems(reconcile([...select(data)], { key }))
  )
  return items
}

function createRetainedQueryValue<T, D>(
  query: RetainedQuery<D>,
  scope: Accessor<string>,
  select: (data: D) => T,
  empty: T
) {
  const [value, setValue] = createSignal<T>(empty)
  createRetainedQueryProjection(
    query,
    scope,
    () => setValue(() => empty),
    (data) => setValue(() => select(data))
  )
  return value
}

// Jump to Settings → Usage (checkout/subscribe) from an upgrade prompt. We're
// already inside the Settings surface, so this just switches the active tab.
function goToUsage() {
  setSettingsSurfaceTab("usage")
  requestSettings()
}

// CompanyPanel manages one company's members, pending invites + domain-join.
function CompanyPanel(props: {
  company: Company
  mergeTargets: Company[]
  atCompanyLimit: boolean
  // The caller's plan (or the creation whitelist) grants team companies.
  canCreateCompanies: boolean
}) {
  const t = useT()
  const companyId = () => props.company.id
  const members = useCompanyMembers(companyId)
  const domains = useCompanyDomains(companyId)
  const invites = useCompanyInvites(companyId)
  const addMember = useAddCompanyMember(companyId)
  const removeMember = useRemoveCompanyMember(companyId)
  const updateMember = useUpdateCompanyMember(companyId)
  const [pendingRoles, setPendingRoles] = createStore<Record<string, boolean>>(
    {}
  )
  const revokeInvite = useRevokeCompanyInvite(companyId)
  const addDomain = useAddCompanyDomain(companyId)
  const deleteDomain = useDeleteCompanyDomain(companyId)
  const updateSlug = useUpdateCompanySlug(companyId)
  const updateCompany = useUpdateCompany(companyId)
  const metrics = useCompanyMetrics(companyId)
  // Company-owned graphs.
  const companyGraphs = useCompanyGraphs(companyId)
  const createGraph = useCreateDedicatedGraph()
  const provisionGraph = useProvisionCompanyGraph()
  const isManager = () =>
    props.company.role === "owner" || props.company.role === "admin"
  const isOwner = () => props.company.role === "owner"
  const mcpConnectionRequests = useCompanyMCPConnectionRequests(
    companyId,
    isManager
  )
  const reviewMCPConnection = useReviewCompanyMCPConnectionRequest(companyId)
  const lifecycle = useCompanyLifecycle(companyId, isOwner)
  const deleteCompanyMutation = useDeleteCompany(companyId)
  const mergeCompanyMutation = useMergeCompany(companyId)
  const [deleteOpen, setDeleteOpen] = createSignal(false)
  const [deleteConfirmation, setDeleteConfirmation] = createSignal("")
  const [mergeOpen, setMergeOpen] = createSignal(false)
  const [confirmingMCPRemovalID, setConfirmingMCPRemovalID] = createSignal("")
  const [reviewingMCPRequestIDs, setReviewingMCPRequestIDs] = createSignal(
    new Set<string>()
  )
  const [mergeTargetID, setMergeTargetID] = createSignal("")
  const [mergeConfirmation, setMergeConfirmation] = createSignal("")
  const deleteToken = () => `@${props.company.slug}`
  const mergeTarget = () =>
    props.mergeTargets.find((company) => company.id === mergeTargetID())
  const mergeToken = () => {
    const target = mergeTarget()
    return target ? `merge @${props.company.slug} into @${target.slug}` : ""
  }
  const lifecycleSummary = createRetainedQueryValue(
    lifecycle,
    companyId,
    (data) => data,
    undefined as CompanyLifecycleSummary | undefined
  )
  const confirmDeleteCompany = async () => {
    if (deleteConfirmation().trim() !== deleteToken()) return
    try {
      await deleteCompanyMutation.mutateAsync()
      setDeleteOpen(false)
      setDeleteConfirmation("")
      toast.success(t(msg("{{name}} deleted"), { name: props.company.name }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  const confirmMergeCompany = async () => {
    const target = mergeTarget()
    if (!target || mergeConfirmation().trim() !== mergeToken()) return
    try {
      const result = await mergeCompanyMutation.mutateAsync(target.id)
      setMergeOpen(false)
      setMergeConfirmation("")
      toast.success(
        t(msg("{{name}} merged into {{target}}"), {
          name: props.company.name,
          target: result?.target.name || target.name,
        })
      )
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  // A team company (kind='company') has the full team surface — members, invites,
  // domains. A 'personal' company is the single-user dev-org shell: those actions
  // 402 server-side (requireTeamCompany), so the UI hides them and offers in-place
  // promotion instead.
  const isTeam = () => props.company.kind === "company"
  const { user: authUser } = useAuth()
  const tierName = useCompanyTierName()
  const promote = usePromoteCompanyToTeam(companyId)
  // Promotion consumes a team-company slot, so it needs a plan that grants
  // companies or the temporary per-user whitelist.
  const canPromote = () => !props.atCompanyLimit && props.canCreateCompanies
  const doPromote = async () => {
    try {
      await promote.mutateAsync()
      toast.success(
        t(msg("{{name}} is now a team company. Invite away!"), {
          name: props.company.name,
        })
      )
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  const [newGraphName, setNewGraphName] = createSignal("")
  const graphList = createRetainedQueryList(
    companyGraphs,
    companyId,
    (data) => data.graphs,
    "appID"
  )
  const createCompanyGraph = async () => {
    const n = newGraphName().trim()
    if (!n) return
    try {
      await createGraph.mutateAsync({ name: n, companyId: companyId() })
      setNewGraphName("")
      toast.success(t(msg("Created {{name}}"), { name: n }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  const provisionCompanyMainGraph = async () => {
    try {
      await provisionGraph.mutateAsync(companyId())
      toast.success(t(msg("Company Space created")))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  const retainedMetricSeries = createRetainedQueryList(
    metrics,
    companyId,
    (data) => data.series,
    "date"
  )
  const subscriberCount = createRetainedQueryValue(
    metrics,
    companyId,
    (data) => data.currentSubscribers,
    0
  )
  // Last ~14 cumulative points for a compact sparkline.
  const sparkline = () => {
    const series = retainedMetricSeries
    return series.slice(-14)
  }
  const sparkMax = createMemo(() =>
    sparkline().reduce((m, p) => Math.max(m, p.cumulative), 1)
  )

  const [email, setEmail] = createSignal("")
  const [role, setRole] = createSignal("member")
  const [domain, setDomain] = createSignal("")
  // Inline name editor (mirrors the handle editor below).
  const [editingName, setEditingName] = createSignal(false)
  const [nameDraft, setNameDraft] = createSignal("")
  // Inline handle editor.
  const [editingHandle, setEditingHandle] = createSignal(false)
  const [handleDraft, setHandleDraft] = createSignal("")

  const beginEditName = () => {
    setNameDraft(props.company.name)
    setEditingName(true)
  }
  const saveName = async () => {
    const next = nameDraft().trim()
    if (!next || next === props.company.name) {
      setEditingName(false)
      return
    }
    try {
      await updateCompany.mutateAsync({ name: next })
      setEditingName(false)
      toast.success(t(msg("Renamed to {{name}}"), { name: next }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  const beginEditHandle = () => {
    setHandleDraft(props.company.slug)
    setEditingHandle(true)
  }
  const saveHandle = async () => {
    const next = handleDraft().trim().replace(/^@/, "")
    if (!next || next === props.company.slug) {
      setEditingHandle(false)
      return
    }
    try {
      await updateSlug.mutateAsync(next)
      setEditingHandle(false)
      toast.success(t(msg("Handle is now @{{handle}}"), { handle: next }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  // The accept link from the most recent invite (shown once, copyable — email
  // delivery isn't wired yet, so the admin sends it manually).
  const [lastInviteURL, setLastInviteURL] = createSignal("")

  // Removed members are no longer part of the company, so they don't belong in
  // the Members list (the backfill can leave several "removed" rows for one user,
  // which otherwise show up as confusing duplicates). Pending invites render in
  // their own section below.
  // Guard only on pending (suspense risk); on a failed background refetch the
  // query keeps its last data with status "error", and we still want to render
  // it so the isError && empty gate below doesn't blow away a live list.
  const retainedMembers = createRetainedQueryList(
    members,
    companyId,
    (data) => data.members,
    "id"
  )
  const memberList = (): CompanyMember[] =>
    retainedMembers.filter((m) => m.status !== "removed")
  const domainList = createRetainedQueryList(
    domains,
    companyId,
    (data) => data.domains,
    "id"
  )
  const inviteList = createRetainedQueryList(
    invites,
    companyId,
    (data) => data.invites,
    "id"
  )
  const mcpRequestList = createRetainedQueryList(
    mcpConnectionRequests,
    companyId,
    (data) => data.requests,
    "id"
  )

  const reviewMCPRequest = async (
    requestId: string,
    status: "approved" | "denied"
  ) => {
    setReviewingMCPRequestIDs((current) => new Set(current).add(requestId))
    try {
      await reviewMCPConnection.mutateAsync({ requestId, status })
      setConfirmingMCPRemovalID("")
      toast.success(
        status === "approved"
          ? t(msg("MCP connection approved"))
          : t(msg("MCP connection access removed"))
      )
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setReviewingMCPRequestIDs((current) => {
        const next = new Set(current)
        next.delete(requestId)
        return next
      })
    }
  }

  const copy = (text: string) => {
    copyTextToClipboard(text).then((ok) =>
      ok
        ? toast.success(t(msg("Invite link copied")))
        : toast.error(t(msg("Copy failed")))
    )
  }

  // ===== shareable invite links =====
  const inviteLinks = useCompanyInviteLinks(companyId)
  const createLink = useCreateCompanyInviteLink(companyId)
  const revokeLink = useRevokeCompanyInviteLink(companyId)
  const [linkAudience, setLinkAudience] = createSignal<
    "domains" | "emails" | "anyone"
  >("anyone")
  const [linkRole, setLinkRole] = createSignal("member")
  const [linkDomains, setLinkDomains] = createSignal("")
  const [linkEmails, setLinkEmails] = createSignal("")
  const [linkExpiry, setLinkExpiry] = createSignal("0") // days; "0" = never

  const linkList = createRetainedQueryList(
    inviteLinks,
    companyId,
    (data) => data.links,
    "id"
  )

  // parseList splits a free-text field on commas/whitespace/newlines into trimmed,
  // non-empty tokens (used for the domain + email allowlists).
  const parseList = (raw: string): string[] =>
    raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)

  // When switching to the "domains" audience, prefill from the company's existing
  // allowed domains so the common case is one click.
  const onAudienceChange = (next: "domains" | "emails" | "anyone") => {
    setLinkAudience(next)
    if (next === "domains" && !linkDomains().trim()) {
      setLinkDomains(domainList.map((d) => d.domain).join(", "))
    }
  }

  const audienceSummary = (l: CompanyInviteLink): string => {
    if (l.audience === "anyone") return t(msg("Anyone with the link"))
    if (l.audience === "domains")
      return l.allowedDomains.map((d) => `@${d}`).join(", ")
    return l.allowedEmails.length === 1
      ? t(msg("1 email"))
      : t(msg("{{count}} emails"), { count: l.allowedEmails.length })
  }

  const generateLink = async () => {
    const audience = linkAudience()
    const body: {
      audience: "domains" | "emails" | "anyone"
      allowedDomains?: string[]
      allowedEmails?: string[]
      role: string
      expiresInDays?: number
    } = { audience, role: linkRole() }
    if (audience === "domains") {
      const ds = parseList(linkDomains()).map((d) => d.replace(/^@/, ""))
      if (!ds.length) {
        toast.error(t(msg("Add at least one domain")))
        return
      }
      body.allowedDomains = ds
    }
    if (audience === "emails") {
      const es = parseList(linkEmails())
      if (!es.length) {
        toast.error(t(msg("Add at least one email")))
        return
      }
      body.allowedEmails = es
    }
    const days = parseInt(linkExpiry(), 10)
    if (days > 0) body.expiresInDays = days
    try {
      const link = await createLink.mutateAsync(body)
      if (link) {
        // One toast that tells the truth: don't claim "copied" before the
        // clipboard write actually succeeded.
        const copied = await copyTextToClipboard(joinLinkFor(link))
        toast.success(
          copied
            ? t(msg("Invite link created and copied"))
            : t(msg("Invite link created — copy it below"))
        )
      }
      setLinkEmails("")
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  const invite = async () => {
    const e = email().trim()
    if (!e) return
    try {
      const res = await addMember.mutateAsync({ email: e, role: role() })
      setEmail("")
      if (res?.acceptURL) {
        setLastInviteURL(res.acceptURL)
        toast.success(
          t(msg("Invited {{email}} — copy the link to send it"), { email: e })
        )
      } else {
        // Existing Ditto user → a pending invite they accept in their Companies tab.
        toast.success(
          t(msg("Invited {{email}} — they'll see it in their Companies tab"), {
            email: e,
          })
        )
      }
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  const allowDomain = async () => {
    const d = domain().trim().replace(/^@/, "")
    if (!d) return
    try {
      await addDomain.mutateAsync({ domain: d })
      setDomain("")
      toast.success(t(msg("Anyone @{{domain}} can now join"), { domain: d }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  return (
    <div class="min-w-0 space-y-4 border-t border-border/60 pt-3 [&>*]:min-w-0">
      {/* Editable name */}
      <div>
        <Label for={`company-name-${companyId()}`}>
          <T>Name</T>
        </Label>
        <Show
          when={editingName()}
          fallback={
            <div class="flex items-center gap-2">
              <span class="text-sm">{props.company.name}</span>
              <Show when={isManager()}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-11 w-11 shrink-0 p-0"
                  onClick={beginEditName}
                  aria-label={t(msg("Edit company name"))}
                >
                  <Pencil size={14} />
                </Button>
              </Show>
            </div>
          }
        >
          <div class="flex items-center gap-2">
            <Input
              id={`company-name-${companyId()}`}
              class="h-11 min-w-0 flex-1 max-w-[16rem]"
              value={nameDraft()}
              autofocus
              onInput={(e) => setNameDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveName()
                if (e.key === "Escape") setEditingName(false)
              }}
            />
            <Button
              size="sm"
              class="h-11 w-11 shrink-0 p-0"
              disabled={updateCompany.isPending}
              onClick={saveName}
              aria-label={t(msg("Save name"))}
            >
              <Check size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-11 w-11 shrink-0 p-0"
              onClick={() => setEditingName(false)}
              aria-label={t(msg("Cancel"))}
            >
              <X size={14} />
            </Button>
          </div>
        </Show>
        <p class="text-xs text-muted-foreground">
          <T>Your company's display name.</T>
        </p>
      </div>

      {/* Editable handle */}
      <div>
        <Label for={`company-handle-${companyId()}`}>
          <T>Handle</T>
        </Label>
        <Show
          when={editingHandle()}
          fallback={
            <div class="flex items-center gap-2">
              <span class="text-sm text-muted-foreground">
                @{props.company.slug}
              </span>
              <Show when={isManager()}>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-11 w-11 shrink-0 p-0"
                  onClick={beginEditHandle}
                  aria-label={t(msg("Edit company handle"))}
                >
                  <Pencil size={14} />
                </Button>
              </Show>
            </div>
          }
        >
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted-foreground">@</span>
            <Input
              id={`company-handle-${companyId()}`}
              class="h-11 min-w-0 flex-1 max-w-[16rem]"
              value={handleDraft()}
              autofocus
              onInput={(e) => setHandleDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveHandle()
                if (e.key === "Escape" && !updateSlug.isPending)
                  setEditingHandle(false)
              }}
            />
            <Button
              size="sm"
              class="h-11 w-11 shrink-0 p-0"
              disabled={updateSlug.isPending}
              onClick={saveHandle}
              aria-label={t(msg("Save handle"))}
            >
              <Check size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-11 w-11 shrink-0 p-0"
              disabled={updateSlug.isPending}
              onClick={() => setEditingHandle(false)}
              aria-label={t(msg("Cancel"))}
            >
              <X size={14} />
            </Button>
          </div>
        </Show>
        <p class="text-xs text-muted-foreground">
          <T>
            Your company's public handle. Lowercase letters, numbers, and
            hyphens.
          </T>
        </p>
      </div>

      {/* Subscriber metrics */}
      <div class="rounded-md border border-border/60 p-3">
        <div class="flex items-baseline justify-between">
          <Label>
            <T>Subscribers</T>
          </Label>
          <span class="text-2xl font-semibold tabular-nums">
            {subscriberCount()}
          </span>
        </div>
        <Show
          when={sparkline().length > 0}
          fallback={
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                No subscribers yet. Publish your company Space and share its
                handle to start growing.
              </T>
            </p>
          }
        >
          <div
            class="mt-2 flex h-12 items-end gap-0.5"
            aria-label={t(msg("Subscriber growth over time"))}
          >
            <For each={sparkline()}>
              {(p) => (
                <div
                  class="flex-1 rounded-sm bg-amber-500/70"
                  style={{
                    height: `${Math.max(6, (p.cumulative / sparkMax()) * 100)}%`,
                  }}
                  title={t(msg("{{date}}: {{count}} total"), {
                    date: p.date,
                    count: p.cumulative,
                  })}
                />
              )}
            </For>
          </div>
          <p class="mt-1 text-xs text-muted-foreground">
            <T>Total subscribers over time.</T>
          </p>
        </Show>
      </div>

      {/* Members */}
      <div class="space-y-2">
        <h4 class="text-sm font-medium">
          <T>Members</T>
        </h4>
        <Switch
          fallback={
            <For
              each={memberList()}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>No members yet.</T>
                </p>
              }
            >
              {(m) => (
                <div class="flex items-center justify-between gap-2 text-sm">
                  <span class="min-w-0 truncate">
                    {m.name || m.handle || m.email || m.userUid}
                    <Show when={m.handle && m.name}>
                      <span class="ml-1.5 text-xs text-muted-foreground">
                        @{m.handle}
                      </span>
                    </Show>
                    <Show when={m.status !== "active"}>
                      <span class="ml-1 text-xs text-amber-600">
                        ({m.status})
                      </span>
                    </Show>
                  </span>
                  <div class="flex shrink-0 items-center gap-2">
                    {/* Managers can change a non-owner member's role; the owner's
                      role is fixed (transfer ownership is a separate flow). */}
                    <Show
                      when={isManager() && m.role !== "owner"}
                      fallback={
                        <span class="rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {m.role}
                        </span>
                      }
                    >
                      <select
                        class="h-11 rounded-md border border-input bg-background px-2 text-xs"
                        value={m.role}
                        disabled={!!pendingRoles[m.id]}
                        aria-label={t(msg("Role for {{name}}"), {
                          name: m.name || m.handle || m.userUid,
                        })}
                        onChange={async (e) => {
                          const select = e.currentTarget
                          const previousRole = m.role
                          const role = select.value
                          if (role === previousRole || pendingRoles[m.id])
                            return
                          setPendingRoles(m.id, true)
                          try {
                            await updateMember.mutateAsync({
                              memberId: m.id,
                              role,
                            })
                            toast.success(
                              t(msg("Role updated to {{role}}"), { role })
                            )
                          } catch (err) {
                            select.value = previousRole
                            toast.error(getErrorMessage(err))
                          } finally {
                            setPendingRoles(m.id, false)
                          }
                        }}
                      >
                        <option value="viewer">{t(msg("Viewer"))}</option>
                        <option value="member">{t(msg("Member"))}</option>
                        <option value="admin">{t(msg("Admin"))}</option>
                      </select>
                    </Show>
                    <Show when={isManager() && m.role !== "owner"}>
                      <button
                        type="button"
                        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t(msg("Remove {{name}}"), {
                          name: m.email || m.userUid,
                        })}
                        onClick={async () => {
                          try {
                            await removeMember.mutateAsync(m.id)
                          } catch (err) {
                            toast.error(getErrorMessage(err))
                          }
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          }
        >
          <Match when={members.isError && memberList().length === 0}>
            <ErrorState
              title={t(msg("Couldn't load members"))}
              message={t(
                msg(
                  "Something went wrong fetching members. Check your connection and try again."
                )
              )}
              onRetry={() => void members.refetch()}
            />
          </Match>
          <Match
            when={
              (members.isLoading ||
                members.isPending ||
                members.dataUpdatedAt === 0) &&
              memberList().length === 0
            }
          >
            <p class="text-xs text-muted-foreground">
              <T>Loading…</T>
            </p>
          </Match>
        </Switch>
        {/* Personal company: team features are gated server-side. Show why and
            offer in-place promotion (keeps handle, graph, memories) instead of an
            invite form that would only 402. */}
        <Show when={isManager() && !isTeam()}>
          <div class="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
            <div class="flex items-start gap-2">
              <Building2 class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-sm font-medium">
                  <T>Invite teammates</T>
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    <Var>{props.company.name}</Var> is a personal company for
                    just you. Upgrade it to a team company to invite members,
                    allow email domains, and share invite links. Your handle,
                    Space, and memories stay exactly as they are.
                  </T>
                </p>
                <Show
                  when={canPromote()}
                  fallback={
                    <button
                      type="button"
                      onClick={goToUsage}
                      class="mt-1 flex min-h-11 items-center gap-1 text-xs text-foreground underline hover:decoration-2"
                    >
                      <Lock size={12} />{" "}
                      <Show
                        when={!props.atCompanyLimit}
                        fallback={
                          <T>Team company limit reached. Manage your plan.</T>
                        }
                      >
                        <T>
                          Upgrade to the <Var>{tierName()}</Var> plan to invite
                          teammates
                        </T>
                      </Show>
                    </button>
                  }
                >
                  <Button
                    size="sm"
                    class="mt-2"
                    disabled={promote.isPending}
                    onClick={doPromote}
                  >
                    {promote.isPending ? (
                      <T>Upgrading…</T>
                    ) : (
                      <T>Upgrade to invite teammates</T>
                    )}
                  </Button>
                </Show>
              </div>
            </div>
          </div>
        </Show>
        {/* Inviting members is a manager-only action (the backend also enforces
            requireCompanyManager). */}
        <Show when={isManager() && isTeam()}>
          <div class="flex flex-wrap items-end gap-2">
            <div class="min-w-0 flex-1 basis-full space-y-1 sm:basis-0">
              <Label for={`email-${companyId()}`}>
                <T>Invite by email</T>
              </Label>
              <Input
                id={`email-${companyId()}`}
                type="email"
                value={email()}
                placeholder="person@company.com"
                onInput={(e) => setEmail(e.currentTarget.value)}
              />
            </div>
            <div class="space-y-1">
              <Label for={`invite-role-${companyId()}`}>
                <T>Role</T>
              </Label>
              <select
                id={`invite-role-${companyId()}`}
                class="h-11 rounded-md border border-input bg-background px-2 text-sm"
                value={role()}
                onChange={(e) => setRole(e.currentTarget.value)}
                aria-label={t(msg("Member invite role"))}
              >
                <option value="member">{t(msg("Member"))}</option>
                <option value="admin">{t(msg("Admin"))}</option>
                <option value="viewer">{t(msg("Viewer"))}</option>
              </select>
            </div>
            <Button size="sm" disabled={addMember.isPending} onClick={invite}>
              <T>Add</T>
            </Button>
          </div>
          {/* The accept link for the most-recent invite (copy + send manually). */}
          <Show when={lastInviteURL()}>
            <div class="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 p-2">
              <code class="min-w-0 flex-1 truncate text-xs">
                {lastInviteURL()}
              </code>
              <button
                type="button"
                class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={t(msg("Copy invite link"))}
                onClick={() => copy(lastInviteURL())}
              >
                <Copy size={14} />
              </button>
            </div>
          </Show>
        </Show>
      </div>

      {/* Pending invites — manager-only (the revoke control mutates membership). */}
      <Show when={isManager() && invites.isError}>
        <ErrorState
          title={t(msg("Couldn't load pending invites"))}
          message={t(msg("Check your connection and try again."))}
          onRetry={() => void invites.refetch()}
        />
      </Show>
      <Show when={isManager() && invites.isPending && inviteList.length === 0}>
        <p role="status" class="text-xs text-muted-foreground">
          <T>Loading invitations…</T>
        </p>
      </Show>
      <Show when={isManager() && inviteList.length > 0}>
        <div class="space-y-2">
          <h4 class="text-sm font-medium">
            <T>Pending invites</T>
          </h4>
          <For each={inviteList}>
            {(inv) => (
              <div class="flex items-center justify-between gap-2 text-sm">
                <span class="min-w-0 truncate">
                  {inv.email}
                  <span class="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                    {inv.role}
                  </span>
                </span>
                <button
                  type="button"
                  class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label={t(msg("Revoke invite for {{email}}"), {
                    email: inv.email,
                  })}
                  onClick={async () => {
                    try {
                      await revokeInvite.mutateAsync(inv.id)
                    } catch (err) {
                      toast.error(getErrorMessage(err))
                    }
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={isManager() && isTeam()}>
        <div class="space-y-2">
          <div class="flex items-start gap-2">
            <ShieldCheck class="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div>
              <h4 class="text-sm font-medium">
                <T>MCP connection access</T>
              </h4>
              <p class="text-xs text-muted-foreground">
                <T>
                  Approve a member's personal MCP connection for this company.
                  Each agent's Limited access setting still controls its tools.
                </T>
              </p>
            </div>
          </div>

          <Show
            when={mcpConnectionRequests.isError && mcpRequestList.length === 0}
          >
            <ErrorState
              title={t(msg("Couldn't load MCP requests"))}
              message={t(msg("Check your connection and try again."))}
              onRetry={() => void mcpConnectionRequests.refetch()}
            />
          </Show>
          <Show
            when={
              (!mcpConnectionRequests.isLoading &&
                !mcpConnectionRequests.isPending) ||
              mcpRequestList.length > 0
            }
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>Loading MCP requests…</T>
              </p>
            }
          >
            <div class="overflow-hidden rounded-lg border border-border">
              <For
                each={mcpRequestList}
                fallback={
                  <p class="px-3 py-4 text-xs text-muted-foreground">
                    <T>No MCP connection requests.</T>
                  </p>
                }
              >
                {(request) => {
                  const isOwnRequest = () => request.userUid === authUser()?.uid
                  return (
                    <div class="flex min-h-16 flex-col items-stretch gap-3 border-b border-border px-3 py-2.5 last:border-b-0 sm:flex-row sm:items-center">
                      <span class="min-w-0 flex-1">
                        <span class="block truncate text-sm font-medium text-foreground">
                          {request.mcpServerName}
                        </span>
                        <span class="block truncate text-xs text-muted-foreground">
                          {request.requesterName}
                          <Show when={request.requesterEmail}>
                            <> · {request.requesterEmail}</>
                          </Show>
                        </span>
                      </span>
                      <Show
                        when={!isOwnRequest()}
                        fallback={
                          <span class="shrink-0 text-xs text-muted-foreground">
                            <Show
                              when={request.status === "approved"}
                              fallback={<T>Another manager must review</T>}
                            >
                              <T>
                                Approved · another manager must remove access
                              </T>
                            </Show>
                          </span>
                        }
                      >
                        <Show
                          when={request.status === "pending"}
                          fallback={
                            <Show
                              when={confirmingMCPRemovalID() === request.id}
                              fallback={
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Remove ${request.mcpServerName} access for ${request.requesterName}`}
                                  disabled={reviewingMCPRequestIDs().has(
                                    request.id
                                  )}
                                  onClick={() =>
                                    setConfirmingMCPRemovalID(request.id)
                                  }
                                >
                                  <T>Remove access</T>
                                </Button>
                              }
                            >
                              <div class="flex shrink-0 items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setConfirmingMCPRemovalID("")}
                                >
                                  <T>Cancel</T>
                                </Button>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  aria-label={`Confirm removing ${request.mcpServerName} access for ${request.requesterName}`}
                                  disabled={reviewingMCPRequestIDs().has(
                                    request.id
                                  )}
                                  onClick={() =>
                                    reviewMCPRequest(request.id, "denied")
                                  }
                                >
                                  <T>Confirm removal</T>
                                </Button>
                              </div>
                            </Show>
                          }
                        >
                          <div class="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Deny ${request.mcpServerName} access for ${request.requesterName}`}
                              disabled={reviewingMCPRequestIDs().has(
                                request.id
                              )}
                              onClick={() =>
                                reviewMCPRequest(request.id, "denied")
                              }
                            >
                              <T>Deny</T>
                            </Button>
                            <Button
                              size="sm"
                              aria-label={`Approve ${request.mcpServerName} access for ${request.requesterName}`}
                              disabled={reviewingMCPRequestIDs().has(
                                request.id
                              )}
                              onClick={() =>
                                reviewMCPRequest(request.id, "approved")
                              }
                            >
                              <T>Approve</T>
                            </Button>
                          </div>
                        </Show>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* Company groups */}
      <div class="space-y-2">
        <h4 class="text-sm font-medium">
          <T>Company Spaces</T>
        </h4>
        <p class="text-xs text-muted-foreground">
          <T>
            Spaces owned by this company. Members only see the Spaces explicitly
            shared with them or with a Space they belong to.
          </T>
        </p>
        {/* Provision the company's default graph if it has none yet. */}
        <Show when={isManager() && !props.company.mainKgID}>
          <Button
            size="sm"
            variant="outline"
            disabled={provisionGraph.isPending}
            onClick={provisionCompanyMainGraph}
          >
            <Plus size={14} class="mr-1" />
            <T>
              Create company Space (@<Var>{props.company.slug}</Var>)
            </T>
          </Button>
        </Show>
        {/* Surface a failed groups fetch instead of masquerading as "no
            groups"; gated on empty so a failed background refetch doesn't
            blow away a rendered list. */}
        <Show when={companyGraphs.isError && graphList.length === 0}>
          <p class="text-xs text-destructive">
            <T>Couldn't load this company's Spaces.</T>{" "}
            <button
              type="button"
              class="underline"
              onClick={() => companyGraphs.refetch()}
            >
              <T>Retry</T>
            </button>
          </p>
        </Show>
        {/* Company owners/admins manage each graph (the backend authorizes
            managers on the same management endpoints); other members see the
            read-only list. The MAIN graph is the company's primary KG — keys/
            tools/threads apply, but never Transfer/Archive/Delete/Promote. */}
        <Show when={!(companyGraphs.isError && graphList.length === 0)}>
          <Show
            when={isManager()}
            fallback={
              <For each={graphList}>
                {(g) => (
                  <div class="flex items-center justify-between gap-2 text-sm">
                    <span class="min-w-0 truncate">
                      @{props.company.slug}
                      <Show when={g.path}>/{g.path}</Show>
                      <Show when={g.isMain}>
                        <span class="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          <T>main</T>
                        </span>
                      </Show>
                    </span>
                    <span class="shrink-0 text-xs text-muted-foreground">
                      {g.role}
                    </span>
                  </div>
                )}
              </For>
            }
          >
            <ul class="space-y-2">
              <For each={graphList}>
                {(g) => (
                  <GraphManagementCard
                    appID={g.appID}
                    name={g.name}
                    kind={g.kind}
                    isMain={g.isMain}
                    parentName={
                      g.parentGroupId
                        ? `@${props.company.slug}${
                            graphList.find(
                              (candidate) => candidate.appID === g.parentGroupId
                            )?.path
                              ? `/${graphList.find((candidate) => candidate.appID === g.parentGroupId)?.path}`
                              : ""
                          }`
                        : undefined
                    }
                    canTransfer={!g.isMain}
                    canArchive={!g.isMain}
                    canDelete={!g.isMain}
                    canPromote={!g.isMain && g.kind !== "app"}
                    canCreateChildGraph
                  />
                )}
              </For>
            </ul>
          </Show>
        </Show>
        <Show when={isManager()}>
          <div class="flex items-end gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <Label for={`new-graph-${companyId()}`}>
                <T>New Space</T>
              </Label>
              <Input
                id={`new-graph-${companyId()}`}
                value={newGraphName()}
                placeholder={t(msg("Feedback triage"))}
                onInput={(e) => setNewGraphName(e.currentTarget.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={createGraph.isPending || !newGraphName().trim()}
              onClick={createCompanyGraph}
            >
              <T>Create</T>
            </Button>
          </div>
        </Show>
      </div>

      {/* Shareable invite links — manager-only, team companies only (backend also
          enforces requireTeamCompany). */}
      <Show when={isManager() && isTeam()}>
        <div class="space-y-2">
          <h4 class="text-sm font-medium">
            <T>Invite links</T>
          </h4>
          <p class="text-xs text-muted-foreground">
            <T>
              Create a shareable link your team can use to join. Scope it to
              your allowed domains, a list of emails, or anyone with the link.
              Revoke any link at any time.
            </T>
          </p>

          {/* Error branch gated on empty so a failed background refetch keeps
              showing the already-rendered links. */}
          <Show when={inviteLinks.isError && linkList.length === 0}>
            <ErrorState
              title={t(msg("Couldn't load invite links"))}
              message={t(
                msg(
                  "Something went wrong fetching invite links. Check your connection and try again."
                )
              )}
              onRetry={() => void inviteLinks.refetch()}
            />
          </Show>

          {/* Active + past links */}
          <For each={linkList}>
            {(l) => (
              <div class="min-w-0 space-y-1.5 rounded-md border border-border/60 p-2">
                <div class="flex min-w-0 flex-col items-start justify-between gap-2 text-sm sm:flex-row sm:items-center">
                  <span class="min-w-0 break-words">
                    {audienceSummary(l)}
                    <span class="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {l.role}
                    </span>
                    <span class="ml-1.5 text-xs text-muted-foreground">
                      ·{" "}
                      <T>
                        <Var>{l.useCount}</Var> joined
                      </T>
                    </span>
                    <Show when={!l.active}>
                      <span class="ml-1.5 text-xs text-destructive">
                        {l.revokedAt ? <T>(revoked)</T> : <T>(expired)</T>}
                      </span>
                    </Show>
                  </span>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <Show when={l.active}>
                      <button
                        type="button"
                        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-label={t(msg("Copy invite link"))}
                        onClick={() => copy(joinLinkFor(l))}
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label={t(msg("Revoke invite link"))}
                        onClick={async () => {
                          try {
                            await revokeLink.mutateAsync(l.id)
                            toast.success(t(msg("Invite link revoked")))
                          } catch (err) {
                            toast.error(getErrorMessage(err))
                          }
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </Show>
                  </div>
                </div>
                <Show when={l.active}>
                  <code class="block min-w-0 max-w-full truncate rounded bg-muted/50 px-1.5 py-1 text-xs">
                    {joinLinkFor(l)}
                  </code>
                </Show>
              </div>
            )}
          </For>

          {/* Generator */}
          <div class="space-y-2 rounded-md border border-border/60 p-2">
            <div class="flex flex-wrap items-end gap-2">
              <div class="space-y-1">
                <Label for={`link-audience-${companyId()}`}>
                  <T>Who can join</T>
                </Label>
                <select
                  id={`link-audience-${companyId()}`}
                  class="h-11 rounded-md border border-input bg-background px-2 text-sm"
                  value={linkAudience()}
                  onChange={(e) =>
                    onAudienceChange(
                      e.currentTarget.value as "domains" | "emails" | "anyone"
                    )
                  }
                >
                  <option value="anyone">
                    {t(msg("Anyone with the link"))}
                  </option>
                  <option value="domains">
                    {t(msg("Allowed email domains"))}
                  </option>
                  <option value="emails">{t(msg("Specific emails"))}</option>
                </select>
              </div>
              <div class="space-y-1">
                <Label for={`link-role-${companyId()}`}>
                  <T>Role</T>
                </Label>
                <select
                  id={`link-role-${companyId()}`}
                  class="h-11 rounded-md border border-input bg-background px-2 text-sm"
                  value={linkRole()}
                  onChange={(e) => setLinkRole(e.currentTarget.value)}
                  aria-label={t(msg("Invite link role"))}
                >
                  <option value="member">{t(msg("Member"))}</option>
                  <option value="admin">{t(msg("Admin"))}</option>
                  <option value="viewer">{t(msg("Viewer"))}</option>
                </select>
              </div>
              <div class="space-y-1">
                <Label for={`link-expiry-${companyId()}`}>
                  <T>Expires</T>
                </Label>
                <select
                  id={`link-expiry-${companyId()}`}
                  class="h-11 rounded-md border border-input bg-background px-2 text-sm"
                  value={linkExpiry()}
                  onChange={(e) => setLinkExpiry(e.currentTarget.value)}
                >
                  <option value="0">{t(msg("Never"))}</option>
                  <option value="7">{t(msg("7 days"))}</option>
                  <option value="30">{t(msg("30 days"))}</option>
                  <option value="90">{t(msg("90 days"))}</option>
                </select>
              </div>
            </div>

            <Show when={linkAudience() === "domains"}>
              <div class="space-y-1">
                <Label for={`link-domains-${companyId()}`}>
                  <T>Allowed domains</T>
                </Label>
                <Input
                  id={`link-domains-${companyId()}`}
                  value={linkDomains()}
                  placeholder="omniaura.ai, example.com"
                  onInput={(e) => setLinkDomains(e.currentTarget.value)}
                />
                <p class="text-xs text-muted-foreground">
                  <T>
                    Only people with a verified email at these domains can join.
                  </T>
                </p>
              </div>
            </Show>
            <Show when={linkAudience() === "emails"}>
              <div class="space-y-1">
                <Label for={`link-emails-${companyId()}`}>
                  <T>Allowed emails</T>
                </Label>
                <textarea
                  id={`link-emails-${companyId()}`}
                  class="min-h-[60px] w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
                  value={linkEmails()}
                  placeholder="alice@company.com, bob@company.com"
                  onInput={(e) => setLinkEmails(e.currentTarget.value)}
                />
                <p class="text-xs text-muted-foreground">
                  <T>Only these verified addresses can join with the link.</T>
                </p>
              </div>
            </Show>

            <Button
              size="sm"
              disabled={createLink.isPending}
              onClick={generateLink}
            >
              <Link2 size={14} class="mr-1" />
              <T>Generate link</T>
            </Button>
          </div>
        </div>
      </Show>

      {/* Domain join — manager-only, team companies only (backend also enforces
          requireTeamCompany). */}
      <Show when={isManager() && isTeam()}>
        <div class="space-y-2">
          <h4 class="text-sm font-medium">
            <T>Allowed email domains</T>
          </h4>
          <Show when={domains.isError}>
            <ErrorState
              title={t(msg("Couldn't load email domains"))}
              message={t(msg("Check your connection and try again."))}
              onRetry={() => void domains.refetch()}
            />
          </Show>
          <Show when={domains.isPending && domainList.length === 0}>
            <p role="status" class="text-xs text-muted-foreground">
              <T>Loading email domains…</T>
            </p>
          </Show>
          <p class="text-xs text-muted-foreground">
            <T>
              Anyone with a verified email at these domains can join this
              company.
            </T>
          </p>
          <For each={domainList}>
            {(d) => (
              <div class="flex min-w-0 items-center justify-between gap-2 text-sm">
                <span class="min-w-0 flex-1 break-words">
                  @{d.domain}{" "}
                  <span class="text-xs text-muted-foreground">
                    <T>
                      (joins as <Var>{d.autoJoinRole}</Var>)
                    </T>
                  </span>
                </span>
                <button
                  type="button"
                  class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label={t(msg("Remove {{name}}"), { name: d.domain })}
                  onClick={async () => {
                    try {
                      await deleteDomain.mutateAsync(d.id)
                    } catch (err) {
                      toast.error(getErrorMessage(err))
                    }
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </For>
          <div class="flex items-end gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <Label for={`domain-${companyId()}`}>
                <T>Add domain</T>
              </Label>
              <Input
                id={`domain-${companyId()}`}
                value={domain()}
                placeholder="omniaura.ai"
                onInput={(e) => setDomain(e.currentTarget.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={addDomain.isPending}
              onClick={allowDomain}
            >
              <T>Allow</T>
            </Button>
          </div>
        </div>
      </Show>

      <Show when={isOwner()}>
        <div class="space-y-3 border-t border-border pt-4">
          <Show when={props.mergeTargets.length > 0}>
            <div class="space-y-3">
              <div>
                <h4 class="text-sm font-medium">
                  <T>Merge company</T>
                </h4>
                <p class="mt-1 text-xs text-muted-foreground">
                  <T>
                    Move this company's Spaces, apps, keys, members, domains,
                    and access grants into another company you own. This company
                    is removed after the move succeeds.
                  </T>
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setMergeTargetID(props.mergeTargets[0]?.id ?? "")
                  setMergeConfirmation("")
                  setMergeOpen(true)
                }}
              >
                <ArrowRightLeft class="h-4 w-4" />
                <T>Merge into another company</T>
              </Button>
            </div>
          </Show>

          <div>
            <h4 class="text-sm font-medium">
              <T>Delete company</T>
            </h4>
            <p class="mt-1 text-xs text-muted-foreground">
              <T>
                Permanently remove this company and its company-owned resources.
                Merge it into another company first if anything needs to be
                kept.
              </T>
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            class="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              setDeleteConfirmation("")
              setDeleteOpen(true)
            }}
          >
            <Trash2 class="h-4 w-4" />
            <T>Delete company</T>
          </Button>
        </div>

        <Dialog
          open={mergeOpen()}
          onOpenChange={(open) => {
            setMergeOpen(open)
            if (!open) setMergeConfirmation("")
          }}
        >
          <DialogContent class="max-h-[calc(100dvh-32px)] max-w-md overflow-y-auto overscroll-contain">
            <DialogHeader>
              <DialogTitle>
                <T>
                  Merge <Var>{props.company.name}</Var>
                </T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Choose the company that should keep these resources. The
                  destination's name, handle, and Main Space stay unchanged.
                </T>
              </DialogDescription>
            </DialogHeader>

            <div class="space-y-4">
              <div class="space-y-2">
                <Label for={`merge-target-${companyId()}`}>
                  <T>Destination</T>
                </Label>
                <select
                  id={`merge-target-${companyId()}`}
                  class="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={mergeTargetID()}
                  onChange={(e) => {
                    setMergeTargetID(e.currentTarget.value)
                    setMergeConfirmation("")
                  }}
                >
                  <For each={props.mergeTargets}>
                    {(company) => (
                      <option value={company.id}>
                        {company.name} (@{company.slug})
                      </option>
                    )}
                  </For>
                </select>
              </div>

              <div class="rounded-md border border-border bg-muted/30 p-3 text-sm">
                <p class="font-medium">
                  <T>Resources that will move</T>
                </p>
                <Show
                  when={lifecycleSummary()}
                  fallback={
                    <p class="mt-1 text-xs text-muted-foreground">
                      <T>Loading impact summary…</T>
                    </p>
                  }
                >
                  {(summary) => (
                    <p class="mt-1 text-xs text-muted-foreground">
                      <T>
                        <Var>{summary().graphs}</Var> Spaces ·{" "}
                        <Var>{summary().apps}</Var> apps ·{" "}
                        <Var>{summary().keys}</Var> API keys ·{" "}
                        <Var>{summary().members}</Var> members ·{" "}
                        <Var>{summary().domains}</Var> domains
                      </T>
                    </p>
                  )}
                </Show>
              </div>

              <div class="space-y-2">
                <Label for={`merge-company-${companyId()}`}>
                  <T>Type</T> <span class="font-mono">{mergeToken()}</span>{" "}
                  <T>to confirm</T>
                </Label>
                <Input
                  id={`merge-company-${companyId()}`}
                  autocomplete="off"
                  value={mergeConfirmation()}
                  onInput={(e) => setMergeConfirmation(e.currentTarget.value)}
                />
              </div>
            </div>

            <DialogFooter class="gap-2">
              <Button variant="outline" onClick={() => setMergeOpen(false)}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={
                  !mergeTarget() ||
                  mergeConfirmation().trim() !== mergeToken() ||
                  mergeCompanyMutation.isPending
                }
                onClick={confirmMergeCompany}
              >
                <ArrowRightLeft class="h-4 w-4" />
                {mergeCompanyMutation.isPending ? (
                  <T>Merging…</T>
                ) : (
                  <T>Move resources and merge</T>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={deleteOpen()}
          onOpenChange={(open) => {
            setDeleteOpen(open)
            if (!open) setDeleteConfirmation("")
          }}
        >
          <DialogContent class="max-h-[calc(100dvh-32px)] max-w-md overflow-y-auto overscroll-contain">
            <DialogHeader>
              <DialogTitle>
                <T>
                  Delete <Var>{props.company.name}</Var>?
                </T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  This cannot be undone. Company-owned Spaces and their
                  contents, apps, API keys, memberships, domains, and
                  invitations will be permanently removed.
                </T>
              </DialogDescription>
            </DialogHeader>

            <div class="space-y-4">
              <div class="flex gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3">
                <AlertTriangle class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div class="min-w-0 text-sm">
                  <p class="font-medium">
                    <T>Resources that will be deleted</T>
                  </p>
                  <Show
                    when={lifecycleSummary()}
                    fallback={
                      <p class="mt-1 text-xs text-muted-foreground">
                        <T>Loading impact summary…</T>
                      </p>
                    }
                  >
                    {(summary) => (
                      <p class="mt-1 text-xs text-muted-foreground">
                        <T>
                          <Var>{summary().graphs}</Var> Spaces ·{" "}
                          <Var>{summary().apps}</Var> apps ·{" "}
                          <Var>{summary().keys}</Var> API keys ·{" "}
                          <Var>{summary().members}</Var> members ·{" "}
                          <Var>{summary().domains}</Var> domains
                        </T>
                      </p>
                    )}
                  </Show>
                </div>
              </div>

              <div class="space-y-2">
                <Label for={`delete-company-${companyId()}`}>
                  <T>Type</T> <span class="font-mono">{deleteToken()}</span>{" "}
                  <T>to confirm</T>
                </Label>
                <Input
                  id={`delete-company-${companyId()}`}
                  autocomplete="off"
                  value={deleteConfirmation()}
                  onInput={(e) => setDeleteConfirmation(e.currentTarget.value)}
                />
              </div>
            </div>

            <DialogFooter class="gap-2">
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>
                <T>Cancel</T>
              </Button>
              <Button
                variant="destructive"
                disabled={
                  deleteConfirmation().trim() !== deleteToken() ||
                  deleteCompanyMutation.isPending
                }
                onClick={confirmDeleteCompany}
              >
                {deleteCompanyMutation.isPending ? (
                  <T>Deleting…</T>
                ) : (
                  <T>Delete permanently</T>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Show>
    </div>
  )
}

// CompaniesTabContent is the Settings → Companies surface: create a company and
// manage its members, invites, and domain-based join.
export default function CompaniesTabContent() {
  const t = useT()
  const companies = useCompanies()
  const companyList = createRetainedQueryList(
    companies,
    () => "companies",
    (data) => data.companies,
    "id"
  )
  const createCompany = useCreateCompany()
  const [name, setName] = createSignal("")
  const [expandedId, setExpandedId] = createSignal("")
  const user = useUser()
  const profile = createRetainedQueryValue(
    user,
    () => "profile",
    (data) => data,
    undefined
  )
  const tierName = useCompanyTierName()
  const hasCompanyCreationWhitelist = useFeature(
    FLAG_COMPANY_CREATION_WHITELIST
  )

  // Deep-link: Settings → Developer (and other surfaces) link here with
  // ?company=<companyId> to focus a specific company. On arrival we expand and
  // scroll its card into view. The company ID is the canonical handle the
  // Developer placard passes, matching company.id (a UUID).
  const [searchParams] = useSearchParams()
  const cardRefs = new Map<string, HTMLElement>()
  // Apply once per distinct ?company= value so a user who manually collapses the
  // card isn't fought by the effect re-expanding it.
  let appliedCompanyParam = ""
  createEffect(() => {
    const target = searchParams.company ? String(searchParams.company) : ""
    if (!target || target === appliedCompanyParam) return
    if (companies.isPending) return
    if (!companyList.some((c) => c.id === target)) return
    appliedCompanyParam = target
    setExpandedId(target)
    queueMicrotask(() =>
      cardRefs
        .get(target)
        ?.scrollIntoView({ behavior: "smooth", block: "start" })
    )
  })
  const invitations = useMyCompanyInvitations()
  const respondInvite = useRespondToCompanyInvitation()
  const invitationList = createRetainedQueryList(
    invitations,
    () => "incoming",
    (data) => data.invitations,
    "companyID"
  )

  // Domain-allowlist join discovery: companies the user's verified email domain
  // is allowed to join (e.g. "You can join @omniaura"). Exclude companies they're
  // already a member of so the prompt only shows actionable joins.
  const joinOptions = useCompanyJoinOptions()
  const joinByDomain = useJoinCompanyByDomain()
  const retainedJoinOptions = createRetainedQueryList(
    joinOptions,
    () => "join-options",
    (data) => data.companies,
    "id"
  )
  const joinableList = () => {
    const mine = new Set(companyList.map((c) => c.id))
    return retainedJoinOptions.filter((c) => !mine.has(c.id))
  }
  const joinCompany = async (companyId: string, label: string) => {
    try {
      await joinByDomain.mutateAsync(companyId)
      toast.success(t(msg("Joined {{label}}"), { label }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  // When the user's personal handle is ALSO a company they own, the company
  // handle takes priority (it supersedes the personal handle in @-resolution).
  // Surface that priority order so they can rehandle themselves if they want.
  const myHandle = () =>
    (profile()?.handle?.trim() || profile()?.username?.trim() || "").replace(
      /^@/,
      ""
    )
  const supersededHandle = () => {
    const h = myHandle().toLowerCase()
    if (!h) return ""
    // Only a REAL company (kind='company') shadows the personal handle — the
    // auto-created personal dev-org shell (kind='personal') IS the handle's own
    // org, so it shouldn't trip the "company handle takes priority" note.
    const owned = companyList.some(
      (c) => c.kind === "company" && c.slug.toLowerCase() === h
    )
    return owned ? myHandle() : ""
  }

  const respondToInvite = async (
    companyId: string,
    accept: boolean,
    label: string
  ) => {
    try {
      await respondInvite.mutateAsync({ companyId, accept })
      toast.success(
        accept
          ? t(msg("Joined {{label}}"), { label })
          : t(msg("Declined {{label}}"), { label })
      )
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  // Split into companies you manage (owner/admin) vs ones you're just a member of.
  const managedCompanies = (): Company[] =>
    companyList.filter((c) => c.role === "owner" || c.role === "admin")
  const memberCompanies = (): Company[] =>
    companyList.filter((c) => c.role !== "owner" && c.role !== "admin")

  // Create requires a plan that grants companies, or a temporary per-user
  // whitelist, and is limited by the plan (the personal dev-org doesn't count).
  // A versioned plan grants companies through its entitlement (Pro), not the
  // legacy numeric tier a subscriber may still carry; the tier only decides
  // until entitlements have loaded.
  const isHero = () => effectivePlanTier(profile()) >= COMPANY_TIER
  const planAllowsCompanies = () => {
    const usage = companyUsage()
    return usage ? usage.limit !== 0 : isHero()
  }
  const ownsCompany = () =>
    companyList.some((c) => c.kind === "company" && c.role === "owner")
  const hasCompanyCreationAccess = () =>
    planAllowsCompanies() || hasCompanyCreationWhitelist()
  const canCreate = () => hasCompanyCreationAccess() && !companiesAtLimit()

  // Keep the resolved quota hint through a transient reset. Reading the query
  // in a render memo registers the Settings Suspense boundary even when guarded
  // by isPending; the effect-owned projection avoids detaching the whole form.
  // The backend still enforces the current limit on writes.
  const entitlements = useEntitlements()
  const companyUsage = createRetainedQueryValue(
    entitlements,
    () => "company-usage",
    (data) => usageFor(data, RESOURCE_COMPANY),
    undefined
  )
  const companiesAtLimit = createMemo(() =>
    companyUsage() ? atLimit(companyUsage()) : ownsCompany()
  )
  const companyUsageLabel = createMemo(() => usageLabel(companyUsage()))

  const create = async () => {
    const n = name().trim()
    if (!n) return
    try {
      const c = await createCompany.mutateAsync({ name: n })
      setName("")
      if (c?.id) setExpandedId(c.id)
      toast.success(t(msg("Created {{name}}"), { name: n }))
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  // One collapsible company card (shared by the "manage" + "member of" groups).
  const companyCard = (c: Company) => (
    <div
      ref={(el) => cardRefs.set(c.id, el)}
      class="v2-studio-company-row min-w-0"
    >
      <button
        type="button"
        class="v2-studio-company-trigger"
        onClick={() => setExpandedId(expandedId() === c.id ? "" : c.id)}
        aria-expanded={expandedId() === c.id}
      >
        <span class="v2-studio-company-avatar" aria-hidden="true">
          {c.name.slice(0, 1).toUpperCase()}
        </span>
        <span class="min-w-0 break-words font-medium">{c.name}</span>
        <span class="min-w-0 break-words text-xs text-muted-foreground">
          @{c.slug}
        </span>
        <Show when={c.kind === "personal"}>
          <span class="rounded-full border border-border px-1.5 py-0.5 text-xs text-muted-foreground">
            <T>Personal</T>
          </span>
        </Show>
        <Show when={c.role}>
          <span class="ml-auto rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {c.role}
          </span>
        </Show>
        <ChevronDown class="v2-studio-company-chevron" aria-hidden="true" />
      </button>
      <Show when={expandedId() === c.id}>
        <CompanyPanel
          company={c}
          atCompanyLimit={companiesAtLimit()}
          canCreateCompanies={hasCompanyCreationAccess()}
          mergeTargets={managedCompanies().filter(
            (target) =>
              target.id !== c.id &&
              target.role === "owner" &&
              target.kind === "company"
          )}
        />
      </Show>
    </div>
  )

  return (
    <V2SettingsPage class="v2-settings-companies-page">
      <V2SettingsIntro
        title={<T>Companies</T>}
        description={<T>People, roles, and shared memory.</T>}
      />

      {/* Handle priority note when the personal handle doubles as a company handle. */}
      <Show when={supersededHandle() !== ""}>
        <p class="rounded-md border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
          <T>Heads up:</T>{" "}
          <span class="font-medium">@{supersededHandle()}</span>{" "}
          <T>
            is also your company handle, which takes priority. A published
            company Space at this handle supersedes your personal one. Change
            your personal handle in Account settings if you want them to differ.
          </T>
        </p>
      </Show>

      {/* Incoming invitations: "{inviter} invited you to join {company}" */}
      <Show when={invitations.isError}>
        <ErrorState
          title={t(msg("Couldn't load company invitations"))}
          message={t(msg("Check your connection and try again."))}
          onRetry={() => void invitations.refetch()}
        />
      </Show>
      <Show when={invitations.isPending && invitationList.length === 0}>
        <p role="status" class="text-sm text-muted-foreground">
          <T>Loading invitations…</T>
        </p>
      </Show>
      <Show when={invitationList.length > 0}>
        <div class="space-y-2">
          <Label>
            <T>Invitations</T>
          </Label>
          <For each={invitationList}>
            {(inv) => {
              const inviter = () =>
                inv.inviterUsername
                  ? `@${inv.inviterUsername}`
                  : inv.inviterEmail || t(msg("Someone"))
              const company = () => inv.companyName || `@${inv.companySlug}`
              return (
                <div class="flex min-w-0 flex-col items-stretch justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 sm:flex-row sm:items-center">
                  <p class="min-w-0 break-words text-sm">
                    <span class="font-medium">{inviter()}</span>{" "}
                    <T>invited you to join</T>{" "}
                    <span class="font-medium">{company()}</span>
                    <span class="text-muted-foreground">
                      {" "}
                      <T>
                        as <Var>{inv.role}</Var>
                      </T>
                    </span>
                  </p>
                  <div class="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      disabled={respondInvite.isPending}
                      onClick={() =>
                        respondToInvite(inv.companyID, true, company())
                      }
                    >
                      <T>Accept</T>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={respondInvite.isPending}
                      onClick={() =>
                        respondToInvite(inv.companyID, false, company())
                      }
                    >
                      <T>Decline</T>
                    </Button>
                  </div>
                </div>
              )
            }}
          </For>
        </div>
      </Show>

      {/* Domain-allowlist discovery: "You can join @omniaura" */}
      <Show when={joinOptions.isError}>
        <ErrorState
          title={t(msg("Couldn't load companies you can join"))}
          message={t(msg("Check your connection and try again."))}
          onRetry={() => void joinOptions.refetch()}
        />
      </Show>
      <Show when={joinableList().length > 0}>
        <div class="space-y-2">
          <Label>
            <T>Companies you can join</T>
          </Label>
          <For each={joinableList()}>
            {(c) => {
              const label = () => c.name || `@${c.slug}`
              return (
                <div class="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p class="min-w-0 flex-1 break-words text-sm">
                    <T>You can join</T>{" "}
                    <span class="font-medium">{label()}</span>
                    <span class="text-muted-foreground">
                      {" "}
                      <T>
                        as <Var>{c.autoJoinRole}</Var>
                      </T>
                    </span>
                  </p>
                  <Button
                    size="sm"
                    class="shrink-0"
                    disabled={joinByDomain.isPending}
                    onClick={() => joinCompany(c.id, label())}
                  >
                    <T>Join</T>
                  </Button>
                </div>
              )
            }}
          </For>
        </div>
      </Show>

      <UpgradeHandleSection />

      <Show
        when={canCreate()}
        fallback={
          <p class="text-sm text-muted-foreground">
            <Show
              when={hasCompanyCreationAccess()}
              fallback={
                <button
                  type="button"
                  onClick={goToUsage}
                  class="text-amber-600 underline hover:decoration-2 dark:text-amber-500"
                >
                  <T>
                    Upgrade to the <Var>{tierName()}</Var> plan to create a team
                    company
                  </T>
                </button>
              }
            >
              <T>Team company limit reached.</T>
              <Show when={companyUsageLabel()}>
                {" "}
                <T>
                  <Var>{companyUsageLabel()}</Var> used.
                </T>
              </Show>
            </Show>
          </p>
        }
      >
        <div class="flex items-end gap-2">
          <div class="min-w-0 flex-1 space-y-1">
            <Label for="new-company">
              <T>New company</T>
            </Label>
            <Input
              id="new-company"
              value={name()}
              placeholder={t(msg("Acme Inc"))}
              onInput={(e) => setName(e.currentTarget.value)}
              disabled={createCompany.isPending || companiesAtLimit()}
            />
          </div>
          <Button
            disabled={createCompany.isPending || companiesAtLimit()}
            onClick={create}
            title={
              companiesAtLimit()
                ? t(msg("You've reached your company limit for this plan"))
                : undefined
            }
          >
            <Plus size={16} class="mr-1" />
            <T>Create</T>
          </Button>
        </div>
        <Show when={companyUsageLabel()}>
          <p class="text-xs text-muted-foreground">
            <T>
              <Var>{companyUsageLabel()}</Var> team companies
            </T>
            <Show when={companiesAtLimit()}>
              <T>. Upgrade your plan to create more.</T>
            </Show>
          </p>
        </Show>
      </Show>

      <Show
        when={!companies.isPending || companyList.length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>Loading…</T>
          </p>
        }
      >
        <Show
          when={!(companies.isError && companyList.length === 0)}
          fallback={
            <ErrorState
              title={t(msg("Couldn't load companies"))}
              message={t(
                msg(
                  "Something went wrong fetching your companies. Check your connection and try again."
                )
              )}
              onRetry={() => void companies.refetch()}
            />
          }
        >
          <Show
            when={companyList.length > 0}
            fallback={
              <p class="text-sm text-muted-foreground">
                <T>You're not in any companies yet.</T>
              </p>
            }
          >
            <Show when={managedCompanies().length > 0}>
              <Label>
                <T>Companies you manage</T>
              </Label>
              <For each={managedCompanies()}>{(c) => companyCard(c)}</For>
            </Show>
            <Show when={memberCompanies().length > 0}>
              <Label>
                <T>Companies you're a member of</T>
              </Label>
              <For each={memberCompanies()}>{(c) => companyCard(c)}</For>
            </Show>
          </Show>
        </Show>
      </Show>
    </V2SettingsPage>
  )
}
