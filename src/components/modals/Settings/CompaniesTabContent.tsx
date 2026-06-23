import { ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { Company, CompanyDomain, CompanyMember } from "@/api/companies"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  useAddCompanyDomain,
  useAddCompanyMember,
  useCompanies,
  useCompanyDomains,
  useCompanyMembers,
  useCreateCompany,
  useDeleteCompanyDomain,
  useRemoveCompanyMember,
} from "@/hooks/useCompanies"
import { getErrorMessage } from "@/types/errors"

// CompanyPanel manages one company's members + domain-join allowlist.
function CompanyPanel(props: { company: Company }) {
  const companyId = () => props.company.id
  const members = useCompanyMembers(companyId)
  const domains = useCompanyDomains(companyId)
  const addMember = useAddCompanyMember(companyId)
  const removeMember = useRemoveCompanyMember(companyId)
  const addDomain = useAddCompanyDomain(companyId)
  const deleteDomain = useDeleteCompanyDomain(companyId)

  const [email, setEmail] = createSignal("")
  const [role, setRole] = createSignal("member")
  const [domain, setDomain] = createSignal("")

  const memberList = (): CompanyMember[] =>
    members.isLoading ? [] : (members.data?.members ?? [])
  const domainList = (): CompanyDomain[] =>
    domains.isLoading ? [] : (domains.data?.domains ?? [])

  const invite = async () => {
    const e = email().trim()
    if (!e) return
    try {
      await addMember.mutateAsync({ email: e, role: role() })
      setEmail("")
      toast.success(`Invited ${e}`)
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
                  {m.name || m.email || m.userUid}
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
      </div>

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
  const companyList = (): Company[] =>
    companies.isLoading ? [] : (companies.data?.companies ?? [])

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
            <div class="rounded-lg border border-border/60 p-3">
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
