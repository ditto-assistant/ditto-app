import { useQueryClient } from "@tanstack/solid-query"
import { Pause, Play, ShieldAlert } from "lucide-solid"
import {
  createSignal,
  createUniqueId,
  For,
  lazy,
  Loading,
  Show,
} from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import {
  approveHostEnrollment,
  approveHostEnrollmentByCode,
  denyHostEnrollment,
  type Host,
  type HostEnrollment,
  HostEnrollmentListSchema,
  HostListSchema,
  type HostPresence,
  revokeHost,
  updateHostSettings,
} from "@/api/sessionControl"
import { Check, Edit3, MoreHorizontal, X } from "@/components/shell/AppIcons"
import SettingsDrawer from "@/components/shell/SettingsDrawer"
import {
  SettingsActionRow,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"

const LiveView = lazy(async () => ({
  default: (await import("@/components/computers/LocalComputerLiveView"))
    .LocalComputerLiveView,
}))

const HOSTS_QUERY_KEY = "localComputersHosts"
const ENROLLMENTS_QUERY_KEY = "localComputersEnrollments"

function shortFingerprint(fp: string | undefined): string {
  if (!fp) return ""
  const clean = fp.replace(/^sha256:/, "")
  if (clean.length <= 16) return fp
  return `${clean.slice(0, 8)}…${clean.slice(-8)}`
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

function effectivePresence(host: Host): HostPresence {
  if (host.revoked) return "revoked"
  if (host.presence) return host.presence
  return host.online ? "online" : "offline"
}

function presenceBadgeVariant(
  presence: HostPresence
): "success" | "destructive" | "secondary" | "outline" {
  switch (presence) {
    case "online":
      return "success"
    case "revoked":
      return "destructive"
    case "idle":
    case "locked":
    case "asleep":
      return "secondary"
    default:
      return "outline"
  }
}

/** The code without separators, so a pasted "123 456" or "123-456" works. */
function compactCode(value: string): string {
  return value.replace(/[\s-]/g, "")
}

function isCompleteCode(code: string): boolean {
  return /^\d{6}$/.test(code)
}

/** True once more typing can't turn the code into a valid one. */
function isImpossibleCode(code: string): boolean {
  return !/^\d{0,6}$/.test(code)
}

function platformLabel(host: Host): string {
  const platform = host.platform ?? ""
  if (platform.startsWith("darwin")) return "macOS"
  if (platform.startsWith("win32")) return "Windows"
  if (platform.startsWith("linux")) return "Linux"
  return platform || host.kind
}

/**
 * Offline and never enrolled, or revoked: names left behind by a rename, a
 * reinstall or an old CLI. They stay revocable, folded under the computers in
 * use.
 */
function isInactive(host: Host): boolean {
  return (
    host.revoked === true ||
    (!host.enrolled && effectivePresence(host) === "offline")
  )
}

function useHosts() {
  return useDittoQuery({
    queryKey: HOSTS_QUERY_KEY,
    url: "/api/v5/hosts",
    schema: HostListSchema,
    staleTime: 15_000,
  })
}

function useEnrollments() {
  return useDittoQuery({
    queryKey: ENROLLMENTS_QUERY_KEY,
    url: "/api/v5/hosts/enrollments",
    schema: HostEnrollmentListSchema,
    staleTime: 10_000,
  })
}

/**
 * The account's Ditto Desktop computers on the page itself, for web and
 * mobile, where they are all this Settings page holds (DITTO-3254). Strictly
 * gated behind `local_computers`, failing closed while unresolved.
 */
export function LocalComputersSection() {
  const t = useT()
  const enabled = useFeature(FLAG_LOCAL_COMPUTERS)
  return (
    <Show when={enabled()}>
      <SettingsGroup title={t(msg("Your computers"))}>
        <div class="pt-4">
          <LocalComputersPanel />
        </div>
      </SettingsGroup>
    </Show>
  )
}

/** One Settings row with the count, opening the same list in a drawer. */
export function LocalComputersRow() {
  const enabled = useFeature(FLAG_LOCAL_COMPUTERS)
  return (
    <Show when={enabled()}>
      <LocalComputersRowContent />
    </Show>
  )
}

function LocalComputersRowContent() {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const hostsQuery = useHosts()
  const enrollmentsQuery = useEnrollments()

  const summary = () => {
    const hosts = queryData(hostsQuery)?.hosts
    const waiting = (queryData(enrollmentsQuery)?.enrollments ?? []).filter(
      (enrollment) => enrollment.status === "pending"
    ).length
    const parts: string[] = []
    if (waiting > 0)
      parts.push(t(msg("{{count}} waiting for approval"), { count: waiting }))
    if (hosts) {
      const active = hosts.filter((host) => !isInactive(host))
      const online = active.filter(
        (host) => effectivePresence(host) !== "offline"
      ).length
      parts.push(
        active.length === 0
          ? t(msg("None enrolled yet"))
          : t(msg("{{online}} of {{count}} online"), {
              online,
              count: active.length,
            })
      )
      const inactive = hosts.length - active.length
      if (inactive > 0)
        parts.push(t(msg("{{count}} inactive"), { count: inactive }))
    } else if (hostsQuery.isError) {
      parts.push(t(msg("Couldn't load your computers")))
    }
    if (enrollmentsQuery.isError)
      parts.push(t(msg("Couldn't load pending approvals. Try again later.")))
    return parts.join(" · ") || t(msg("Loading your computers…"))
  }

  return (
    <>
      <SettingsActionRow
        title={t(msg("Your computers"))}
        description={summary()}
        ariaLabel={t(msg("Your computers"))}
        ariaHaspopup="dialog"
        openTestId="local-computer-open-computers"
        trailing="chevron"
        onActivate={() => setOpen(true)}
      />
      <SettingsDrawer
        open={open()}
        onOpenChange={setOpen}
        title={t(msg("Your computers"))}
        description={t(
          msg(
            "View, pause or revoke the computers on this account, and approve new ones."
          )
        )}
      >
        <LocalComputersPanel />
      </SettingsDrawer>
    </>
  )
}

function LocalComputersPanel() {
  const t = useT()
  const confirm = useConfirmationDialog()
  const queryClient = useQueryClient()

  const hostsQuery = useHosts()
  const enrollmentsQuery = useEnrollments()

  const [viewingId, setViewingId] = createSignal<string>()
  const [busyId, setBusyId] = createSignal<string | null>(null)
  const [fallbackCode, setFallbackCode] = createSignal("")
  const codeInputId = createUniqueId()
  const codeHintId = `${codeInputId}-hint`
  const codeErrorId = `${codeInputId}-error`
  const codeInvalid = () => isImpossibleCode(compactCode(fallbackCode()))
  const [editingHostId, setEditingHostId] = createSignal<string | null>(null)
  const [editingName, setEditingName] = createSignal("")

  const hosts = () => queryData(hostsQuery)?.hosts ?? []
  const activeHosts = () => hosts().filter((host) => !isInactive(host))
  const inactiveHosts = () => hosts().filter(isInactive)
  const canView = (host: Host) =>
    host.enrolled &&
    host.computerEnabled &&
    !host.revoked &&
    host.platform === "darwin"
  const viewing = () =>
    hosts().find((host) => host.id === viewingId() && canView(host))
  const enrollments = () => queryData(enrollmentsQuery)?.enrollments ?? []

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [HOSTS_QUERY_KEY] }),
      queryClient.invalidateQueries({ queryKey: [ENROLLMENTS_QUERY_KEY] }),
    ])
  }

  const presenceLabel = (presence: HostPresence) => {
    switch (presence) {
      case "online":
        return t(msg("Online"))
      case "idle":
        return t(msg("Idle"))
      case "asleep":
        return t(msg("Asleep"))
      case "locked":
        return t(msg("Locked"))
      case "revoked":
        return t(msg("Revoked"))
      default:
        return t(msg("Offline"))
    }
  }

  const handleApprove = async (enrollment: HostEnrollment) => {
    if (busyId()) return
    const id = enrollment.id
    setBusyId(id)
    try {
      await approveHostEnrollment(id)
      toast.success(t(msg("Computer approved.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't approve this computer")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  const handleDeny = async (enrollment: HostEnrollment) => {
    if (busyId()) return
    const id = enrollment.id
    setBusyId(id)
    try {
      await denyHostEnrollment(id)
      toast.success(t(msg("Enrollment request denied.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't deny the enrollment request")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  const handleApproveCode = async (event: Event) => {
    event.preventDefault()
    const code = compactCode(fallbackCode())
    if (!isCompleteCode(code) || busyId()) return
    setBusyId("code")
    try {
      await approveHostEnrollmentByCode(code)
      setFallbackCode("")
      toast.success(t(msg("Computer approved.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't approve that code")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  const startRename = (host: Host) => {
    setEditingHostId(host.id)
    setEditingName(host.displayName || host.name)
  }

  const saveRename = async (hostId: string) => {
    const nextName = editingName().trim()
    if (!nextName || busyId()) return
    setBusyId(hostId)
    try {
      await updateHostSettings(hostId, { displayName: nextName })
      setEditingHostId(null)
      toast.success(t(msg("Computer renamed.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't rename this computer")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  const handleToggleEnabled = async (host: Host) => {
    if (busyId() || host.revoked) return
    const hostId = host.id
    const nextEnabled = !host.computerEnabled
    setBusyId(hostId)
    try {
      await updateHostSettings(hostId, { computerEnabled: nextEnabled })
      toast.success(
        nextEnabled ? t(msg("Computer enabled.")) : t(msg("Computer paused."))
      )
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't update computer settings")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  const handleRevoke = async (host: Host) => {
    if (busyId() || host.revoked) return
    const hostId = host.id
    const label = host.displayName || host.name
    const ok = await confirm.requestConfirmation({
      title: t(msg("Revoke {{name}}?"), { name: label }),
      content: () => (
        <T>
          This computer is disconnected immediately if online, refused if
          offline, and its device key is permanently invalidated. You will need
          to enroll it again from Ditto Desktop to reconnect.
        </T>
      ),
      confirmLabel: t(msg("Revoke computer")),
      variant: "destructive",
    })
    if (!ok) return
    setBusyId(hostId)
    try {
      await revokeHost(hostId, "Revoked from Settings")
      toast.success(t(msg("Computer revoked.")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't revoke this computer")),
        where: "Settings › On this computer › Local computers",
      })
    } finally {
      setBusyId(null)
      await refresh()
    }
  }

  let renameInput: HTMLInputElement | undefined

  const hostRow = (host: Host) => {
    const name = () => host.displayName || host.name
    const presence = () => effectivePresence(host)
    return (
      <div
        class="flex flex-wrap items-center justify-between gap-3 py-3"
        data-testid={`local-computer-row-${host.id}`}
      >
        <div class="min-w-0 flex-1 basis-48 space-y-1">
          <Show
            when={editingHostId() === host.id}
            fallback={
              <div class="flex flex-wrap items-center gap-2">
                <span class="min-w-0 break-words text-sm font-medium">
                  {name()}
                </span>
                <Show when={presence() !== "offline"}>
                  <Badge variant={presenceBadgeVariant(presence())}>
                    {presenceLabel(presence())}
                  </Badge>
                </Show>
              </div>
            }
          >
            <form
              class="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void saveRename(host.id)
              }}
            >
              <Input
                ref={(element) => {
                  renameInput = element
                }}
                aria-label={t(msg("Computer name"))}
                value={editingName()}
                maxlength={120}
                onInput={(event) => setEditingName(event.currentTarget.value)}
                class="h-8 w-52"
              />
              <Button
                type="submit"
                size="sm"
                disabled={busyId() !== null || !editingName().trim()}
              >
                <T>Save</T>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingHostId(null)}
              >
                <T>Cancel</T>
              </Button>
            </form>
          </Show>
          <p class="text-xs text-muted-foreground">
            {platformLabel(host)}
            <Show when={host.lastSeenAt}>
              {` · ${t(msg("Last seen"))} ${formatTimestamp(host.lastSeenAt)}`}
            </Show>
            <Show when={host.revoked && host.revokedAt}>
              {` · ${t(msg("Revoked"))} ${formatTimestamp(host.revokedAt)}`}
            </Show>
          </p>
          <Show when={host.enrolled || host.keyFingerprint}>
            <p class="text-xs text-muted-foreground">
              {host.keyAlg?.toUpperCase() || "KEY"}{" "}
              <span class="font-mono">
                {shortFingerprint(host.keyFingerprint)}
              </span>
            </p>
          </Show>
        </div>

        <Show when={!host.revoked}>
          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={canView(host)}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyId() !== null}
                aria-label={t(msg("View {{name}} live"), { name: name() })}
                onClick={() => setViewingId(host.id)}
              >
                <T>View live</T>
              </Button>
            </Show>
            <Show when={isInactive(host)}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyId() !== null}
                aria-label={t(msg("Revoke {{name}}"), { name: name() })}
                onClick={() => void handleRevoke(host)}
              >
                <T>Revoke</T>
              </Button>
            </Show>
            <DropdownMenu placement="bottom-end">
              <DropdownMenuTrigger
                class="inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 pointer-coarse:size-11"
                disabled={busyId() !== null}
                aria-label={t(msg("More actions for {{name}}"), {
                  name: name(),
                })}
              >
                <MoreHorizontal class="h-4 w-4" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                onCloseAutoFocus={(event) => {
                  if (editingHostId() !== host.id) return
                  // Rename: go to the name field, not back to the menu button.
                  event.preventDefault()
                  renameInput?.focus()
                }}
              >
                <DropdownMenuItem onSelect={() => startRename(host)}>
                  <Edit3 />
                  <T>Rename</T>
                </DropdownMenuItem>
                <Show when={host.enrolled}>
                  <DropdownMenuItem
                    onSelect={() => void handleToggleEnabled(host)}
                  >
                    <Show when={host.computerEnabled} fallback={<Play />}>
                      <Pause />
                    </Show>
                    {host.computerEnabled ? <T>Pause</T> : <T>Resume</T>}
                  </DropdownMenuItem>
                </Show>
                <Show when={!isInactive(host)}>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => void handleRevoke(host)}
                  >
                    <ShieldAlert />
                    <T>Revoke</T>
                  </DropdownMenuItem>
                </Show>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Show>
      </div>
    )
  }

  return (
    <div class="space-y-6" data-testid="local-computers-section">
      <Show
        when={enrollments().some(
          (enrollment) => enrollment.status === "pending"
        )}
        fallback={
          <Show when={enrollmentsQuery.isError}>
            <p class="text-sm text-destructive" role="alert">
              <T>Couldn't load pending approvals. Try again later.</T>
            </p>
          </Show>
        }
      >
        <div
          class="space-y-2 rounded-md border border-border bg-muted/30 p-3"
          data-testid="pending-enrollments-list"
        >
          <p class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <T>Pending approvals</T>
          </p>
          <For
            each={enrollments().filter(
              (enrollment) => enrollment.status === "pending"
            )}
          >
            {(enrollment) => (
              <div class="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-2 first:border-t-0 first:pt-0">
                <div class="min-w-0 space-y-0.5">
                  <p class="text-sm font-medium">{enrollment.deviceName}</p>
                  <p class="text-xs text-muted-foreground">
                    {enrollment.platform}
                    {enrollment.approxLocation
                      ? ` · ${enrollment.approxLocation}`
                      : ""}
                    {enrollment.requestedAt
                      ? ` · ${formatTimestamp(enrollment.requestedAt)}`
                      : ""}
                  </p>
                  <p class="font-mono text-xs text-muted-foreground">
                    {enrollment.keyAlg.toUpperCase()} ·{" "}
                    {shortFingerprint(enrollment.keyFingerprint)}
                  </p>
                </div>
                <div class="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId() !== null}
                    onClick={() => void handleApprove(enrollment)}
                  >
                    <Check class="h-3.5 w-3.5" />
                    <T>Approve</T>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busyId() !== null}
                    onClick={() => void handleDeny(enrollment)}
                  >
                    <X class="h-3.5 w-3.5" />
                    <T>Deny</T>
                  </Button>
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={hosts().length > 0}
        fallback={
          <p class="text-sm text-muted-foreground">
            <Show
              when={!hostsQuery.isPending}
              fallback={<T>Loading your computers…</T>}
            >
              <Show
                when={hostsQuery.isError}
                fallback={<T>No computers enrolled yet.</T>}
              >
                <T>Couldn't load your computers. Try again later.</T>
              </Show>
            </Show>
          </p>
        }
      >
        <div class="space-y-4">
          <Show when={activeHosts().length > 0}>
            <div class="divide-y divide-border border-y border-border">
              <For each={activeHosts()}>{(host) => hostRow(host)}</For>
            </div>
          </Show>
          <Show when={inactiveHosts().length > 0}>
            <details open={activeHosts().length === 0}>
              <summary class="cursor-pointer py-1 text-sm font-medium">
                {t(msg("Inactive computers ({{count}})"), {
                  count: inactiveHosts().length,
                })}
              </summary>
              <p class="text-xs text-muted-foreground">
                <T>
                  Offline and never enrolled, or already revoked. Revoke the
                  ones you no longer use.
                </T>
              </p>
              <div class="mt-2 divide-y divide-border border-y border-border">
                <For each={inactiveHosts()}>{(host) => hostRow(host)}</For>
              </div>
            </details>
          </Show>
        </div>
      </Show>
      <form
        class="space-y-1.5"
        onSubmit={(event) => void handleApproveCode(event)}
      >
        <Label for={codeInputId}>
          <T>Approval code</T>
        </Label>
        <p id={codeHintId} class="text-xs text-muted-foreground">
          <T>
            On the Mac you're adding, choose Enroll this computer in Ditto
            Desktop, then enter the 6-digit code it shows.
          </T>
        </p>
        <div class="flex flex-wrap items-center gap-2">
          <Input
            id={codeInputId}
            inputmode="numeric"
            autocomplete="off"
            value={fallbackCode()}
            onInput={(event) => setFallbackCode(event.currentTarget.value)}
            aria-invalid={codeInvalid() ? "true" : undefined}
            aria-describedby={
              codeInvalid() ? `${codeHintId} ${codeErrorId}` : codeHintId
            }
            class="h-9 w-56 font-mono"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={
              busyId() !== null || !isCompleteCode(compactCode(fallbackCode()))
            }
          >
            <T>Approve code</T>
          </Button>
        </div>
        <Show when={codeInvalid()}>
          <p id={codeErrorId} class="text-xs text-destructive" role="alert">
            <T>Codes are exactly 6 digits, with no letters or symbols.</T>
          </p>
        </Show>
      </form>

      <Show when={viewing()}>
        {(host) => (
          <Dialog
            open={true}
            onOpenChange={(open) => {
              if (!open) setViewingId(undefined)
            }}
          >
            <DialogContent class="flex h-dvh w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-none">
              <DialogTitle class="truncate px-4 py-3 pr-14">
                {host().displayName || host().name}
              </DialogTitle>
              <Loading
                fallback={
                  <p class="p-4">
                    <T>Opening live view…</T>
                  </p>
                }
              >
                <LiveView
                  computerId={`host:${host().id}`}
                  computerName={host().displayName || host().name}
                />
              </Loading>
            </DialogContent>
          </Dialog>
        )}
      </Show>
    </div>
  )
}
