import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ClipboardCopy,
  ExternalLink,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import type { AdminKey, AdminScope } from "@/api/adminKeys"
import { type AppResponse, fileToBase64 } from "@/api/appStore"
import AppIcon from "@/components/apps/AppIcon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  adminKeyDisplayName,
  useAdminAccount,
  useAdminKeysList,
  useAdminScopeCatalog,
  useCreateAdminKey,
  useDisableAdmin,
  useEnableAdmin,
  useRenameAdmin,
  useRenameAdminSlug,
  useRevokeAdminKey,
  useUpdateAdminKey,
} from "@/hooks/useAdminKeys"
import {
  useApps,
  useCreateApp,
  useDeleteApp,
  usePublishRequest,
  usePutTryoutLink,
  useSubmitPublishRequest,
  useTryoutLink,
  useUpdateApp,
  useUploadAppIcon,
} from "@/hooks/useAppStore"
import { isMainScope, scopeLabel } from "@/hooks/useAppGrants"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useUser } from "@/hooks/useUser"
import { getAPIBaseURL } from "@/lib/apiBase"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

const SUPERSCOPE = "*"
const MAX_ICON_BYTES = 512 * 1024
const ALLOWED_ICON_TYPES = ["image/png", "image/jpeg", "image/webp"]

function statusBadge(status: string) {
  switch (status) {
    case "approved":
      return <Badge variant="secondary">Approved — listed</Badge>
    case "rejected":
      return <Badge variant="destructive">Rejected</Badge>
    case "pending":
      return <Badge variant="secondary">In review</Badge>
    default:
      return <Badge variant="outline">Not submitted</Badge>
  }
}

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
    <div
      class="mx-auto max-w-2xl space-y-6 p-1"
      data-settings-focus="developer.organization"
      tabIndex={-1}
    >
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
            Ditto handle. You can rename it later.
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
  // Date on a fresh fetch, but the persisted query cache rehydrates it from JSON
  // as a string — accept both and coerce defensively before formatting.
  freeUntil?: Date | string | null
}> = (props) => {
  const user = useUser()
  const renameAdmin = useRenameAdmin()
  const disableAdmin = useDisableAdmin()
  const renameSlug = useRenameAdminSlug()
  const { showConfirmationDialog } = useConfirmationDialog()

  const freeUntilLabel = createMemo(() => {
    const v = props.freeUntil
    if (!v) return ""
    const d = v instanceof Date ? v : new Date(v)
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString()
  })

  const [editing, setEditing] = createSignal(false)
  const [name, setName] = createSignal(props.name)
  // Slug (org ID) editing — the org ID is now renameable in place.
  const [editingSlug, setEditingSlug] = createSignal(false)
  const [slug, setSlug] = createSignal(props.adminID)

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

  const startEditSlug = () => {
    setSlug(props.adminID)
    setEditingSlug(true)
  }
  const saveSlug = async () => {
    const next = slug().trim()
    if (!next || next === props.adminID) {
      setEditingSlug(false)
      return
    }
    await renameSlug.mutateAsync({ slug: next })
    setEditingSlug(false)
  }

  return (
    <div
      class="space-y-3 rounded-lg border border-border/60 p-4"
      data-settings-focus="developer.organization"
      tabIndex={-1}
    >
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
              <Show
                when={!editingSlug()}
                fallback={
                  <span class="flex items-center gap-1">
                    <Input
                      value={slug()}
                      onInput={(e) => setSlug(e.currentTarget.value)}
                      class="h-7 w-44 font-mono text-[11px]"
                      aria-label="Organization ID"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          void saveSlug()
                        }
                      }}
                    />
                    <Button
                      size="sm"
                      disabled={renameSlug.isPending || !slug().trim()}
                      onClick={saveSlug}
                    >
                      {renameSlug.isPending ? "Saving…" : "Save"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditingSlug(false)}
                    >
                      Cancel
                    </Button>
                  </span>
                }
              >
                <Badge variant="secondary" class="font-mono text-[11px]">
                  {props.adminID}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-6 px-1"
                  onClick={startEditSlug}
                  aria-label="Edit org ID"
                >
                  <Pencil class="h-3.5 w-3.5" />
                </Button>
              </Show>
            </div>
            <p class="mt-1 text-xs text-muted-foreground">
              Your org ID is used in the API. You can rename it; the name beside
              it is just a display label.
              <Show when={freeUntilLabel()}>
                {" "}
                Free until {freeUntilLabel()}.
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
        <div class="flex flex-wrap gap-1">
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

const AdminKeysManager: Component<{ appId: string }> = (props) => {
  const scopeCatalog = useAdminScopeCatalog()
  const keysQuery = useAdminKeysList(() => props.appId)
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
      onConfirm: () =>
        revokeKey.mutate({ appId: props.appId, id: key.id, name: key.name }),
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
      appId: props.appId,
      name: newName().trim(),
      scopes: Array.from(newScopes()),
    })
    setCreatedKey(res.key)
    setNewName("")
    setNewScopes(new Set<string>())
    toast.success("Admin key created")
  }

  const submitEdit = async (id: number, name: string, scopes: string[]) => {
    await updateKey.mutateAsync({ appId: props.appId, id, name, scopes })
    setEditingId(null)
  }

  return (
    <div
      class="space-y-6"
      data-settings-focus="developer.api-keys"
      tabIndex={-1}
    >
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

// Always auto-granted on accept: an app's access to its OWN isolated per-user KG
// (its sandbox). Shown as static, informational chips — NOT pre-request
// checkboxes — because the user can't opt out of an app using its own memory.
const TRYOUT_AUTO_GRANTED_SCOPES = [
  "memories:read:app",
  "memories:create:app",
  "memories:update:app",
  "memories:delete:app",
  "memories:archive:app",
] as const

// Opt-in scopes a tryout link may pre-request. Main-KG verbs ARE grantable via a
// tryout now: the accept screen is the consent surface, so a user who explicitly
// checks one of these at accept grants it. They're flagged sensitive there.
const TRYOUT_REQUESTABLE_SCOPES = [
  "memories:read:main",
  "memories:create:main",
  "memories:update:main",
  "memories:delete:main",
  "memories:archive:main",
  "memories:read:subscriptions",
  "profile:read:name",
  "profile:read:username",
] as const

// ===== dev: per-app tryout link (toggle / rotate / copy / pre-requested scopes) =====
//
// The single, toggleable, rotatable tryout link is the only invite mechanism for
// an app (the per-user CreateAppInvite path is retired). Toggling it on enables
// redemption; rotating mints a fresh token, invalidating any leaked copy. The
// pre-requested scopes are advisory chips shown to the user at accept time (main
// KG is never pre-checked); they freeze after the first redemption.
const TryoutLinkSection: Component<{ appId: string }> = (props) => {
  const linkQuery = useTryoutLink(() => props.appId)
  const putLink = usePutTryoutLink()
  const [copied, setCopied] = createSignal(false)

  const link = createMemo(() =>
    linkQuery.isLoading ? undefined : linkQuery.data?.tryoutLink
  )
  const exists = createMemo(() => !!link()?.token)
  const enabled = createMemo(() => !!link()?.enabled)
  const scopes = createMemo<string[]>(() => link()?.requestedScopes ?? [])
  const scopesLocked = createMemo(() => !!link()?.scopesLocked)
  // Absolute accept URL: prefer the server-provided one, else build it locally.
  const acceptURL = createMemo(() => {
    const l = link()
    if (!l?.token) return ""
    return l.acceptURL || `${window.location.origin}/apps/tryout/${l.token}`
  })

  const put = (input: { enabled: boolean; rotate?: boolean }) =>
    putLink.mutate({
      appId: props.appId,
      enabled: input.enabled,
      requestedScopes: scopes(),
      rotate: input.rotate,
    })

  // Create-and-enable when no link exists yet, otherwise flip the toggle.
  const onToggle = () => put({ enabled: !enabled() })

  const onRotate = () => put({ enabled: enabled(), rotate: true })

  const toggleScope = (scope: string) => {
    if (scopesLocked()) return
    const next = scopes().includes(scope)
      ? scopes().filter((s) => s !== scope)
      : [...scopes(), scope]
    putLink.mutate({
      appId: props.appId,
      enabled: enabled(),
      requestedScopes: next,
    })
  }

  const onCopy = async () => {
    const url = acceptURL()
    if (!url) return
    if (await copyTextToClipboard(url)) {
      setCopied(true)
      toast.success("Tryout link copied")
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error("Failed to copy")
    }
  }

  return (
    <section
      class="space-y-3 border-t border-border pt-3"
      data-settings-focus="developer.tryout"
      tabIndex={-1}
    >
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="text-sm font-medium">Tryout link</h4>
          <p class="text-xs text-muted-foreground">
            Share one link so anyone can try your app before it's public.
            Accepting provisions an isolated memory for the app — your link's
            pre-requested permissions are shown for the user to approve.
          </p>
        </div>
        <Button
          variant={enabled() ? "secondary" : "default"}
          size="sm"
          disabled={putLink.isPending}
          onClick={onToggle}
        >
          {enabled() ? "Disable" : exists() ? "Enable" : "Create link"}
        </Button>
      </div>

      <Show
        when={exists()}
        fallback={
          <p class="text-xs text-muted-foreground">
            No tryout link yet — create one to start inviting testers.
          </p>
        }
      >
        <Show
          when={enabled()}
          fallback={
            <p class="text-xs text-muted-foreground">
              This link is disabled. Re-enable it to let users redeem it.
            </p>
          }
        >
          <div class="flex items-center gap-2">
            <code class="flex-1 select-all truncate rounded bg-muted px-3 py-2 font-mono text-xs">
              {acceptURL()}
            </code>
            <Button
              variant="outline"
              size="sm"
              onClick={onCopy}
              aria-label="Copy tryout link"
            >
              <Show
                when={copied()}
                fallback={<ClipboardCopy class="h-4 w-4" />}
              >
                <Check class="h-4 w-4 text-green-500" />
              </Show>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={putLink.isPending}
              onClick={onRotate}
              aria-label="Rotate tryout link"
              title="Rotate — mints a new link and invalidates the old one"
            >
              <RefreshCw class="h-4 w-4" />
            </Button>
          </div>
        </Show>

        {/* Cap usage: unapproved apps are capped at the free-user limit; approved
            apps are unlimited. The live count isn't exposed to the dev API yet,
            so this is informational guidance. */}
        <p class="text-xs text-muted-foreground">
          Free tryouts are capped at 100 users while your app is unapproved.
          Approved apps are unlimited.
        </p>

        <div class="space-y-1.5">
          <p class="text-xs font-medium">
            Pre-requested permissions
            <Show when={scopesLocked()}>
              <span class="ml-1.5 font-normal text-muted-foreground">
                (locked after first redemption)
              </span>
            </Show>
          </p>
          <p class="text-xs text-muted-foreground">
            Your app always gets its own isolated app memory. Anything below is
            shown to users at accept time; they choose which to approve.
            Main-memory permissions are sensitive and never granted unless the
            user opts in.
          </p>

          {/* Always-on: the app's own sandbox KG. Informational, not toggleable. */}
          <div class="flex flex-wrap gap-2">
            <For each={TRYOUT_AUTO_GRANTED_SCOPES}>
              {(scope) => (
                <span
                  class="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground"
                  title="Always granted — your app's own isolated memory"
                >
                  <Check class="h-3.5 w-3.5 text-muted-foreground" />
                  {scopeLabel(scope)}
                  <span class="text-[10px] uppercase tracking-wide opacity-70">
                    always
                  </span>
                </span>
              )}
            </For>
          </div>

          {/* Opt-in pre-requests (incl. sensitive main-memory verbs). */}
          <div class="flex flex-wrap gap-2">
            <For each={TRYOUT_REQUESTABLE_SCOPES}>
              {(scope) => {
                const on = () => scopes().includes(scope)
                const sensitive = isMainScope(scope)
                return (
                  <button
                    type="button"
                    onClick={() => toggleScope(scope)}
                    aria-pressed={on()}
                    disabled={scopesLocked() || putLink.isPending}
                    class={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-60",
                      on()
                        ? sensitive
                          ? "border-amber-500 bg-amber-500/10 text-foreground"
                          : "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:bg-muted/50"
                    )}
                    title={
                      sensitive ? "Sensitive: main-memory access" : undefined
                    }
                  >
                    <Show when={on()} fallback={<span class="h-3.5 w-3.5" />}>
                      <Check
                        class={cn(
                          "h-3.5 w-3.5",
                          sensitive ? "text-amber-500" : "text-primary"
                        )}
                      />
                    </Show>
                    {scopeLabel(scope)}
                  </button>
                )
              }}
            </For>
          </div>
        </div>
      </Show>
    </section>
  )
}

// ===== dev: publish form + icon + tryout link (per app) =====
const PublishSection: Component<{ appId: string; appName: string }> = (
  props
) => {
  const req = usePublishRequest(() => props.appId)
  const submit = useSubmitPublishRequest()
  const uploadIcon = useUploadAppIcon()

  const current = createMemo(() => (req.isLoading ? undefined : req.data))
  // The store listing always uses the app's own name (props.appName) — there's
  // a single editable name, at the app level. Only the listing extras live here.
  const [tagline, setTagline] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [iconURL, setIconURL] = createSignal("")
  let fileInput: HTMLInputElement | undefined

  // Seed the form from the existing request once it loads (one-way; the dev
  // edits freely after). Seeding mutates signals, so it must live in a
  // createEffect, not a createMemo — side effects in a memo can loop/misbehave.
  const [seeded, setSeeded] = createSignal(false)
  createEffect(() => {
    const c = current()
    if (c && c.status !== "none" && !seeded() && c.name) {
      setTagline(c.tagline)
      setDescription(c.description)
      setIconURL(c.iconUrl)
      setSeeded(true)
    }
  })

  const onPickIcon = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ""
    if (!file) return
    if (!ALLOWED_ICON_TYPES.includes(file.type)) {
      toast.error("Icon must be PNG, JPEG, or WebP")
      return
    }
    if (file.size > MAX_ICON_BYTES) {
      toast.error("Icon must be 512 KB or smaller")
      return
    }
    const dataBase64 = await fileToBase64(file)
    const result = await uploadIcon.mutateAsync({
      appId: props.appId,
      contentType: file.type,
      dataBase64,
    })
    const url = (result as { iconURL?: string } | undefined)?.iconURL
    if (url) setIconURL(url)
  }

  const onSubmit = () => {
    submit.mutate({
      appId: props.appId,
      name: props.appName.trim(),
      tagline: tagline().trim(),
      description: description().trim(),
      iconURL: iconURL(),
    })
  }

  return (
    <section
      class="space-y-4"
      data-settings-focus="developer.publish"
      tabIndex={-1}
    >
      <div class="flex items-center justify-between gap-2">
        <div>
          <h3 class="text-sm font-semibold">Publish your app</h3>
          <p class="text-xs text-muted-foreground">
            Submit your app for review to list it publicly. Until approved you
            can still share it directly with the tryout link below.
          </p>
        </div>
        {statusBadge(current()?.status ?? "none")}
      </div>

      <Show when={current()?.status === "rejected" && current()?.reviewNotes}>
        <p class="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
          Reviewer notes: {current()?.reviewNotes}
        </p>
      </Show>

      <div class="flex items-start gap-3">
        <AppIcon url={iconURL()} alt="app icon" />
        <div class="space-y-1">
          <input
            ref={(el) => (fileInput = el)}
            type="file"
            accept={ALLOWED_ICON_TYPES.join(",")}
            class="hidden"
            onChange={onPickIcon}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={uploadIcon.isPending}
            onClick={() => fileInput?.click()}
          >
            <Upload class="mr-1.5 h-4 w-4" />
            {uploadIcon.isPending ? "Uploading…" : "Upload icon"}
          </Button>
          <p class="text-xs text-muted-foreground">PNG/JPEG/WebP, ≤512 KB.</p>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs text-muted-foreground">
          Listed publicly as <span class="font-medium">{props.appName}</span> —
          rename the app above to change it.
        </p>
        <Input
          placeholder="Tagline (one line)"
          value={tagline()}
          onInput={(e) => setTagline(e.currentTarget.value)}
        />
        <Textarea
          placeholder="Description"
          value={description()}
          onInput={(e) => setDescription(e.currentTarget.value)}
        />
        <Button disabled={submit.isPending} onClick={onSubmit}>
          {current()?.status === "none"
            ? "Submit for review"
            : "Re-submit for review"}
        </Button>
      </div>

      <TryoutLinkSection appId={props.appId} />
    </section>
  )
}

// ===== my apps: list + create + per-app expand into publish + keys =====
const MyAppsSection: Component = () => {
  const apps = useApps()
  const createApp = useCreateApp()
  const updateApp = useUpdateApp()
  const deleteApp = useDeleteApp()
  const { showConfirmationDialog } = useConfirmationDialog()
  const list = createMemo<AppResponse[]>(() =>
    apps.isLoading ? [] : (apps.data?.apps ?? [])
  )

  const [expandedAppId, setExpandedAppId] = createSignal("")
  const [newAppName, setNewAppName] = createSignal("")

  const onCreateApp = async () => {
    const name = newAppName().trim()
    if (!name) return
    const r = await createApp.mutateAsync(name)
    setNewAppName("")
    if (r?.appID) setExpandedAppId(r.appID)
  }

  const confirmDelete = (app: AppResponse) => {
    showConfirmationDialog({
      title: `Delete ${app.name || app.appID}?`,
      content: (
        <span>
          This permanently deletes <span class="font-mono">{app.appID}</span>,
          its API keys, store listing, and tester invites. It cannot be undone.
          <br />
          <br />
          Your users keep their app memory: the knowledge graphs this app
          created stay in each user's Ditto account. You can't delete user
          memories this way.
        </span>
      ),
      confirmLabel: "Delete app",
      cancelLabel: "Cancel",
      variant: "destructive",
      onConfirm: () => {
        deleteApp.mutate(app.appID)
        if (expandedAppId() === app.appID) setExpandedAppId("")
      },
    })
  }

  return (
    <section
      class="space-y-4"
      data-settings-focus="developer.apps"
      tabIndex={-1}
    >
      <div>
        <h3 class="text-sm font-semibold">My apps</h3>
        <p class="text-xs text-muted-foreground">
          Each app has its own API keys, publish request, and tester invites.
        </p>
      </div>

      <div class="flex gap-2">
        <Input
          placeholder="New app name"
          value={newAppName()}
          onInput={(e) => setNewAppName(e.currentTarget.value)}
        />
        <Button
          disabled={createApp.isPending || newAppName().trim() === ""}
          onClick={onCreateApp}
        >
          <Plus class="mr-1.5 h-4 w-4" />
          {createApp.isPending ? "Creating…" : "Create app"}
        </Button>
      </div>

      <Show
        when={list().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            Create your first app to publish, invite testers, and mint API keys.
          </p>
        }
      >
        <div class="space-y-3">
          <For each={list()}>
            {(app) => {
              const expanded = () => expandedAppId() === app.appID
              const [renameVal, setRenameVal] = createSignal(app.name || "")
              return (
                <div class="rounded-lg border border-border/60">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 p-4 text-left"
                    aria-expanded={expanded()}
                    onClick={() =>
                      setExpandedAppId(expanded() ? "" : app.appID)
                    }
                  >
                    <span class="flex items-center gap-2">
                      <span class="font-medium">{app.name || app.appID}</span>
                      <Show when={app.archived}>
                        <Badge variant="outline" class="text-amber-500">
                          Archived
                        </Badge>
                      </Show>
                      <Badge variant={app.enabled ? "secondary" : "outline"}>
                        {app.enabled ? "Enabled" : "Disabled"}
                      </Badge>
                    </span>
                    <ChevronDown
                      class={cn(
                        "h-4 w-4 shrink-0 transition-transform",
                        expanded() && "rotate-180"
                      )}
                    />
                  </button>
                  {/* Per-app hooks (usePublishRequest / useTryoutLink /
                      useAdminKeysList) mount ONLY inside this <Show>, where
                      app.appID is always truthy, so each row gets a fresh hook
                      instance with an appId()-scoped queryKey. Do not hoist them
                      above this <Show> or two apps would share one cache entry
                      (cross-app key/tryout-link/publish bleed). */}
                  <Show when={expanded()}>
                    <div class="space-y-6 border-t border-border/60 p-4">
                      {/* App name — the single, editable name (used as the
                          public store-listing name too). */}
                      <div class="space-y-1">
                        <label class="text-xs font-medium text-muted-foreground">
                          App name
                        </label>
                        <div class="flex gap-2">
                          <Input
                            value={renameVal()}
                            onInput={(e) => setRenameVal(e.currentTarget.value)}
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={
                              updateApp.isPending ||
                              renameVal().trim() === "" ||
                              renameVal().trim() === app.name
                            }
                            onClick={() =>
                              updateApp.mutate({
                                appId: app.appID,
                                name: renameVal().trim(),
                              })
                            }
                          >
                            Rename
                          </Button>
                        </div>
                      </div>
                      <PublishSection
                        appId={app.appID}
                        appName={app.name || app.appID}
                      />
                      <AdminKeysManager appId={app.appID} />
                      {/* App lifecycle: archive (delist, keep working) + delete. */}
                      <div class="space-y-2 border-t border-border/60 pt-4">
                        <div class="flex flex-wrap items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={updateApp.isPending}
                            onClick={() =>
                              updateApp.mutate({
                                appId: app.appID,
                                archived: !app.archived,
                              })
                            }
                          >
                            <Archive class="mr-1.5 h-4 w-4" />
                            {app.archived ? "Unarchive" : "Archive app"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            class="text-destructive"
                            disabled={deleteApp.isPending}
                            onClick={() => confirmDelete(app)}
                          >
                            <Trash2 class="mr-1.5 h-4 w-4" />
                            Delete app
                          </Button>
                        </div>
                        <p class="text-xs text-muted-foreground">
                          Archiving delists the app from the public store and
                          flags it as no longer maintained, but its keys keep
                          working for existing users. Deleting removes the app
                          permanently — your users keep their app memory either
                          way.
                        </p>
                      </div>
                    </div>
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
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
          <MyAppsSection />
        </div>
      </Show>
    </Show>
  )
}

export default AdminTabContent
