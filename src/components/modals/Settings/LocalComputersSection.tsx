import { useQueryClient } from "@tanstack/solid-query"
import { Laptop, ShieldAlert } from "lucide-solid"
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
import { Check, Edit3, X } from "@/components/shell/AppIcons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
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

/**
 * Settings › Account: enrolled Ditto Desktop computers, pending enrollment
 * approvals (with 6-digit fallback code), presence, rename, and instant
 * online/offline revocation (DITTO-3254). Strictly gated behind
 * `local_computers`, failing closed while unresolved.
 */
export function LocalComputersSection() {
  const enabled = useFeature(FLAG_LOCAL_COMPUTERS)
  return (
    <Show when={enabled()}>
      <LocalComputersCard />
    </Show>
  )
}

function LocalComputersCard() {
  const t = useT()
  const confirm = useConfirmationDialog()
  const queryClient = useQueryClient()

  const hostsQuery = useDittoQuery({
    queryKey: HOSTS_QUERY_KEY,
    url: "/api/v5/hosts",
    schema: HostListSchema,
    staleTime: 15_000,
  })
  const enrollmentsQuery = useDittoQuery({
    queryKey: ENROLLMENTS_QUERY_KEY,
    url: "/api/v5/hosts/enrollments",
    schema: HostEnrollmentListSchema,
    staleTime: 10_000,
  })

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

  return (
    <Card
      class="gap-4 rounded-lg border bg-card/80 shadow-sm"
      data-testid="local-computers-section"
    >
      <CardHeader class="pb-0">
        <CardTitle class="flex items-center gap-2 text-base">
          <Laptop class="h-4 w-4 text-muted-foreground" />
          <T>Local computers</T>
        </CardTitle>
      </CardHeader>
      <CardContent class="space-y-4">
        <p class="text-sm text-muted-foreground">
          <T>
            Computers enrolled with a per-device key on this account. Approve
            new Macs here or revoke a computer at any time, even while it is
            offline.
          </T>
        </p>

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
                busyId() !== null ||
                !isCompleteCode(compactCode(fallbackCode()))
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
          <div class="divide-y divide-border rounded-md border">
            <For each={hosts()}>
              {(host) => {
                const presence = () => effectivePresence(host)
                const isEditing = () => editingHostId() === host.id
                return (
                  <div
                    class="flex flex-wrap items-start justify-between gap-3 p-3"
                    data-testid={`local-computer-row-${host.id}`}
                  >
                    <div class="min-w-0 flex-1 basis-48 space-y-1">
                      <Show
                        when={isEditing()}
                        fallback={
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="text-sm font-medium">
                              {host.displayName || host.name}
                            </span>
                            <Badge variant={presenceBadgeVariant(presence())}>
                              {presenceLabel(presence())}
                            </Badge>
                            <Show when={host.enrolled}>
                              <Badge variant="outline">
                                {host.keyAlg?.toUpperCase() || "KEY"}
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
                            aria-label={t(msg("Computer name"))}
                            value={editingName()}
                            maxlength={120}
                            onInput={(event) =>
                              setEditingName(event.currentTarget.value)
                            }
                            class="h-8 w-52"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={
                              busyId() !== null || !editingName().trim()
                            }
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
                        {host.platform || host.kind}
                        <Show when={host.lastSeenAt}>
                          {` · ${t(msg("Last seen"))} ${formatTimestamp(host.lastSeenAt)}`}
                        </Show>
                        <Show when={host.revoked && host.revokedAt}>
                          {` · ${t(msg("Revoked"))} ${formatTimestamp(host.revokedAt)}`}
                        </Show>
                      </p>
                      <Show when={host.keyFingerprint}>
                        <p class="font-mono text-xs text-muted-foreground">
                          {shortFingerprint(host.keyFingerprint)}
                        </p>
                      </Show>
                    </div>

                    <Show when={!host.revoked}>
                      <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busyId() !== null}
                          onClick={() => startRename(host)}
                          aria-label={t(msg("Rename {{name}}"), {
                            name: host.displayName || host.name,
                          })}
                        >
                          <Edit3 class="h-3.5 w-3.5" />
                        </Button>
                        <Show when={canView(host)}>
                          <Button
                            type="button"
                            size="sm"
                            disabled={busyId() !== null}
                            aria-label={t(msg("View {{name}} live"), {
                              name: host.displayName || host.name,
                            })}
                            onClick={() => setViewingId(host.id)}
                          >
                            <T>View live</T>
                          </Button>
                        </Show>
                        <Show when={host.enrolled}>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyId() !== null}
                            onClick={() => void handleToggleEnabled(host)}
                          >
                            {host.computerEnabled ? (
                              <T>Pause</T>
                            ) : (
                              <T>Resume</T>
                            )}
                          </Button>
                        </Show>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          class="text-destructive hover:text-destructive"
                          disabled={busyId() !== null}
                          onClick={() => void handleRevoke(host)}
                        >
                          <ShieldAlert class="h-3.5 w-3.5" />
                          <T>Revoke</T>
                        </Button>
                      </div>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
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
      </CardContent>
    </Card>
  )
}
