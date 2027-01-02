import { Eye, EyeOff, Users } from "lucide-solid"
import { createEffect, createSignal, Show } from "solid-js"
import type { ComposioConnection } from "@/api/composio"
import { msg, useT } from "@/i18n"
import { isComposingKey } from "@/lib/isComposingKey"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf("@")
  if (at <= 0 || at === email.length - 1) return "••••••"
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  return `${local.slice(0, 1)}${"•".repeat(Math.min(Math.max(local.length - 1, 4), 8))}@${domain}`
}

export function connectionAccountName(
  connection: ComposioConnection,
  fallback: string
): string {
  // Old onboarding responses used the provider ID as both label and alias.
  // These identifiers are useful for binding, never as a person's name.
  const meaningful = (value?: string) => {
    const text = value?.trim() ?? ""
    return text === connection.id || /^ca[_-]/i.test(text) ? "" : text
  }
  const label = meaningful(connection.label)
  const alias = meaningful(connection.alias)
  return (
    (label.includes("@") ? "" : label) ||
    (alias.includes("@") ? "" : alias) ||
    connection.identity?.name.trim() ||
    fallback
  )
}

/** Shared Settings > Apps identity presentation, including opt-in email reveal. */
export default function ConnectionAccountIdentity(props: {
  connection: ComposioConnection
  fallbackLabel: string
  /** Marks the account app actions use when they do not name one. */
  isDefault?: boolean
  statusOverride?: string
  children?: JSX.Element
}) {
  const t = useT()
  const [emailRevealed, setEmailRevealed] = createSignal(false)
  const email = () =>
    props.connection.identity?.email.trim() ||
    (props.connection.alias?.includes("@")
      ? props.connection.alias.trim()
      : "") ||
    (props.connection.label?.includes("@") ? props.connection.label.trim() : "")
  const identityName = () => props.connection.identity?.name.trim() ?? ""
  const accountName = () =>
    connectionAccountName(props.connection, props.fallbackLabel)
  const active = () =>
    props.connection.status === "ACTIVE" && !props.connection.needsReconnect
  const statusLabel = () => {
    if (props.statusOverride) return props.statusOverride
    if (props.connection.needsReconnect) return t(msg("Reconnect required"))
    switch (props.connection.status) {
      case "ACTIVE":
        return t(msg("Ready to use"))
      case "EXPIRED":
        return t(msg("Access expired"))
      case "REVOKED":
        return t(msg("Access revoked"))
      case "FAILED":
        return t(msg("Connection failed"))
      case "INACTIVE":
        return t(msg("Account unavailable"))
      default:
        return t(msg("Waiting for authorization"))
    }
  }
  const privateEmail = () => (emailRevealed() ? email() : maskEmail(email()))
  // A replacement account or identity must not inherit a previous reveal.
  createEffect(
    () => [props.connection.id, email()],
    () => {
      setEmailRevealed(false)
    }
  )
  return (
    <div class="flex min-w-0 flex-1 items-center gap-3">
      <span
        class={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground",
          active() && "text-foreground"
        )}
      >
        <Users class="h-4 w-4" aria-hidden="true" />
      </span>
      <div class="min-w-0 flex-1">
        <div class="flex min-h-6 min-w-0 items-center gap-1.5">
          <span class="min-w-0 break-words text-sm font-medium text-foreground [overflow-wrap:anywhere]">
            {accountName()}
          </span>
          <Show when={props.isDefault}>
            <span
              class="shrink-0 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium leading-4 text-foreground"
              title={t(msg("Ditto uses this account unless you name another"))}
            >
              <span>{t(msg("Default"))}</span>
              {/* The title tooltip is unreachable by touch and keyboard. */}
              <span class="sr-only">
                {t(msg("Ditto uses this account unless you name another"))}
              </span>
            </span>
          </Show>
        </div>
        <Show
          when={email()}
          fallback={
            <Show when={identityName() && identityName() !== accountName()}>
              <p class="truncate text-xs text-muted-foreground">
                {identityName()}
              </p>
            </Show>
          }
        >
          <button
            type="button"
            class="mt-0.5 inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={
              emailRevealed()
                ? t(msg("Hide account email"))
                : t(msg("Reveal account email"))
            }
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                event.repeat &&
                !isComposingKey(event)
              ) {
                event.preventDefault()
              }
            }}
            onClick={() => setEmailRevealed((value) => !value)}
          >
            <span
              class={cn(
                "min-w-0",
                emailRevealed()
                  ? "whitespace-normal [overflow-wrap:anywhere]"
                  : "truncate"
              )}
            >
              {privateEmail()}
            </span>
            <Show
              when={emailRevealed()}
              fallback={<Eye class="h-3.5 w-3.5 shrink-0" />}
            >
              <EyeOff class="h-3.5 w-3.5 shrink-0" />
            </Show>
          </button>
        </Show>
        <p class="mt-1 text-[11px] text-muted-foreground">{statusLabel()}</p>
        {props.children}
      </div>
    </div>
  )
}
