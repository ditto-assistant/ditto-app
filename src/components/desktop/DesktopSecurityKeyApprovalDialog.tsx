import { createEffect, createSignal, lazy, Show, untrack } from "solid-js"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { KeyRound, ShieldCheck } from "@/components/shell/AppIcons"
import { msg, T, useT } from "@/i18n"
import type { DesktopSecurityKeyPendingRequest } from "@/types/desktop"

const WebsitePasskeyApproval = lazy(() => import("./WebsitePasskeyApproval"))

function vaultRequestKey(request: DesktopSecurityKeyPendingRequest | null) {
  if (
    request?.phase !== "awaiting_approval" ||
    request.crossOrigin ||
    !request.vault ||
    !window.dittoDesktop?.securityKeyBridge?.completeVault
  )
    return null
  return JSON.stringify([
    request.requestId,
    request.requestedAt,
    request.rpId,
    request.userName,
    request.vault,
  ])
}

export interface DesktopSecurityKeyApprovalDialogProps {
  request: DesktopSecurityKeyPendingRequest | null
  onApprove: (requestId: string, options?: { pin?: string }) => Promise<void>
  onDeny: (requestId: string) => Promise<void>
}

/**
 * Mandatory per-use approval prompt for hardware security key passthrough.
 * Displays the exact verified origin and relying party ID bound into
 * clientDataJSON by Ditto Desktop before touching the plugged-in security key.
 */
export default function DesktopSecurityKeyApprovalDialog(
  props: DesktopSecurityKeyApprovalDialogProps
) {
  const t = useT()
  const [pin, setPin] = createSignal("")
  const [vaultBusy, setVaultBusy] = createSignal(false)
  const [submitting, setSubmitting] = createSignal(false)
  const [localError, setLocalError] = createSignal("")
  let dialogEl: HTMLDivElement | undefined

  const getFocusable = (): HTMLElement[] => {
    if (!dialogEl) return []
    return Array.from(
      dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    )
  }

  createEffect(
    () => props.request?.requestId,
    (requestId) => {
      setPin("")
      setSubmitting(false)
      setLocalError("")
      if (!requestId) return
      const previouslyFocused =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      queueMicrotask(() => {
        const focusables = getFocusable()
        const input = dialogEl?.querySelector<HTMLInputElement>(
          "#security-key-pin-input"
        )
        if (input && !input.disabled) {
          input.focus()
        } else if (focusables.length > 0) {
          focusables[0].focus()
        } else {
          dialogEl?.focus()
        }
      })
      return () => {
        previouslyFocused?.focus?.()
      }
    }
  )

  const handleApprove = async () => {
    const req = props.request
    if (!req || submitting() || vaultBusy()) return
    const enteredPin = pin()
    if (req.phase === "pin_required" && enteredPin.length === 0) return
    if (enteredPin && new TextEncoder().encode(enteredPin).length > 63) {
      setLocalError(t(msg("Security key PIN must be 63 bytes or fewer.")))
      return
    }
    setSubmitting(true)
    setLocalError("")
    try {
      await props.onApprove(
        req.requestId,
        enteredPin.length > 0 ? { pin: enteredPin } : undefined
      )
    } catch {
      setLocalError(t(msg("Could not approve security key request.")))
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeny = async () => {
    const req = props.request
    if (!req || submitting()) return
    setSubmitting(true)
    setLocalError("")
    try {
      await props.onDeny(req.requestId)
    } catch {
      setLocalError(t(msg("Could not deny security key request.")))
    } finally {
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      void handleDeny()
      return
    }
    if (e.key !== "Tab") return
    const focusables = getFocusable()
    if (focusables.length === 0) {
      e.preventDefault()
      dialogEl?.focus()
      return
    }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    const active = document.activeElement
    if (e.shiftKey) {
      if (active === first || !dialogEl?.contains(active)) {
        e.preventDefault()
        last.focus()
      }
    } else if (active === last || !dialogEl?.contains(active)) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <Show when={props.request}>
      {(req) => {
        const isCreate = () => req().operation === "create"
        const isWorking = () =>
          req().phase === "touch_required" || req().phase === "working"
        const needsPin = () =>
          req().phase === "pin_required" ||
          (!req().vault && req().userVerification === "required")
        const canSubmit = () =>
          !vaultBusy() &&
          !submitting() &&
          !isWorking() &&
          (req().phase === "awaiting_approval" ||
            (req().phase === "pin_required" && pin().length > 0))

        return (
          <div
            ref={(el) => {
              dialogEl = el
            }}
            tabindex={-1}
            onKeyDown={handleKeyDown}
            class="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-labelledby="security-key-approval-title"
            data-testid="desktop-security-key-approval-dialog"
          >
            <div class="max-h-[90vh] overflow-y-auto w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl">
              <div class="flex items-start gap-3">
                <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <KeyRound size={20} />
                </div>
                <div class="min-w-0 flex-1">
                  <h2
                    id="security-key-approval-title"
                    class="text-base font-semibold text-foreground"
                  >
                    <Show
                      when={req().vault}
                      fallback={
                        <Show
                          when={isCreate()}
                          fallback={<T>Approve security key sign-in?</T>}
                        >
                          <T>Approve registering a security key?</T>
                        </Show>
                      }
                    >
                      <Show
                        when={isCreate()}
                        fallback={<T>Sign in with a passkey?</T>}
                      >
                        <T>Save a passkey?</T>
                      </Show>
                    </Show>
                  </h2>
                  <p class="mt-1 text-sm text-muted-foreground">
                    <T>
                      Check the website before approving this request from your
                      cloud browser.
                    </T>
                  </p>
                </div>
              </div>

              <div class="mt-4 space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">
                    <T>Website</T>
                  </span>
                  <span
                    class="truncate font-mono text-xs font-medium text-foreground"
                    data-testid="security-key-approval-origin"
                  >
                    {req().origin}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">
                    <T>Relying party</T>
                  </span>
                  <span
                    class="truncate font-mono text-xs text-foreground"
                    data-testid="security-key-approval-rpid"
                  >
                    {req().rpId}
                  </span>
                </div>
                <Show when={req().userName}>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-muted-foreground">
                      <T>Account</T>
                    </span>
                    <span class="truncate text-xs text-foreground">
                      {req().userName}
                    </span>
                  </div>
                </Show>
              </div>

              <Show when={vaultRequestKey(req())} keyed>
                {(key) => {
                  const request = untrack(req)
                  return (
                    <WebsitePasskeyApproval
                      request={{ ...request, vault: request.vault! }}
                      current={() =>
                        !submitting() && vaultRequestKey(props.request) === key
                      }
                      setVaultBusy={setVaultBusy}
                    />
                  )
                }}
              </Show>
              <Show when={req().crossOrigin}>
                <div
                  class="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200"
                  role="alert"
                >
                  <T>
                    This request originated from an embedded frame. Verify the
                    website address above before approving.
                  </T>
                </div>
              </Show>

              <Show when={req().phase === "touch_required"}>
                <div
                  class="mt-3 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 p-3 text-sm text-foreground"
                  role="status"
                  data-testid="security-key-touch-prompt"
                >
                  <ShieldCheck size={16} />
                  <span>
                    <T>Touch your security key now to complete verification…</T>
                  </span>
                </div>
              </Show>

              <Show when={req().phase === "working"}>
                <div
                  class="mt-3 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground"
                  role="status"
                >
                  <T>Communicating with your security key…</T>
                </div>
              </Show>

              <Show when={needsPin() && !isWorking()}>
                <div class="mt-3">
                  <label
                    for="security-key-pin-input"
                    class="block text-xs font-medium text-foreground"
                  >
                    <T>Security key PIN</T>
                  </label>
                  <input
                    id="security-key-pin-input"
                    type="password"
                    autocomplete="off"
                    value={pin()}
                    onInput={(e) => setPin(e.currentTarget.value)}
                    placeholder={t(msg("Enter PIN if your key requires one"))}
                    class="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                    data-testid="security-key-pin-input"
                  />
                </div>
              </Show>

              <Show when={req().pinError || localError()}>
                <p role="alert" class="mt-2 text-xs text-destructive">
                  {req().pinError || localError()}
                </p>
              </Show>

              <div class="mt-5 flex items-center justify-end gap-2">
                <ModalButton
                  variant="secondary"
                  disabled={submitting()}
                  onClick={() => void handleDeny()}
                  data-testid="security-key-deny-btn"
                >
                  <Show when={isWorking()} fallback={<T>Deny</T>}>
                    <T>Cancel</T>
                  </Show>
                </ModalButton>
                <Show when={!isWorking()}>
                  <ModalButton
                    variant="primary"
                    disabled={!canSubmit()}
                    onClick={() => void handleApprove()}
                    data-testid="security-key-approve-btn"
                  >
                    <Show when={req().vault} fallback={<T>Approve once</T>}>
                      <T>Use hardware key</T>
                    </Show>
                  </ModalButton>
                </Show>
              </div>
            </div>
          </div>
        )
      }}
    </Show>
  )
}
