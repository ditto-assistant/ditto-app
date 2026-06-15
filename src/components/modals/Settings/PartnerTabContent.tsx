import {
  Check,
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
import type { PartnerKey, PartnerScope } from "@/api/partnerKeys"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  partnerKeyDisplayName,
  useCreatePartnerKey,
  usePartnerKeysList,
  usePartnerScopeCatalog,
  useRevokePartnerKey,
  useUpdatePartnerKey,
} from "@/hooks/usePartnerKeys"
import { useUser } from "@/hooks/useUser"
import { getAPIBaseURL } from "@/lib/apiBase"
import { copyTextToClipboard } from "@/lib/clipboard"

const SUPERSCOPE = "*"

function swaggerURL(): string {
  return `${getAPIBaseURL().replace(/\/$/, "")}/api/partner/v1/swagger/`
}

/** Maps a key's stored scopes to a selected-set of catalog keys. "*" selects all. */
function selectionFromScopes(
  scopes: string[],
  catalog: PartnerScope[]
): Set<string> {
  if (scopes.includes(SUPERSCOPE)) {
    return new Set(catalog.map((s) => s.key))
  }
  return new Set(scopes.filter((s) => catalog.some((c) => c.key === s)))
}

/** A grid of scope toggles with All / Read / Write / Clear presets. */
const ScopeEditor: Component<{
  catalog: PartnerScope[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
  disabled?: boolean
}> = (props) => {
  const toggle = (key: string, on: boolean) => {
    const next = new Set(props.selected)
    if (on) next.add(key)
    else next.delete(key)
    props.onChange(next)
  }
  const setPreset = (filter: (s: PartnerScope) => boolean) => {
    props.onChange(new Set(props.catalog.filter(filter).map((s) => s.key)))
  }

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.disabled}
          onClick={() => setPreset(() => true)}
        >
          Select all
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.disabled}
          onClick={() => setPreset((s) => s.action === "read")}
        >
          All read
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.disabled}
          onClick={() => setPreset((s) => s.action === "write")}
        >
          All write
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={props.disabled}
          onClick={() => props.onChange(new Set<string>())}
        >
          Clear
        </Button>
      </div>
      <div class="grid gap-2 sm:grid-cols-2">
        <For each={props.catalog}>
          {(scope) => (
            <div class="flex items-start justify-between gap-3 rounded-md border border-border/60 p-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <code class="text-xs font-mono text-foreground">
                    {scope.key}
                  </code>
                  <Badge
                    variant={scope.action === "write" ? "default" : "secondary"}
                  >
                    {scope.action}
                  </Badge>
                </div>
                <p class="mt-1 text-xs text-muted-foreground">
                  {scope.description}
                </p>
              </div>
              <Switch
                checked={props.selected.has(scope.key)}
                onChange={(v) => toggle(scope.key, v)}
                disabled={props.disabled}
                aria-label={`Toggle ${scope.key}`}
                class="mt-0.5 flex-shrink-0"
              />
            </div>
          )}
        </For>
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
          New partner key created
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

const PartnerTabContent: Component = () => {
  const user = useUser()
  const scopeCatalog = usePartnerScopeCatalog()
  const keysQuery = usePartnerKeysList()
  const createKey = useCreatePartnerKey()
  const updateKey = useUpdatePartnerKey()
  const revokeKey = useRevokePartnerKey()

  // Guard .data reads with isLoading so a pending query doesn't suspend the
  // whole app (see CLAUDE.md "Solid Query").
  const catalog = createMemo<PartnerScope[]>(() =>
    scopeCatalog.isLoading ? [] : (scopeCatalog.data?.scopes ?? [])
  )

  // Create form state.
  const [newName, setNewName] = createSignal("")
  const [newScopes, setNewScopes] = createSignal<Set<string>>(new Set())
  const [createdKey, setCreatedKey] = createSignal<string | null>(null)

  // Inline edit state.
  const [editingId, setEditingId] = createSignal<number | null>(null)
  const [editName, setEditName] = createSignal("")
  const [editScopes, setEditScopes] = createSignal<Set<string>>(new Set())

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
    toast.success("Partner key created")
  }

  const beginEdit = (key: PartnerKey) => {
    setEditingId(key.id)
    setEditName(key.name)
    setEditScopes(selectionFromScopes(key.scopes, catalog()))
  }

  const submitEdit = async (id: number) => {
    await updateKey.mutateAsync({
      id,
      name: editName().trim(),
      scopes: Array.from(editScopes()),
    })
    setEditingId(null)
  }

  return (
    <Show
      when={!user.isLoading && user.data?.partner}
      fallback={
        <div class="p-6 text-sm text-muted-foreground">
          Partner access is not enabled for this account.
        </div>
      }
    >
      <div class="space-y-6 p-1">
        <div class="flex items-start justify-between gap-4">
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold">
              <KeyRound class="h-5 w-5" /> Partner API keys
            </h2>
            <p class="mt-1 max-w-prose text-sm text-muted-foreground">
              Create and manage keys for the Partner Admin API. Keys carry
              OAuth-style scopes — grant only what each integration needs.
            </p>
          </div>
          <Button
            as="a"
            href={swaggerURL()}
            target="_blank"
            rel="noopener noreferrer"
            variant="outline"
            size="sm"
          >
            API docs
            <ExternalLink class="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>

        <Show when={createdKey()}>
          {(key) => (
            <NewKeyBanner
              apiKey={key()}
              onDismiss={() => setCreatedKey(null)}
            />
          )}
        </Show>

        {/* Create */}
        <div class="space-y-4 rounded-lg border border-border/60 p-4">
          <h3 class="text-sm font-medium">Create a new key</h3>
          <div class="space-y-2">
            <Label for="partner-key-name">Name</Label>
            <Input
              id="partner-key-name"
              placeholder="e.g. Katana production"
              value={newName()}
              onInput={(e) => setNewName(e.currentTarget.value)}
            />
          </div>
          <div class="space-y-2">
            <Label>Scopes</Label>
            <Show
              when={catalog().length > 0}
              fallback={
                <p class="text-xs text-muted-foreground">Loading scopes…</p>
              }
            >
              <ScopeEditor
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
            fallback={
              <p class="text-sm text-muted-foreground">Loading keys…</p>
            }
          >
            <Show
              when={(keysQuery.data?.keys.length ?? 0) > 0}
              fallback={
                <p class="text-sm text-muted-foreground">No keys yet.</p>
              }
            >
              <div class="space-y-3">
                <For each={keysQuery.data?.keys}>
                  {(key) => (
                    <div
                      class="rounded-lg border border-border/60 p-4"
                      classList={{ "opacity-60": key.revoked }}
                    >
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <div class="flex items-center gap-2">
                            <span class="font-medium">
                              {partnerKeyDisplayName(key.name)}
                            </span>
                            <Show when={key.revoked}>
                              <Badge variant="destructive">revoked</Badge>
                            </Show>
                          </div>
                          <p class="mt-0.5 text-xs text-muted-foreground">
                            Created {key.createdAt.toLocaleDateString()}
                            <Show when={key.lastUsedAt}>
                              {" · last used "}
                              {key.lastUsedAt?.toLocaleDateString()}
                            </Show>
                          </p>
                          <div class="mt-2 flex flex-wrap gap-1.5">
                            <Show
                              when={key.scopes.length > 0}
                              fallback={
                                <span class="text-xs text-muted-foreground">
                                  no scopes
                                </span>
                              }
                            >
                              <For each={key.scopes}>
                                {(s) => (
                                  <Badge variant="secondary">
                                    {s === SUPERSCOPE ? "full access (*)" : s}
                                  </Badge>
                                )}
                              </For>
                            </Show>
                          </div>
                        </div>
                        <Show when={!key.revoked}>
                          <div class="flex flex-shrink-0 gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                editingId() === key.id
                                  ? setEditingId(null)
                                  : beginEdit(key)
                              }
                              aria-label="Edit key"
                            >
                              <Pencil class="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              class="text-destructive"
                              disabled={revokeKey.isPending}
                              onClick={() =>
                                revokeKey.mutate({ id: key.id, name: key.name })
                              }
                              aria-label="Revoke key"
                            >
                              <Trash2 class="h-4 w-4" />
                            </Button>
                          </div>
                        </Show>
                      </div>

                      <Show when={editingId() === key.id}>
                        <Separator class="my-4" />
                        <div class="space-y-3">
                          <div class="space-y-2">
                            <Label for={`edit-name-${key.id}`}>Name</Label>
                            <Input
                              id={`edit-name-${key.id}`}
                              value={editName()}
                              onInput={(e) =>
                                setEditName(e.currentTarget.value)
                              }
                            />
                          </div>
                          <div class="space-y-2">
                            <Label>Scopes</Label>
                            <ScopeEditor
                              catalog={catalog()}
                              selected={editScopes()}
                              onChange={setEditScopes}
                            />
                          </div>
                          <div class="flex gap-2">
                            <Button
                              size="sm"
                              disabled={updateKey.isPending}
                              onClick={() => submitEdit(key.id)}
                            >
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  )
}

export default PartnerTabContent
