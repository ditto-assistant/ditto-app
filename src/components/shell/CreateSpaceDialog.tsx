import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { AppResponse } from "@/api/appStore"
import { companyGraphParentPath } from "@/components/graphSwitcherGraphs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useCreateSpace } from "@/hooks/useAppStore"
import { useCompanies } from "@/hooks/useCompanies"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  getModalReturnFocusDefault,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { untrackedQueryData } from "@/lib/untrackedQueryData"

const MAX_SPACE_DESCRIPTION_LENGTH = 1000

const fieldLabelClass = "text-xs font-medium text-muted-foreground"
const selectClass =
  "flex h-11 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:h-9"
const textareaClass =
  "flex min-h-[76px] w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"

export interface CreateSpaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (alias: string) => void
  returnFocusTo?: () => HTMLElement | undefined
  workspaces?: () => readonly AccessibleKnowledgeGraph[]
  /** What the person already typed when they asked for a new Space. */
  initialName?: string
}

export interface SpaceLocationOption {
  value: string
  label: string
}

/**
 * Resolve the canonical ?graph= alias for a newly created Space: prefer the
 * entry in the refreshed accessible-graphs list, then the server-returned
 * canonical alias, then appID. Never fall back to the bare renameable slug
 * before appID — personal spaces are addressed by appID in ?graph= and
 * GET /api/v5/knowledge-graphs.
 */
export function resolveCreatedSpaceAlias(
  space: Pick<AppResponse, "appID" | "slug" | "alias" | "kgID"> | undefined,
  workspaces: readonly AccessibleKnowledgeGraph[]
): string {
  if (!space) return ""
  const match = workspaces.find(
    (g) =>
      (space.kgID && g.kgID === space.kgID) ||
      (space.appID && graphAliasMatches(g.appID, space.appID)) ||
      (space.alias && graphAliasMatches(g.alias, space.alias)) ||
      (space.appID && graphAliasMatches(g.alias, space.appID))
  )
  return match?.alias || space.alias || space.appID || ""
}

function parentSpaceOptionLabel(g: AccessibleKnowledgeGraph): string {
  const name = (g.name || g.graphSlug || g.alias).trim()
  if (g.mode === "company") {
    const org = (g.companyName || g.companySlug || "").trim()
    const parentPath = companyGraphParentPath(g)
    if (g.isCompanyMain) return org || name
    if (org && parentPath && parentPath !== org) {
      return `${org} / ${parentPath} / ${name}`
    }
    return org ? `${org} / ${name}` : name
  }
  return name
}

function defaultSpaceLocation(
  currentAlias: string,
  workspaces: readonly AccessibleKnowledgeGraph[],
  orgIds: ReadonlySet<string>,
  parentAliases: ReadonlySet<string>
): string {
  if (!currentAlias || currentAlias === "main") return "personal"
  const active = workspaces.find((g) =>
    graphAliasMatches(g.alias, currentAlias)
  )
  if (!active || active.isMain) return "personal"
  if (
    active.isCompanyMain &&
    active.companyID &&
    orgIds.has(active.companyID)
  ) {
    return `company:${active.companyID}`
  }
  if (active.alias && parentAliases.has(active.alias)) {
    return `parent:${active.alias}`
  }
  if (active.companyID && orgIds.has(active.companyID)) {
    return `company:${active.companyID}`
  }
  return "personal"
}

/**
 * Create a new Space in Personal, a managed Organization, or as a Subspace
 * inside any writable Space, with optional description context for the Space's
 * Chief of Staff main agent.
 */
export function CreateSpaceDialog(props: CreateSpaceDialogProps) {
  const t = useT()
  const createSpace = useCreateSpace()
  const companiesQuery = useCompanies()
  const [name, setName] = createSignal("")
  const [description, setDescription] = createSignal("")
  const [ownersOnly, setOwnersOnly] = createSignal(false)
  const [location, setLocation] = createSignal("personal")
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let nameRef: HTMLInputElement | undefined

  const loadedCompanies = createMemo(
    () => untrackedQueryData(companiesQuery)?.companies
  )

  const memberCompanyIds = createMemo<ReadonlySet<string> | null>(() => {
    const list = loadedCompanies()
    if (!list) return null
    return new Set(list.filter((c) => c.kind === "company").map((c) => c.id))
  })

  // Organizations the caller manages (owner or admin). Once /api/v5/companies
  // has loaded it is authoritative (excluding sub-space-only graph admins and
  // external guests); while pending, fall back only to org root Spaces.
  const orgOptions = createMemo<SpaceLocationOption[]>(() => {
    const list = loadedCompanies()
    if (list) {
      return list
        .filter(
          (company) =>
            company.kind === "company" &&
            (company.role === "owner" || company.role === "admin")
        )
        .map((company) => ({
          value: `company:${company.id}`,
          label: company.name || company.slug || company.id,
        }))
    }
    const byId = new Map<string, string>()
    for (const g of props.workspaces?.() ?? []) {
      if (
        g.mode === "company" &&
        g.isCompanyMain &&
        g.companyID &&
        (g.role === "owner" || g.role === "admin") &&
        !byId.has(g.companyID)
      ) {
        byId.set(g.companyID, g.companyName || g.companySlug || g.companyID)
      }
    }
    return [...byId.entries()].map(([id, label]) => ({
      value: `company:${id}`,
      label,
    }))
  })

  // Existing writable Spaces that can host a nested Subspace: owned personal
  // Spaces, and organization Spaces where the caller is an active org member
  // with write access. Excludes guest-shared spaces (mode === "shared") and
  // external guests on company Spaces, which the backend rejects.
  const parentSpaceOptions = createMemo<SpaceLocationOption[]>(() => {
    const managedOrgIds = new Set(
      orgOptions().map((opt) => opt.value.slice("company:".length))
    )
    const activeCompanyIds = memberCompanyIds()
    const seen = new Set<string>()
    const out: SpaceLocationOption[] = []
    for (const g of props.workspaces?.() ?? []) {
      if (g.isMain || !g.canWrite || !g.alias) continue
      if (g.mode !== "personal" && g.mode !== "company") continue
      // Only personal Spaces the caller owns can host personal subspaces.
      if (g.mode === "personal" && !g.owned) continue
      // Membership is unknown while /api/v5/companies is pending, so do not
      // offer company Spaces as parents until the caller's membership is known.
      if (
        g.mode === "company" &&
        (!activeCompanyIds ||
          !g.companyID ||
          !activeCompanyIds.has(g.companyID))
      ) {
        continue
      }
      // A managed org's root Space is already represented in Organizations;
      // non-manager members with write access on the org main Space still see it here.
      if (g.isCompanyMain && g.companyID && managedOrgIds.has(g.companyID)) {
        continue
      }
      if (seen.has(g.alias)) continue
      seen.add(g.alias)
      out.push({
        value: `parent:${g.alias}`,
        label: parentSpaceOptionLabel(g),
      })
    }
    return out
  })

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return
      setName(untrack(() => props.initialName ?? ""))
      setDescription("")
      setOwnersOnly(false)
      const orgIds = new Set(
        untrack(orgOptions).map((opt) => opt.value.slice("company:".length))
      )
      const parentAliases = new Set(
        untrack(parentSpaceOptions).map((opt) =>
          opt.value.slice("parent:".length)
        )
      )
      setLocation(
        defaultSpaceLocation(
          untrack(activeGraphAlias),
          untrack(() => props.workspaces?.() ?? []),
          orgIds,
          parentAliases
        )
      )
    }
  )

  const close = () => {
    if (createSpace.isPending) return
    props.onOpenChange(false)
  }

  const submit = async () => {
    const trimmed = name().trim()
    if (!trimmed || createSpace.isPending) return
    const trimmedDesc = description().trim()
    const selectedLocation = location()
    const companyId = selectedLocation.startsWith("company:")
      ? selectedLocation.slice("company:".length)
      : undefined
    const parent = selectedLocation.startsWith("parent:")
      ? selectedLocation.slice("parent:".length)
      : undefined
    try {
      const payload =
        !trimmedDesc && !companyId && !parent
          ? trimmed
          : {
              name: trimmed,
              ...(trimmedDesc ? { description: trimmedDesc } : {}),
              ...(companyId ? { companyId } : {}),
              ...(ownersOnly() ? { ownersOnly: true } : {}),
              ...(parent ? { parent } : {}),
            }
      const res = await createSpace.mutate(payload)
      const alias = resolveCreatedSpaceAlias(res, props.workspaces?.() ?? [])
      track("graph_switcher", { action: "create_graph" })
      props.onOpenChange(false)
      runAfterSurfaceLeave(() => {
        if (alias) setActiveGraphAlias(alias)
        props.onCreated?.(alias)
      })
    } catch {
      // useCreateSpace already toasts on error; keep the dialog open so the
      // user can edit the name or retry.
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent
        class="max-w-md"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          nameRef?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          const target = props.returnFocusTo?.()
          if (!target) return
          event.preventDefault()
          queueMicrotask(() =>
            restoreFocusAfterModalClose(
              target.isConnected &&
                !target.closest("[inert], [aria-hidden='true']")
                ? target
                : getModalReturnFocusDefault()
            )
          )
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>New Space</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              A Space brings its own Chief of Staff agent, chats, files, and
              memories together. You control who can access it.
            </T>
          </DialogDescription>
        </DialogHeader>

        <form
          class="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <label class="block space-y-1">
            <span class={fieldLabelClass}>
              <T>Space name</T>
            </span>
            <Input
              ref={nameRef}
              value={name()}
              disabled={createSpace.isPending}
              onInput={(event) => setName(event.currentTarget.value)}
              placeholder={t(msg("Space name (e.g. Legal, Engineering)"))}
              aria-label={t(msg("New Space name"))}
            />
          </label>

          <label class="block space-y-1">
            <span class={fieldLabelClass}>
              <T>Create in</T>
            </span>
            <select
              class={selectClass}
              value={location()}
              disabled={createSpace.isPending}
              aria-label={t(msg("Space location"))}
              data-testid="create-space-location"
              onChange={(event) => {
                setOwnersOnly(false)
                setLocation(event.currentTarget.value)
              }}
            >
              <option value="personal">{t(msg("Personal"))}</option>
              <Show when={orgOptions().length > 0}>
                <optgroup label={t(msg("Organizations"))}>
                  <For each={orgOptions()} keyed={(opt) => opt.value}>
                    {(opt) => (
                      <option value={opt().value}>{opt().label}</option>
                    )}
                  </For>
                </optgroup>
              </Show>
              <Show when={parentSpaceOptions().length > 0}>
                <optgroup label={t(msg("Subspace inside"))}>
                  <For each={parentSpaceOptions()} keyed={(opt) => opt.value}>
                    {(opt) => (
                      <option value={opt().value}>{opt().label}</option>
                    )}
                  </For>
                </optgroup>
              </Show>
            </select>
          </label>
          <Show
            when={loadedCompanies()?.some(
              (company) =>
                company.kind === "company" &&
                company.role === "owner" &&
                location() === `company:${company.id}`
            )}
          >
            <label class="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
              <input
                type="checkbox"
                class="mt-1 size-4 accent-primary"
                checked={ownersOnly()}
                disabled={createSpace.isPending}
                onChange={(event) => setOwnersOnly(event.currentTarget.checked)}
              />
              <span class="space-y-1">
                <span class="block text-sm font-medium">
                  <T>Organization owners only</T>
                </span>
                <span class="block text-xs text-muted-foreground">
                  <T>
                    Admins and other members cannot open this Space. You cannot
                    share it or add subspaces.
                  </T>
                </span>
              </span>
            </label>
          </Show>

          <label class="block space-y-1">
            <span class={fieldLabelClass}>
              <T>Description (optional)</T>
            </span>
            <textarea
              class={textareaClass}
              value={description()}
              disabled={createSpace.isPending}
              maxlength={MAX_SPACE_DESCRIPTION_LENGTH}
              rows={3}
              aria-label={t(msg("Space description"))}
              placeholder={t(
                msg(
                  "What is this Space for? Its Chief of Staff agent uses this as context."
                )
              )}
              onInput={(event) => setDescription(event.currentTarget.value)}
            />
          </label>

          <DialogFooter class="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={createSpace.isPending}
              onClick={close}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              disabled={!name().trim() || createSpace.isPending}
            >
              <Show when={createSpace.isPending} fallback={<T>Create Space</T>}>
                <T>Creating…</T>
              </Show>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
