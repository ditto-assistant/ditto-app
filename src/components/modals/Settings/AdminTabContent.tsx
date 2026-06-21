import {
  AlertTriangle,
  Check,
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { AdminKey, AdminScope } from "@/api/adminKeys"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  adminKeyDisplayName,
  useAdminAccount,
  useAdminKeysList,
  useAdminScopeCatalog,
  useCreateAdminKey,
  useDisableAdmin,
  useEnableAdmin,
  useRenameAdmin,
  useRevokeAdminKey,
  useUpdateAdminKey,
} from "@/hooks/useAdminKeys"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useUser } from "@/hooks/useUser"
import { getAPIBaseURL } from "@/lib/apiBase"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

const SUPERSCOPE = "*"

function swaggerURL(): string {
  return `${getAPIBaseURL().replace(/\/$/, "")}/api/admin/v1/swagger/`
}

/** Maps a key's stored scopes to a selected-set of catalog keys. "*" selects all. */
function selectionFromScopes(
  scopes: string[],
  catalog: AdminScope[]
): Set<string> {
  if (scopes.includes(SUPERSCOPE)) {
    return new Set(catalog.map((s) => s.key))
  }
  return new Set(scopes.filter((s) => catalog.some((c) => c.key === s)))
}

// ===== scope selector (high-level Read/Write + Advanced per-scope) =====

const ScopeSelector: Component<{
  catalog: AdminScope[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
}> = (props) => {
  const [advancedOpen, setAdvancedOpen] = createSignal(false)

  const groupKeys = (action: "read" | "write") =>
    props.catalog.filter((s) => s.action === action).map((s) => s.key)

  const countSelected = (action: "read" | "write") =>
    groupKeys(action).filter((k) => props.selected.has(k)).length

  const groupState = (action: "read" | "write"): "all" | "some" | "none" => {
    const keys = groupKeys(action)
    const n = countSelected(action)
    if (keys.length > 0 && n === keys.length) return "all"
    return n > 0 ? "some" : "none"
  }

  const toggleGroup = (action: "read" | "write") => {
    const keys = groupKeys(action)
    const next = new Set(props.selected)
    if (groupState(action) === "all") keys.forEach((k) => next.delete(k))
    else keys.forEach((k) => next.add(k))
    props.onChange(next)
  }

  const toggleScope = (key: string) => {
    const next = new Set(props.selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    props.onChange(next)
  }

  const GroupCard = (gprops: {
    action: "read" | "write"
    title: string
    description: string
  }) => {
    const state = () => groupState(gprops.action)
    return (
      <button
        type="button"
        onClick={() => toggleGroup(gprops.action)}
        aria-pressed={state() === "all"}
        class={cn(
          "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors",
          state() === "all"
            ? "border-primary bg-primary/10"
            : state() === "some"
              ? "border-primary/50 bg-primary/5"
              : "border-border hover:bg-muted/50"
        )}
      >
        <span
          class={cn(
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
            state() === "none"
              ? "border-muted-foreground/40"
              : "border-primary bg-primary text-primary-foreground"
          )}
        >
          <Show when={state() === "all"}>
            <Check class="h-3.5 w-3.5" />
          </Show>
          <Show when={state() === "some"}>
            <span class="h-0.5 w-2.5 rounded bg-primary-foreground" />
          </Show>
        </span>
        <span class="min-w-0">
          <span class="block text-sm font-medium">{gprops.title}</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">
            {gprops.description}
          </span>
        </span>
      </button>
    )
  }

  return (
    <div class="space-y-3">
      <div class="grid gap-2 sm:grid-cols-2">
        <GroupCard
          action="read"
          title="Read access"
          description="View provisioned users and their agent accounts"
        />
        <GroupCard
          action="write"
          title="Write access"
          description="Provision users and create / link agent accounts"
        />
      </div>

      <div>
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          class="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          aria-expanded={advancedOpen()}
        >
          <ChevronDown
            class={cn(
              "h-3.5 w-3.5 transition-transform",
              advancedOpen() && "rotate-180"
            )}
          />
          Advanced — individual scopes
        </button>
        <Show when={advancedOpen()}>
          <div class="mt-2 flex flex-wrap gap-2">
            <For each={props.catalog}>
              {(scope) => {
                const on = () => props.selected.has(scope.key)
                return (
                  <button
                    type="button"
                    onClick={() => toggleScope(scope.key)}
                    aria-pressed={on()}
                    title={scope.description}
                    class={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs transition-colors",
                      on()
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/50"
                    )}
                  >
                    <Show when={on()} fallback={<span class="h-3.5 w-3.5" />}>
                      <Check class="h-3.5 w-3.5 text-primary" />
                    </Show>
                    {scope.key}
                  </button>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}

/** One-time display of a freshly minted plaintext key. */
const NewKeyBanner: Component<{ apiKey: string; onDismiss: () => void }> = (
  props
) => {
  const [copied, setCopied] = createSignal(false)
  const handleCopy = async () => {
    if (await copyTextToClipboard(props.apiKey)) {
      setCopied(true)
      toast.success("Key copied to clipboard")
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error("Failed to copy")
    }
  }
  return (
    <div class="space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-4">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-primary">
          New admin key created
        </span>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 w-6 p-0"
          onClick={props.onDismiss}
          aria-label="Dismiss"
        >
          <X class="h-4 w-4" />
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">
        Copy this key now — you won't be able to see it again.
      </p>
      <div class="flex items-center gap-2">
        <code class="flex-1 select-all break-all rounded bg-muted px-3 py-2 font-mono text-xs">
          {props.apiKey}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          aria-label="Copy key"
        >
          <Show when={copied()} fallback={<ClipboardCopy class="h-4 w-4" />}>
            <Check class="h-4 w-4 text-green-500" />
          </Show>
        </Button>
      </div>
    </div>
  )
}

/** A single key row: summary by default, inline editor when editing. */
const KeyRow: Component<{
  apiKey: AdminKey
  catalog: AdminScope[]
  editing: boolean
  saving: boolean
  revoking: boolean
  onEdit: () => void
  onCancel: () => void
  onSave: (name: string, scopes: string[]) => void
  onRevoke: () => void
}> = (props) => {
  const [name, setName] = createSignal(props.apiKey.name)
  const [scopes, setScopes] = createSignal<Set<string>>(new Set())

  const startEdit = () => {
    setName(props.apiKey.name)
    setScopes(selectionFromScopes(props.apiKey.scopes, props.catalog))
    props.onEdit()
  }

  return (
    <div
      class="rounded-lg border border-border/60 p-4"
      classList={{ "opacity-60": props.apiKey.revoked }}
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-medium">
              {adminKeyDisplayName(props.apiKey.name)}
            </span>
            <Show when={props.apiKey.revoked}>
              <Badge variant="destructive">revoked</Badge>
            </Show>
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Created {props.apiKey.createdAt.toLocaleDateString()}
            <Show when={props.apiKey.lastUsedAt}>
              {" · last used "}
              {props.apiKey.lastUsedAt?.toLocaleDateString()}
            </Show>
          </p>
          <Show when={!props.editing}>
            <div class="mt-2 flex flex-wrap gap-1.5">
              <Show
                when={props.apiKey.scopes.length > 0}
                fallback={
                  <span class="text-xs text-muted-foreground">no scopes</span>
                }
              >
                <For each={props.apiKey.scopes}>
                  {(s) => (
                    <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                      {s === SUPERSCOPE ? "full access (*)" : s}
                    </span>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </div>
        <Show when={!props.apiKey.revoked && !props.editing}>
          <div class="flex flex-shrink-0 gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={startEdit}
              aria-label="Edit key"
            >
              <Pencil class="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class="text-destructive"
              disabled={props.revoking}
              onClick={props.onRevoke}
              aria-label="Revoke key"
            >
              <Trash2 class="h-4 w-4" />
            </Button>
          </div>
        </Show>
      </div>

      <Show when={props.editing}>
        <div class="mt-4 space-y-3 border-t border-border/60 pt-4">
          <div class="space-y-2">
            <Label for={`edit-name-${props.apiKey.id}`}>Name</Label>
            <Input
              id={`edit-name-${props.apiKey.id}`}
              value={name()}
              onInput={(e) => setName(e.currentTarget.value)}
            />
          </div>
          <div class="space-y-2">
            <Label>Scopes</Label>
            <ScopeSelector
              catalog={props.catalog}
              selected={scopes()}
              onChange={setScopes}
            />
          </div>
          <div class="flex gap-2">
            <Button
              size="sm"
              disabled={props.saving || !name().trim() || scopes().size === 0}
              onClick={() => props.onSave(name().trim(), Array.from(scopes()))}
            >
              {props.saving ? "Saving…" : "Save"}
            </Button>
            <Button size="sm" variant="ghost" onClick={props.onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}

// ===== enable (not-yet-enabled) view =====

const EnableAdmin: Component = () => {
  const user = useUser()
  const enableAdmin = useEnableAdmin()

  const dittoHandle = createMemo(() =>
    user.isLoading
      ? ""
      : (user.data?.handle || user.data?.username || "").trim()
  )

  const [orgName, setOrgName] = createSignal("")

  const useMyHandle = () => setOrgName(dittoHandle())

  const submit = async () => {
    const name = orgName().trim()
    if (!name) return
    await enableAdmin.mutateAsync({ name })
  }

  return (
    <div class="mx-auto max-w-2xl space-y-6 p-1">
      <div>
        <h2 class="flex items-center gap-2 text-lg font-semibold">
          <KeyRound class="h-5 w-5" /> Ditto Admin
        </h2>
        <p class="mt-1 max-w-prose text-sm text-muted-foreground">
          Ditto Admin lets your product provision and manage Ditto user accounts
          programmatically, and link agent accounts on their behalf — through
          scoped API keys.
        </p>
      </div>

      <div class="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
        <AlertTriangle class="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
        <div class="space-y-1 text-sm">
          <p class="font-medium">Before you enable</p>
          <p class="text-muted-foreground">
            Admin keys can create and modify real Ditto user accounts on your
            behalf. Treat them like production credentials. Enabling is free for
            one year; we'll reach out before any billing starts.
          </p>
        </div>
      </div>

      <div class="space-y-4 rounded-lg border border-border/60 p-4">
        <div class="space-y-2">
          <Label for="admin-org-name">Organization name</Label>
          <p class="text-xs text-muted-foreground">
            This is your admin org's display name — separate from your personal
            Ditto handle. You can rename it later, but its stable ID is fixed
            once you enable.
          </p>
          <div class="flex flex-col gap-2 sm:flex-row">
            <Input
              id="admin-org-name"
              placeholder="e.g. Katana"
              value={orgName()}
              onInput={(e) => setOrgName(e.currentTarget.value)}
              class="flex-1"
            />
            <Show when={dittoHandle()}>
              <Button
                type="button"
                variant="outline"
                onClick={useMyHandle}
                class="shrink-0"
              >
                Use my Ditto handle
              </Button>
            </Show>
          </div>
        </div>
        <Button
          onClick={submit}
          disabled={!orgName().trim() || enableAdmin.isPending}
        >
          {enableAdmin.isPending ? "Enabling…" : "Enable Ditto Admin"}
        </Button>
      </div>
    </div>
  )
}

// ===== account header (enabled): slug + rename + disable =====

const AdminAccountHeader: Component<{
  adminID: string
  name: string
  freeUntil?: Date | null
}> = (props) => {
  const user = useUser()
  const renameAdmin = useRenameAdmin()
  const disableAdmin = useDisableAdmin()
  const { showConfirmationDialog } = useConfirmationDialog()

  const [editing, setEditing] = createSignal(false)
  const [name, setName] = createSignal(props.name)

  const dittoHandle = createMemo(() =>
    user.isLoading
      ? ""
      : (user.data?.handle || user.data?.username || "").trim()
  )

  const startEdit = () => {
    setName(props.name)
    setEditing(true)
  }

  const save = async () => {
    const next = name().trim()
    if (!next) return
    await renameAdmin.mutateAsync({ name: next })
    setEditing(false)
  }

  const confirmDisable = () => {
    showConfirmationDialog({
      title: "Disable Ditto Admin?",
      content: (
        <span>
          Your API keys will stop working immediately. Your org ID{" "}
          <span class="font-mono font-medium">{props.adminID}</span> and keys
          are kept, so you can re-enable later.
        </span>
      ),
      confirmLabel: "Disable",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => disableAdmin.mutate(),
    })
  }

  return (
    <div class="space-y-3 rounded-lg border border-border/60 p-4">
      <Show
        when={!editing()}
        fallback={
          <div class="space-y-3">
            <div class="space-y-2">
              <Label for="admin-rename">Organization name</Label>
              <div class="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="admin-rename"
                  value={name()}
                  onInput={(e) => setName(e.currentTarget.value)}
                  class="flex-1"
                />
                <Show when={dittoHandle()}>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setName(dittoHandle())}
                    class="shrink-0"
                  >
                    Use my Ditto handle
                  </Button>
                </Show>
              </div>
            </div>
            <div class="flex gap-2">
              <Button
                size="sm"
                disabled={renameAdmin.isPending || !name().trim()}
                onClick={save}
              >
                {renameAdmin.isPending ? "Saving…" : "Save"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        }
      >
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-semibold">{props.name}</span>
              <Badge variant="secondary" class="font-mono text-[11px]">
                {props.adminID}
              </Badge>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              Your org ID is stable and used in the API; the name is just a
              display label.
              <Show when={props.freeUntil}>
                {" "}
                Free until {props.freeUntil?.toLocaleDateString()}.
              </Show>
            </p>
          </div>
          <div class="flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={startEdit}
              aria-label="Rename org"
            >
              <Pencil class="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div>
          <Button
            variant="ghost"
            size="sm"
            class="text-destructive"
            disabled={disableAdmin.isPending}
            onClick={confirmDisable}
          >
            Disable Ditto Admin
          </Button>
        </div>
      </Show>
    </div>
  )
}

// ===== keys management (enabled) =====

const AdminKeysManager: Component = () => {
  const scopeCatalog = useAdminScopeCatalog()
  const keysQuery = useAdminKeysList()
  const createKey = useCreateAdminKey()
  const updateKey = useUpdateAdminKey()
  const revokeKey = useRevokeAdminKey()
  const { showConfirmationDialog } = useConfirmationDialog()

  const confirmRevoke = (key: AdminKey) => {
    showConfirmationDialog({
      title: "Revoke this key?",
      content: (
        <span>
          <span class="font-medium">{adminKeyDisplayName(key.name)}</span> will
          stop working immediately for any integration using it. This can't be
          undone.
        </span>
      ),
      confirmLabel: "Revoke key",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => revokeKey.mutate({ id: key.id, name: key.name }),
    })
  }

  // Guard .data reads with isLoading so a pending query doesn't suspend the
  // whole app (see AGENTS.md "Solid Query").
  const catalog = createMemo<AdminScope[]>(() =>
    scopeCatalog.isLoading ? [] : (scopeCatalog.data?.scopes ?? [])
  )

  const [newName, setNewName] = createSignal("")
  const [newScopes, setNewScopes] = createSignal<Set<string>>(new Set())
  const [createdKey, setCreatedKey] = createSignal<string | null>(null)
  const [editingId, setEditingId] = createSignal<number | null>(null)

  const canCreate = createMemo(
    () => newName().trim().length > 0 && newScopes().size > 0
  )

  const submitCreate = async () => {
    if (!canCreate()) return
    const res = await createKey.mutateAsync({
      name: newName().trim(),
      scopes: Array.from(newScopes()),
    })
    setCreatedKey(res.key)
    setNewName("")
    setNewScopes(new Set<string>())
    toast.success("Admin key created")
  }

  const submitEdit = async (id: number, name: string, scopes: string[]) => {
    await updateKey.mutateAsync({ id, name, scopes })
    setEditingId(null)
  }

  return (
    <div class="space-y-6">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 class="flex items-center gap-2 text-sm font-medium">
            <KeyRound class="h-4 w-4" /> API keys
          </h3>
          <p class="mt-1 max-w-prose text-sm text-muted-foreground">
            Create and manage keys for the Ditto Admin API. Each key carries
            only the access you grant.
          </p>
        </div>
        <Button
          as="a"
          href={swaggerURL()}
          target="_blank"
          rel="noopener noreferrer"
          variant="outline"
          size="sm"
          class="self-start"
        >
          API docs
          <ExternalLink class="ml-1.5 h-3.5 w-3.5" />
        </Button>
      </div>

      <Show when={createdKey()}>
        {(key) => (
          <NewKeyBanner apiKey={key()} onDismiss={() => setCreatedKey(null)} />
        )}
      </Show>

      {/* Create */}
      <div class="space-y-4 rounded-lg border border-border/60 p-4">
        <h3 class="text-sm font-medium">Create a new key</h3>
        <div class="space-y-2">
          <Label for="admin-key-name">Name</Label>
          <Input
            id="admin-key-name"
            placeholder="e.g. Katana production"
            value={newName()}
            onInput={(e) => setNewName(e.currentTarget.value)}
          />
        </div>
        <div class="space-y-2">
          <Label>Access</Label>
          <Show
            when={catalog().length > 0}
            fallback={
              <p class="text-xs text-muted-foreground">Loading scopes…</p>
            }
          >
            <ScopeSelector
              catalog={catalog()}
              selected={newScopes()}
              onChange={setNewScopes}
            />
          </Show>
        </div>
        <Button
          onClick={submitCreate}
          disabled={!canCreate() || createKey.isPending}
        >
          <Plus class="mr-1.5 h-4 w-4" />
          {createKey.isPending ? "Creating…" : "Create key"}
        </Button>
      </div>

      {/* Existing keys */}
      <div class="space-y-3">
        <h3 class="text-sm font-medium">Your keys</h3>
        <Show
          when={!keysQuery.isLoading}
          fallback={<p class="text-sm text-muted-foreground">Loading keys…</p>}
        >
          <Show
            when={(keysQuery.data?.keys.length ?? 0) > 0}
            fallback={<p class="text-sm text-muted-foreground">No keys yet.</p>}
          >
            <div class="space-y-3">
              <For each={keysQuery.data?.keys}>
                {(key) => (
                  <KeyRow
                    apiKey={key}
                    catalog={catalog()}
                    editing={editingId() === key.id}
                    saving={updateKey.isPending}
                    revoking={revokeKey.isPending}
                    onEdit={() => setEditingId(key.id)}
                    onCancel={() => setEditingId(null)}
                    onSave={(name, scopes) => submitEdit(key.id, name, scopes)}
                    onRevoke={() => confirmRevoke(key)}
                  />
                )}
              </For>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}

const AdminTabContent: Component = () => {
  const account = useAdminAccount()

  return (
    <Show
      when={!account.isLoading}
      fallback={<div class="p-6 text-sm text-muted-foreground">Loading…</div>}
    >
      <Show when={account.data?.enabled} fallback={<EnableAdmin />}>
        <div class="mx-auto max-w-3xl space-y-6 p-1">
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold">
              <KeyRound class="h-5 w-5" /> Ditto Admin
            </h2>
            <p class="mt-1 max-w-prose text-sm text-muted-foreground">
              Provision and manage Ditto user accounts programmatically.
            </p>
          </div>
          <AdminAccountHeader
            adminID={account.data?.adminID ?? ""}
            name={account.data?.name ?? ""}
            freeUntil={account.data?.freeUntil}
          />
          <AdminKeysManager />
        </div>
      </Show>
    </Show>
  )
}

export default AdminTabContent
