import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import type {
  Company,
  CompanyDomain,
  CompanyInvite,
  CompanyMember,
} from "@/api/companies"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  useAddCompanyDomain,
  useAddCompanyMember,
  useCompanies,
  useCompanyDomains,
  useCompanyInvites,
  useCompanyMembers,
  useCompanyMetrics,
  useCreateCompany,
  useDeleteCompanyDomain,
  useMyCompanyInvitations,
  useRemoveCompanyMember,
  useRespondToCompanyInvitation,
  useRevokeCompanyInvite,
  useUpdateCompany,
  useUpdateCompanySlug,
} from "@/hooks/useCompanies"
import { useUser } from "@/hooks/useUser"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { getErrorMessage } from "@/types/errors"
import UpgradeHandleSection from "./UpgradeHandleSection"

const HERO_TIER = 3

// CompanyPanel manages one company's members, pending invites + domain-join.
function CompanyPanel(props: { company: Company }) {
  const companyId = () => props.company.id
  const members = useCompanyMembers(companyId)
  const domains = useCompanyDomains(companyId)
  const invites = useCompanyInvites(companyId)
  const addMember = useAddCompanyMember(companyId)
  const removeMember = useRemoveCompanyMember(companyId)
  const revokeInvite = useRevokeCompanyInvite(companyId)
  const addDomain = useAddCompanyDomain(companyId)
  const deleteDomain = useDeleteCompanyDomain(companyId)
  const updateSlug = useUpdateCompanySlug(companyId)
  const updateCompany = useUpdateCompany(companyId)
  const metrics = useCompanyMetrics(companyId)

  const subscriberCount = () =>
    metrics.isLoading ? 0 : (metrics.data?.currentSubscribers ?? 0)
  // Last ~14 cumulative points for a compact sparkline.
  const sparkline = () => {
    const series = metrics.isLoading ? [] : (metrics.data?.series ?? [])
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
      toast.success(`Renamed to ${next}`)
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
      toast.success(`Handle is now @${next}`)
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
  const memberList = (): CompanyMember[] =>
    members.isLoading
      ? []
      : (members.data?.members ?? []).filter((m) => m.status !== "removed")
  const domainList = (): CompanyDomain[] =>
    domains.isLoading ? [] : (domains.data?.domains ?? [])
  const inviteList = (): CompanyInvite[] =>
    invites.isLoading ? [] : (invites.data?.invites ?? [])

  const copy = (text: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() => toast.success("Invite link copied"))
      .catch(() => toast.error("Copy failed"))
  }

  const invite = async () => {
    const e = email().trim()
    if (!e) return
    try {
      const res = await addMember.mutateAsync({ email: e, role: role() })
      setEmail("")
      if (res?.acceptURL) {
        setLastInviteURL(res.acceptURL)
        toast.success(`Invited ${e} — copy the link to send it`)
      } else {
        // Existing Ditto user → a pending invite they accept in their Companies tab.
        toast.success(`Invited ${e} — they'll see it in their Companies tab`)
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
      toast.success(`Anyone @${d} can now join`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  return (
    <div class="space-y-4 border-t border-border/60 pt-3">
      {/* Editable name */}
      <div>
        <Label>Name</Label>
        <Show
          when={editingName()}
          fallback={
            <div class="flex items-center gap-2">
              <span class="text-sm">{props.company.name}</span>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 px-2"
                onClick={beginEditName}
                aria-label="Edit company name"
              >
                <Pencil size={14} />
              </Button>
            </div>
          }
        >
          <div class="flex items-center gap-2">
            <Input
              class="h-8 max-w-[16rem]"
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
              class="h-8 px-2"
              disabled={updateCompany.isPending}
              onClick={saveName}
              aria-label="Save name"
            >
              <Check size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-8 px-2"
              onClick={() => setEditingName(false)}
              aria-label="Cancel"
            >
              <X size={14} />
            </Button>
          </div>
        </Show>
        <p class="text-xs text-muted-foreground">
          Your company's display name.
        </p>
      </div>

      {/* Editable handle */}
      <div>
        <Label>Handle</Label>
        <Show
          when={editingHandle()}
          fallback={
            <div class="flex items-center gap-2">
              <span class="text-sm text-muted-foreground">
                @{props.company.slug}
              </span>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 px-2"
                onClick={beginEditHandle}
                aria-label="Edit company handle"
              >
                <Pencil size={14} />
              </Button>
            </div>
          }
        >
          <div class="flex items-center gap-2">
            <span class="text-sm text-muted-foreground">@</span>
            <Input
              class="h-8 max-w-[16rem]"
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
              class="h-8 px-2"
              disabled={updateSlug.isPending}
              onClick={saveHandle}
              aria-label="Save handle"
            >
              <Check size={14} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="h-8 px-2"
              disabled={updateSlug.isPending}
              onClick={() => setEditingHandle(false)}
              aria-label="Cancel"
            >
              <X size={14} />
            </Button>
          </div>
        </Show>
        <p class="text-xs text-muted-foreground">
          Your company's public handle. Lowercase letters, numbers, and hyphens.
        </p>
      </div>

      {/* Subscriber metrics */}
      <div class="rounded-md border border-border/60 p-3">
        <div class="flex items-baseline justify-between">
          <Label>Subscribers</Label>
          <span class="text-2xl font-semibold tabular-nums">
            {subscriberCount()}
          </span>
        </div>
        <Show
          when={sparkline().length > 0}
          fallback={
            <p class="mt-1 text-xs text-muted-foreground">
              No subscribers yet. Publish your company graph and share its
              handle to start growing.
            </p>
          }
        >
          <div
            class="mt-2 flex h-12 items-end gap-0.5"
            aria-label="Subscriber growth over time"
          >
            <For each={sparkline()}>
              {(p) => (
                <div
                  class="flex-1 rounded-sm bg-amber-500/70"
                  style={{
                    height: `${Math.max(6, (p.cumulative / sparkMax()) * 100)}%`,
                  }}
                  title={`${p.date}: ${p.cumulative} total`}
                />
              )}
            </For>
          </div>
          <p class="mt-1 text-xs text-muted-foreground">
            Total subscribers over time.
          </p>
        </Show>
      </div>

      {/* Members */}
      <div class="space-y-2">
        <h4 class="text-sm font-medium">Members</h4>
        <Show
          when={!members.isLoading}
          fallback={<p class="text-xs text-muted-foreground">Loading…</p>}
        >
          <For
            each={memberList()}
            fallback={
              <p class="text-xs text-muted-foreground">No members yet.</p>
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
                  <span class="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                    {m.role}
                  </span>
                  <Show when={m.status !== "active"}>
                    <span class="ml-1 text-xs text-amber-600">
                      ({m.status})
                    </span>
                  </Show>
                </span>
                <Show when={m.role !== "owner"}>
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${m.email || m.userUid}`}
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
            )}
          </For>
        </Show>
        <div class="flex flex-wrap items-end gap-2">
          <div class="flex-1 space-y-1">
            <Label for={`email-${companyId()}`}>Invite by email</Label>
            <Input
              id={`email-${companyId()}`}
              type="email"
              value={email()}
              placeholder="person@company.com"
              onInput={(e) => setEmail(e.currentTarget.value)}
            />
          </div>
          <select
            class="h-9 rounded-md border border-input bg-background px-2 text-sm"
            value={role()}
            onChange={(e) => setRole(e.currentTarget.value)}
            aria-label="Role"
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            <option value="viewer">Viewer</option>
          </select>
          <Button size="sm" disabled={addMember.isPending} onClick={invite}>
            Add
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
              class="shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Copy invite link"
              onClick={() => copy(lastInviteURL())}
            >
              <Copy size={14} />
            </button>
          </div>
        </Show>
      </div>

      {/* Pending invites */}
      <Show when={inviteList().length > 0}>
        <div class="space-y-2">
          <h4 class="text-sm font-medium">Pending invites</h4>
          <For each={inviteList()}>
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
                  class="text-muted-foreground hover:text-destructive"
                  aria-label={`Revoke invite for ${inv.email}`}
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

      {/* Domain join */}
      <div class="space-y-2">
        <h4 class="text-sm font-medium">Allowed email domains</h4>
        <p class="text-xs text-muted-foreground">
          Anyone with a verified email at these domains can join this company.
        </p>
        <For each={domainList()}>
          {(d) => (
            <div class="flex items-center justify-between text-sm">
              <span>
                @{d.domain}{" "}
                <span class="text-xs text-muted-foreground">
                  (joins as {d.autoJoinRole})
                </span>
              </span>
              <button
                type="button"
                class="text-muted-foreground hover:text-destructive"
                aria-label={`Remove ${d.domain}`}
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
          <div class="flex-1 space-y-1">
            <Label for={`domain-${companyId()}`}>Add domain</Label>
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
            Allow
          </Button>
        </div>
      </div>
    </div>
  )
}

// CompaniesTabContent is the Settings → Companies surface: create a company and
// manage its members, invites, and domain-based join.
export default function CompaniesTabContent() {
  const companies = useCompanies()
  const createCompany = useCreateCompany()
  const [name, setName] = createSignal("")
  const [expandedId, setExpandedId] = createSignal("")
  const user = useUser()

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
    if (companies.isLoading) return
    if (!companyList().some((c) => c.id === target)) return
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
  const invitationList = () =>
    invitations.isLoading ? [] : (invitations.data?.invitations ?? [])

  // When the user's personal handle is ALSO a company they own, the company
  // handle takes priority (it supersedes the personal handle in @-resolution).
  // Surface that priority order so they can rehandle themselves if they want.
  const myHandle = () =>
    user.isLoading
      ? ""
      : (
          user.data?.handle?.trim() ||
          user.data?.username?.trim() ||
          ""
        ).replace(/^@/, "")
  const supersededHandle = () => {
    const h = myHandle().toLowerCase()
    if (!h) return ""
    // Only a REAL company (kind='company') shadows the personal handle — the
    // auto-created personal dev-org shell (kind='personal') IS the handle's own
    // org, so it shouldn't trip the "company handle takes priority" note.
    const owned = (
      companies.isLoading ? [] : (companies.data?.companies ?? [])
    ).some((c) => c.kind === "company" && c.slug.toLowerCase() === h)
    return owned ? myHandle() : ""
  }

  const respondToInvite = async (
    companyId: string,
    accept: boolean,
    label: string
  ) => {
    try {
      await respondInvite.mutateAsync({ companyId, accept })
      toast.success(accept ? `Joined ${label}` : `Declined ${label}`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  const companyList = (): Company[] =>
    companies.isLoading ? [] : (companies.data?.companies ?? [])

  // Create is Hero-gated and limited to one real company for now (the auto
  // personal dev-org, kind='personal', doesn't count). Backend enforces; the FE
  // mirrors it so we don't show a form that will just 402/409.
  const isHero = () =>
    !user.isLoading && effectivePlanTier(user.data) >= HERO_TIER
  const hasCompany = () => companyList().some((c) => c.kind === "company")
  const canCreate = () => isHero() && !hasCompany()

  const create = async () => {
    const n = name().trim()
    if (!n) return
    try {
      const c = await createCompany.mutateAsync({ name: n })
      setName("")
      if (c?.id) setExpandedId(c.id)
      toast.success(`Created ${n}`)
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }

  return (
    <div class="space-y-4 p-4">
      <div>
        <h2 class="text-lg font-semibold">Companies</h2>
        <p class="text-sm text-muted-foreground">
          Group people into a company to co-manage shared graphs and share with
          your whole team at once.
        </p>
      </div>

      {/* Handle priority note when the personal handle doubles as a company handle. */}
      <Show when={supersededHandle() !== ""}>
        <p class="rounded-md border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
          Heads up: <span class="font-medium">@{supersededHandle()}</span> is
          also your company handle, which takes priority — a published company
          graph at this handle supersedes your personal one. Change your
          personal handle in Account settings if you want them to differ.
        </p>
      </Show>

      {/* Incoming invitations: "{inviter} invited you to join {company}" */}
      <Show when={invitationList().length > 0}>
        <div class="space-y-2">
          <Label>Invitations</Label>
          <For each={invitationList()}>
            {(inv) => {
              const inviter = () =>
                inv.inviterUsername
                  ? `@${inv.inviterUsername}`
                  : inv.inviterEmail || "Someone"
              const company = () => inv.companyName || `@${inv.companySlug}`
              return (
                <div class="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <p class="text-sm">
                    <span class="font-medium">{inviter()}</span> invited you to
                    join <span class="font-medium">{company()}</span>
                    <span class="text-muted-foreground"> as {inv.role}</span>
                  </p>
                  <div class="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      disabled={respondInvite.isPending}
                      onClick={() =>
                        respondToInvite(inv.companyID, true, company())
                      }
                    >
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={respondInvite.isPending}
                      onClick={() =>
                        respondToInvite(inv.companyID, false, company())
                      }
                    >
                      Decline
                    </Button>
                  </div>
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
              when={isHero()}
              fallback={<>Creating a company is available on the Hero plan.</>}
            >
              You can have one company for now.
            </Show>
          </p>
        }
      >
        <div class="flex items-end gap-2">
          <div class="flex-1 space-y-1">
            <Label for="new-company">New company</Label>
            <Input
              id="new-company"
              value={name()}
              placeholder="Acme Inc"
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <Button disabled={createCompany.isPending} onClick={create}>
            <Plus size={16} class="mr-1" />
            Create
          </Button>
        </div>
      </Show>

      <Show
        when={!companies.isLoading}
        fallback={<p class="text-sm text-muted-foreground">Loading…</p>}
      >
        <For
          each={companyList()}
          fallback={
            <p class="text-sm text-muted-foreground">
              You're not in any companies yet.
            </p>
          }
        >
          {(c) => (
            <div
              ref={(el) => cardRefs.set(c.id, el)}
              class="rounded-lg border border-border/60 p-3"
            >
              <button
                type="button"
                class="flex w-full items-center gap-2 text-left"
                onClick={() => setExpandedId(expandedId() === c.id ? "" : c.id)}
                aria-expanded={expandedId() === c.id}
              >
                <Show
                  when={expandedId() === c.id}
                  fallback={<ChevronRight class="h-4 w-4 shrink-0" />}
                >
                  <ChevronDown class="h-4 w-4 shrink-0" />
                </Show>
                <span class="font-medium">{c.name}</span>
                <span class="text-xs text-muted-foreground">@{c.slug}</span>
              </button>
              <Show when={expandedId() === c.id}>
                <CompanyPanel company={c} />
              </Show>
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}
