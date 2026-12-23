import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { handleFromInput, handlePattern } from "@/api/handle"
import { toast } from "@/lib/toast"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { downloadBlob } from "@/lib/artifactDownloads"
import { isNativePlatform } from "@/lib/platform"
import { recoveryPdf, recoveryPng, recoveryQr } from "@/lib/vaultRecoveryKit"

// Only safe, bounded text can reach the filename or the printed header.
// Keep the suffix so plus-addressed accounts can be distinguished.
function accountLabel(handle?: string | null, email?: string | null) {
  const name = handleFromInput(handle?.trim() ?? "")
  if (handlePattern.test(name)) return "@" + name
  const match = /^([a-z0-9._+-]+)@([a-z0-9.-]{1,32})$/i.exec(email ?? "")
  if (!match) return undefined
  const [, local, domain] = match
  const prefix = local.length > 2 ? local.slice(0, 2) : local.slice(0, 1)
  const suffix = local.length > 5 ? local.slice(-3) : ""
  return prefix + "..." + suffix + "@" + domain
}

export default function RecoveryKit(props: { code: string }) {
  const t = useT()
  const { user, accountSessions } = useAuth()
  const owner = user()
  const label = accountLabel(
    accountSessions?.().find((session) => session.uid === owner?.uid)?.profile
      ?.handle,
    owner?.email
  )
  const sameOwner = () => owner?.uid === user()?.uid
  const [qr, setQr] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [retry, setRetry] = createSignal(0)
  let generation = 0
  onCleanup(() => {
    generation++
  })
  createEffect(
    () => ({ code: props.code, retry: retry() }),
    ({ code }) => {
      const current = ++generation
      setQr("")
      setFailed(false)
      setBusy(false)
      void recoveryQr(code).then(
        (image) => {
          if (current === generation) setQr(image)
        },
        () => {
          if (current === generation) setFailed(true)
        }
      )
    }
  )

  const save = async (format: "pdf" | "png") => {
    if (!qr() || busy() || !sameOwner()) return
    const current = generation
    const code = props.code
    const image = qr()
    setBusy(true)
    try {
      const blob =
        format === "pdf"
          ? new Blob(
              [
                new Uint8Array(
                  await recoveryPdf(code, image, { accountLabel: label })
                ),
              ],
              {
                type: "application/pdf",
              }
            )
          : recoveryPng(image)
      if (current !== generation || !sameOwner()) return
      const filename =
        label && format === "pdf"
          ? `ditto-recovery-kit-${label}.pdf`
          : `ditto-recovery-kit.${format}`
      if (!isNativePlatform()) {
        downloadBlob(blob, filename)
        return
      }
      // The iOS/Android shells do not handle <a download>: Capacitor hands a
      // blob: URL to the OS (iOS) or drops it (Android), so a "download"
      // there does nothing at all. Use the share sheet where the webview has
      // one, and otherwise say so instead of pretending it worked.
      const file = new File([blob], filename, { type: blob.type })
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] })
        return
      }
      toast.error(
        t(
          msg(
            "This app can't save files. Copy the code below into your password manager, or open Ditto in a web browser to download the kit."
          )
        )
      )
    } catch (error) {
      // Closing the share sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return
      if (current === generation)
        toast.error(
          t(
            msg(
              "Couldn't download the recovery kit. Try again, or copy the code below."
            )
          )
        )
    } finally {
      if (current === generation) setBusy(false)
    }
  }

  return (
    <div class="mt-4 space-y-3">
      <Show when={qr()}>
        <img
          src={qr()}
          alt={t(msg("Vault recovery QR code"))}
          width={192}
          height={192}
          class="mx-auto rounded-lg"
        />
      </Show>
      <p class="text-sm text-muted-foreground">
        <T>
          Keep this private. Anyone with this code or QR image can unlock your
          vault. Downloads are created on your device.
        </T>
      </p>
      <Show
        when={failed()}
        fallback={
          <div class="grid gap-2">
            <Button
              class="h-auto min-h-11 w-full whitespace-normal"
              disabled={!qr() || busy()}
              aria-busy={busy() ? "true" : "false"}
              onClick={() => void save("pdf")}
            >
              <T>Download recovery kit (PDF)</T>
            </Button>
            <Button
              class="h-auto min-h-11 w-full whitespace-normal"
              variant="outline"
              disabled={!qr() || busy()}
              onClick={() => void save("png")}
            >
              <T>Save QR image</T>
            </Button>
          </div>
        }
      >
        <p role="alert" class="text-sm">
          <T>
            Couldn't create the QR code. You can still copy the recovery code
            below.
          </T>
        </p>
        <Button variant="outline" onClick={() => setRetry((n) => n + 1)}>
          <T>Try QR again</T>
        </Button>
      </Show>
    </div>
  )
}
