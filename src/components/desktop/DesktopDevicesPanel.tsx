import type { JSX } from "@solidjs/web"
import { createSignal, For, onSettled, Show } from "solid-js"
import { FLAG_LOCAL_COMPUTERS } from "@/api/features"
import { verifyDeviceCode } from "@/api/mcpKeys"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { SettingsGroup } from "@/components/shell/SettingsPrimitives"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useFeature } from "@/hooks/useFeatures"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  desktopIdentity,
  DesktopIdentityError,
  unwrapIdentity,
} from "@/lib/desktopIdentity"
import type {
  DesktopDeviceEnrollmentStart,
  DesktopDeviceKeyStatus,
  DesktopDeviceStatus,
  DesktopIdentityStatus,
  DesktopRemoteStatus,
  DesktopTailnetNetwork,
} from "@/types/desktop"

const TAILNET_CONSENT = "publish-this-computer-on-my-tailnet"

/**
 * This computer's identity and other machines: linking it to the signed-in
 * Ditto account, the Ditto device network, Remote Control and direct tailnet
 * pairing. Every value shown comes from the desktop shell's status, which
 * never carries a key or token.
 */
export default function DesktopDevicesPanel() {
  const t = useT()
  const confirm = useConfirmationDialog()
  const localComputersEnabled = useFeature(FLAG_LOCAL_COMPUTERS)
  const api = desktopIdentity()
  const [status, setStatus] = createSignal<DesktopIdentityStatus>()
  const [devices, setDevices] = createSignal<DesktopDeviceStatus>()
  const [deviceKey, setDeviceKey] = createSignal<DesktopDeviceKeyStatus>()
  const [pendingEnrollment, setPendingEnrollment] =
    createSignal<DesktopDeviceEnrollmentStart["enrollment"]>()
  const [remote, setRemote] = createSignal<DesktopRemoteStatus>()
  const [network, setNetwork] = createSignal<DesktopTailnetNetwork>()
  const [pairCode, setPairCode] = createSignal<string>()
  const [claimCode, setClaimCode] = createSignal("")
  const [pairingLink, setPairingLink] = createSignal<string>()
  const [pasteLink, setPasteLink] = createSignal("")
  const [remoteEngine, setRemoteEngine] = createSignal("claude")
  const [busy, setBusy] = createSignal<string | null>(null)
  const [problem, setProblem] = createSignal<string>()
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let enrollPollTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const fallbackProblem = () =>
    t(msg("Check this computer's connection and try again."))
  const run = async <T,>(name: string, work: () => Promise<T>) => {
    setBusy(name)
    setProblem(undefined)
    try {
      return await work()
    } catch (error) {
      // Only refusals authored by the desktop layer carry user-safe copy.
      setProblem(
        error instanceof DesktopIdentityError &&
          error.code === "refused" &&
          error.userMessage
          ? error.userMessage
          : fallbackProblem()
      )
      return undefined
    } finally {
      setBusy(null)
    }
  }

  const refresh = async () => {
    if (!api) return
    const [next, deviceStatus, remoteStatus, keyStatus] =
      await Promise.allSettled([
        unwrapIdentity(api.status()),
        unwrapIdentity(api.devicesStatus()),
        unwrapIdentity(api.remoteStatus()),
        api.deviceKeyStatus
          ? unwrapIdentity(api.deviceKeyStatus())
          : Promise.resolve(undefined),
      ])
    if (next.status === "fulfilled") setStatus(next.value)
    if (deviceStatus.status === "fulfilled") setDevices(deviceStatus.value)
    if (remoteStatus.status === "fulfilled") setRemote(remoteStatus.value)
    if (keyStatus.status === "fulfilled" && keyStatus.value)
      setDeviceKey(keyStatus.value)
    const tailnet = await unwrapIdentity(api.tailnetStatus()).catch(
      () => undefined
    )
    setNetwork(tailnet)
  }

  onSettled(() => {
    if (!api) return
    void refresh()
    const removeListener = api.onEvent((event) => {
      if (event.type === "status") setStatus(event.status)
      else if (event.type === "devices") setDevices(event.status)
      else if (event.type === "remote") setRemote(event.status)
    })
    return () => {
      disposed = true
      removeListener()
      clearTimeout(pollTimer)
      clearTimeout(enrollPollTimer)
      setPendingEnrollment(undefined)
    }
  })

  const pollEnrollment = (enrollmentId: string, failedAttempts = 0) => {
    clearTimeout(enrollPollTimer)
    if (disposed) return
    enrollPollTimer = setTimeout(async () => {
      if (disposed || !api?.pollDeviceEnrollment) return
      const res = await unwrapIdentity(
        api.pollDeviceEnrollment(enrollmentId)
      ).catch((error: unknown) => {
        if (error instanceof DesktopIdentityError && error.code === "refused") {
          setPendingEnrollment(undefined)
          setProblem(error.userMessage || fallbackProblem())
          void refresh()
        }
        return null
      })
      if (disposed || pendingEnrollment()?.id !== enrollmentId) return
      const st = res?.enrollment?.status
      if (st === "pending") {
        pollEnrollment(enrollmentId, 0)
      } else if (!st && failedAttempts < 20) {
        pollEnrollment(enrollmentId, failedAttempts + 1)
      } else {
        setPendingEnrollment(undefined)
        if (st === "denied")
          setProblem(t(msg("Enrollment request was denied.")))
        else if (st === "expired")
          setProblem(t(msg("Enrollment code expired. Try again.")))
        else if (!st)
          setProblem(t(msg("Couldn't check enrollment status. Try again.")))
        void refresh()
      }
    }, 3000)
  }

  const startDeviceEnrollment = () =>
    run("enroll-device", async () => {
      if (!api?.startDeviceEnrollment) return
      const res = await unwrapIdentity(api.startDeviceEnrollment())
      if (res.status === "already_enrolled") {
        setPendingEnrollment(undefined)
        await refresh()
        return
      }
      if (res.enrollment) {
        setPendingEnrollment(res.enrollment)
        pollEnrollment(res.enrollment.id)
      }
      await refresh()
    })

  const poll = (intervalSeconds: number) => {
    clearTimeout(pollTimer)
    pollTimer = setTimeout(async () => {
      if (!api) return
      const result = await unwrapIdentity(api.pollLink()).catch(() => null)
      const link = status()?.link
      const interval = Math.max(link?.intervalSeconds ?? 0, intervalSeconds)
      // RFC 8628: each slow_down adds five seconds to the polling interval.
      if (result?.kind === "pending") poll(interval)
      else if (result?.kind === "slow-down") poll(interval + 5)
      else void refresh()
    }, intervalSeconds * 1000)
  }

  const link = () =>
    run("link", async () => {
      if (!api) return
      const next = await unwrapIdentity(api.startLink())
      setStatus(next)
      if (!next.link) return
      // Approve as the account signed in to this window, which is the account
      // the shell will store the key under.
      const approved = await verifyDeviceCode(next.link.userCode)
      if (approved.err || !approved.ok) {
        setStatus(await unwrapIdentity(api.cancelLink()))
        throw new Error("approval failed")
      }
      poll(next.link.intervalSeconds)
    })

  const unlink = async () => {
    const uidStatus = status()
    if (!api || !uidStatus?.linked) return
    const ok = await confirm.requestConfirmation({
      title: t(msg("Unlink this computer?")),
      content: (
        <T>
          This computer forgets its Ditto device key and its pairings, and stops
          Remote Control and the device network. You stay signed in.
        </T>
      ),
      confirmLabel: t(msg("Unlink")),
      variant: "destructive",
    })
    if (!ok) return
    await run("unlink", async () => {
      setPairCode(undefined)
      setPairingLink(undefined)
      setStatus(await unwrapIdentity(api.unlink()))
      await refresh()
    })
  }

  const enrollTailnet = async () => {
    if (!api) return
    const ok = await confirm.requestConfirmation({
      title: t(msg("Share this computer on your tailnet?")),
      content: (
        <T>
          Tailscale will publish a private Ditto endpoint for this computer to
          the other devices on your tailnet. Only computers you pair with a
          one-time link can use it. You can stop sharing at any time.
        </T>
      ),
      confirmLabel: t(msg("Share on tailnet")),
    })
    if (!ok) return
    await run("tailnet", async () => {
      setStatus(await unwrapIdentity(api.enrollTailnet(TAILNET_CONSENT)))
      await refresh()
    })
  }

  const section = (title: string, body: JSX.Element) => (
    <section class="space-y-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h4 class="text-sm font-semibold">{title}</h4>
      {body}
    </section>
  )

  return (
    <Show when={api}>
      <SettingsGroup
        title={t(msg("This computer and your other devices"))}
        description={t(
          msg(
            "Link this computer to your Ditto account to pair it with your other computers, control it remotely and Teleport projects."
          )
        )}
      >
        <div class="space-y-4" data-testid="desktop-devices-panel">
          {section(
            t(msg("Ditto account link")),
            <Show
              when={status()?.linked}
              fallback={
                <div class="space-y-2">
                  <p class="text-sm text-muted-foreground">
                    <T>This computer is not linked yet.</T>
                  </p>
                  <Show when={status()?.link}>
                    {(pending) => (
                      <p class="text-sm" role="status">
                        <T>Waiting for approval of code</T>{" "}
                        <code class="font-mono">{pending().userCode}</code>
                      </p>
                    )}
                  </Show>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      disabled={
                        Boolean(busy()) || status()?.account !== "signed-in"
                      }
                      onClick={() => void link()}
                    >
                      <T>Link this computer</T>
                    </Button>
                    <Show when={status()?.link}>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void run("browser", () =>
                            unwrapIdentity(api!.openLinkInBrowser())
                          )
                        }
                      >
                        <T>Approve in browser instead</T>
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void run("cancel", async () => {
                            clearTimeout(pollTimer)
                            setStatus(await unwrapIdentity(api!.cancelLink()))
                          })
                        }
                      >
                        <T>Cancel</T>
                      </Button>
                    </Show>
                  </div>
                </div>
              }
            >
              <div class="flex flex-wrap items-center gap-3">
                <span class="text-sm" data-testid="desktop-linked">
                  <T>Linked to the Ditto account signed in here.</T>
                </span>
                <Button
                  variant="outline"
                  disabled={Boolean(busy())}
                  onClick={() => void unlink()}
                >
                  <T>Unlink</T>
                </Button>
              </div>
            </Show>
          )}

          <Show when={status()?.linked}>
            <Show
              when={
                localComputersEnabled() && Boolean(api?.startDeviceEnrollment)
              }
            >
              {section(
                t(msg("Local computer identity")),
                <div
                  class="space-y-2"
                  data-testid="desktop-local-computer-enrollment"
                >
                  <Show when={devices()?.revoked}>
                    <p
                      role="alert"
                      class="text-sm font-medium text-destructive"
                    >
                      <T>
                        This computer was revoked. Enroll again to generate a
                        new device key.
                      </T>
                    </p>
                  </Show>
                  <Show
                    when={deviceKey()?.hasKey}
                    fallback={
                      <p class="text-sm text-muted-foreground">
                        <T>
                          Enroll this computer with a per-device key and approve
                          it from Ditto on your phone or web.
                        </T>
                      </p>
                    }
                  >
                    <p class="text-sm text-muted-foreground">
                      {deviceKey()?.storage === "secure_enclave"
                        ? t(msg("Hardware key (Secure Enclave P-256)"))
                        : t(msg("Keychain key (Ed25519)"))}
                      {deviceKey()?.fingerprint
                        ? ` · ${deviceKey()!
                            .fingerprint!.replace(/^sha256:/, "")
                            .slice(0, 12)}…`
                        : ""}
                    </p>
                  </Show>
                  <Show when={pendingEnrollment()}>
                    {(pending) => (
                      <div
                        class="space-y-1 rounded-md border border-border bg-muted/30 p-2.5 text-sm"
                        role="status"
                      >
                        <p>
                          <T>
                            Approve this computer in Ditto Settings › On this
                            computer on your phone or web, or enter code:
                          </T>{" "}
                          <code class="font-mono text-base font-semibold">
                            {pending().code}
                          </code>
                        </p>
                      </div>
                    )}
                  </Show>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={Boolean(busy())}
                      onClick={() => void startDeviceEnrollment()}
                    >
                      {deviceKey()?.hasKey && !devices()?.revoked ? (
                        <T>Check enrollment</T>
                      ) : (
                        <T>Enroll this computer</T>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </Show>

            {section(
              t(msg("Ditto device network")),
              <div class="space-y-2">
                <p class="text-sm text-muted-foreground" role="status">
                  {devices()?.detail ?? ""}
                </p>
                <div class="flex flex-wrap gap-2">
                  <Show
                    when={status()?.deviceNetworkEnabled}
                    fallback={
                      <Button
                        disabled={Boolean(busy())}
                        onClick={() =>
                          void run("devices", async () => {
                            setDevices(
                              await unwrapIdentity(api!.startDevices())
                            )
                          })
                        }
                      >
                        <T>Connect this computer</T>
                      </Button>
                    }
                  >
                    <Button
                      variant="outline"
                      disabled={Boolean(busy())}
                      onClick={() =>
                        void run("devices", async () => {
                          setDevices(await unwrapIdentity(api!.stopDevices()))
                        })
                      }
                    >
                      <T>Disconnect</T>
                    </Button>
                    <Button
                      variant="outline"
                      disabled={Boolean(busy()) || !devices()?.online}
                      onClick={() =>
                        void run("pair-code", async () => {
                          const result = await unwrapIdentity(
                            api!.devicePairCode()
                          )
                          setPairCode(result.code)
                        })
                      }
                    >
                      <T>Show pairing code</T>
                    </Button>
                  </Show>
                </div>
                <Show when={pairCode()}>
                  <p class="text-sm">
                    <T>Enter this code on your other computer:</T>{" "}
                    <code class="font-mono text-base">{pairCode()}</code>
                  </p>
                </Show>
                <Show when={devices()?.online}>
                  <form
                    class="flex flex-wrap gap-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void run("claim", async () => {
                        await unwrapIdentity(api!.claimDevice(claimCode()))
                        setClaimCode("")
                        await refresh()
                      })
                    }}
                  >
                    <Input
                      aria-label={t(msg("Pairing code from another computer"))}
                      inputmode="numeric"
                      maxlength={6}
                      value={claimCode()}
                      onInput={(event) =>
                        setClaimCode(event.currentTarget.value)
                      }
                      class="w-40"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      disabled={!/^\d{6}$/.test(claimCode())}
                    >
                      <T>Pair</T>
                    </Button>
                  </form>
                </Show>
              </div>
            )}

            {section(
              t(msg("Remote Control")),
              <div class="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t(msg("Coding engine for Remote Control"))}
                  class="rounded-md border border-input bg-background p-2 text-foreground"
                  value={remoteEngine()}
                  onChange={(event) =>
                    setRemoteEngine(event.currentTarget.value)
                  }
                  disabled={remote()?.running}
                >
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex</option>
                  <option value="grok">Grok</option>
                </select>
                <Show
                  when={remote()?.running}
                  fallback={
                    <Button
                      disabled={
                        Boolean(busy()) || remote()?.available === false
                      }
                      onClick={() =>
                        void run("remote", async () => {
                          setRemote(
                            await unwrapIdentity(
                              api!.startRemote(remoteEngine())
                            )
                          )
                        })
                      }
                    >
                      <T>Start Remote Control</T>
                    </Button>
                  }
                >
                  <Button
                    variant="outline"
                    onClick={() =>
                      void run("remote", async () => {
                        setRemote(await unwrapIdentity(api!.stopRemote()))
                      })
                    }
                  >
                    <T>Stop</T>
                  </Button>
                </Show>
                <span class="text-sm text-muted-foreground" role="status">
                  {remote()?.detail ?? ""}
                </span>
              </div>
            )}

            {section(
              t(msg("Private tailnet")),
              <div class="space-y-2">
                <p class="text-sm text-muted-foreground">
                  <Show
                    when={network()?.magicDnsName}
                    fallback={<T>Tailscale is not connected here.</T>}
                  >
                    <T>Tailscale is connected as</T>{" "}
                    <code class="font-mono">{network()?.magicDnsName}</code>
                  </Show>
                </p>
                <div class="flex flex-wrap gap-2">
                  <Show
                    when={status()?.tailnet.enrolled}
                    fallback={
                      <Button
                        variant="outline"
                        disabled={Boolean(busy()) || !network()?.magicDnsName}
                        onClick={() => void enrollTailnet()}
                      >
                        <T>Share this computer on my tailnet</T>
                      </Button>
                    }
                  >
                    <Button
                      variant="outline"
                      disabled={Boolean(busy())}
                      onClick={() =>
                        void run("tailnet-link", async () => {
                          const result = await unwrapIdentity(
                            api!.tailnetPairingLink()
                          )
                          setPairingLink(result.pairingUrl)
                        })
                      }
                    >
                      <T>Make a pairing link</T>
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={Boolean(busy())}
                      onClick={() =>
                        void run("tailnet", async () => {
                          setPairingLink(undefined)
                          setStatus(
                            await unwrapIdentity(api!.disenrollTailnet())
                          )
                        })
                      }
                    >
                      <T>Stop sharing</T>
                    </Button>
                  </Show>
                </div>
                <Show when={pairingLink()}>
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-sm">
                      <T>
                        Copy this one-time link to your other computer. It
                        expires in ten minutes.
                      </T>
                    </span>
                    <Button
                      variant="outline"
                      onClick={() =>
                        void copyTextToClipboard(pairingLink()!).then(
                          (copied) => {
                            if (copied) setPairingLink(undefined)
                            else
                              setProblem(
                                t(
                                  msg(
                                    "Couldn't copy the link. Select it and copy it yourself."
                                  )
                                )
                              )
                          }
                        )
                      }
                    >
                      <T>Copy link</T>
                    </Button>
                  </div>
                </Show>
                <form
                  class="flex flex-wrap gap-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run("tailnet-pair", async () => {
                      setStatus(
                        await unwrapIdentity(api!.pairTailnet(pasteLink()))
                      )
                      setPasteLink("")
                    })
                  }}
                >
                  <Input
                    aria-label={t(msg("Pairing link from another computer"))}
                    value={pasteLink()}
                    onInput={(event) => setPasteLink(event.currentTarget.value)}
                    class="min-w-0 flex-1"
                    autocomplete="off"
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={!pasteLink().trim() || Boolean(busy())}
                  >
                    <T>Pair over tailnet</T>
                  </Button>
                </form>
                <For each={status()?.tailnet.peers ?? []}>
                  {(peer) => (
                    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                      <span class="text-sm">{peer.label}</span>
                      <div class="flex gap-2">
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void run("reconnect", async () => {
                              const result = await unwrapIdentity(
                                api!.reconnectTailnet(peer.id)
                              )
                              if (!result.online)
                                setProblem(
                                  t(
                                    msg(
                                      "That computer is offline or not sharing on your tailnet."
                                    )
                                  )
                                )
                            })
                          }
                        >
                          <T>Reconnect</T>
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void run("unpair", async () => {
                              setStatus(
                                await unwrapIdentity(
                                  api!.unpairTailnet(peer.id)
                                )
                              )
                            })
                          }
                        >
                          <T>Forget</T>
                        </Button>
                      </div>
                    </div>
                  )}
                </For>
                <For each={status()?.tailnet.grants ?? []}>
                  {(grant) => (
                    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                      <span class="text-sm">
                        <T>Can reach this computer:</T> {grant.label}
                      </span>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void run("revoke", async () => {
                            setStatus(
                              await unwrapIdentity(api!.revokeTailnet(grant.id))
                            )
                          })
                        }
                      >
                        <T>Remove access</T>
                      </Button>
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>

          <Show when={problem()}>
            <p role="alert" class="text-sm text-muted-foreground">
              {problem()}
            </p>
          </Show>
        </div>
      </SettingsGroup>
    </Show>
  )
}
