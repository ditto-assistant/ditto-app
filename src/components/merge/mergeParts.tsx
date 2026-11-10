import { ArrowRight, TriangleAlert } from "lucide-solid"
import { For, Show } from "solid-js"
import type { MergeNotice } from "@/api/accountMerge"
import type { SpaceMergeSummary } from "@/api/spaceMerge"
import { AccountAvatar } from "@/components/AccountIdentity"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

/** Who an account is, for display on either side of a merge. */
export interface MergeIdentity {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
}

export const identityLabel = (account: MergeIdentity): string =>
  account.displayName?.trim() || account.email || ""

const number = new Intl.NumberFormat()

/** "Nov 11, 2026, 1:13 AM": when a request expires or finished. */
export function formatMergeTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
}

type Translate = ReturnType<typeof useT>

/** "1,204 memories" / "1 memory". */
function counted(t: Translate, n: number, one: string, other: string): string {
  return t(n === 1 ? one : other, { n: number.format(n) })
}

/** "1,204 memories · 38 chats · 12 files", skipping what is zero. */
export function summaryParts(
  t: Translate,
  summary: Pick<SpaceMergeSummary, "memories" | "threads" | "files">
): string[] {
  const parts: string[] = []
  if (summary.memories > 0)
    parts.push(
      counted(t, summary.memories, msg("{{n}} memory"), msg("{{n}} memories"))
    )
  if (summary.threads > 0)
    parts.push(
      counted(t, summary.threads, msg("{{n}} chat"), msg("{{n}} chats"))
    )
  if (summary.files > 0)
    parts.push(counted(t, summary.files, msg("{{n}} file"), msg("{{n}} files")))
  return parts
}

export function SpaceCounts(props: {
  summary: Pick<SpaceMergeSummary, "memories" | "threads" | "files">
  class?: string
}) {
  const t = useT()
  const parts = () => summaryParts(t, props.summary)
  return (
    <span class={cn("text-xs text-muted-foreground", props.class)}>
      <Show when={parts().length > 0} fallback={<T>Empty</T>}>
        {parts().join(" · ")}
      </Show>
    </span>
  )
}

/** One choice in a radio group: a native radio with a title and a line. */
export function ChoiceOption(props: {
  name: string
  value: string
  checked: boolean
  onSelect: () => void
  title: JSX.Element
  description?: JSX.Element
  badge?: JSX.Element
  disabled?: boolean
  children?: JSX.Element
  testId?: string
}) {
  return (
    <div
      class={cn(
        "rounded-md border border-border transition-colors",
        props.checked && "border-foreground/60 bg-accent/40",
        props.disabled && "opacity-60"
      )}
      data-testid={props.testId}
    >
      <label class="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5">
        <input
          type="radio"
          class="peer sr-only"
          name={props.name}
          value={props.value}
          checked={props.checked}
          disabled={props.disabled}
          onChange={() => props.onSelect()}
        />
        {/* Drawn, so it reads as a radio in every theme and keeps a focus
            ring; the native input stays for keyboard and screen readers. */}
        <span
          aria-hidden="true"
          class={cn(
            "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
            props.checked ? "border-foreground" : "border-muted-foreground/70"
          )}
        >
          <span
            class={cn(
              "size-2 rounded-full bg-foreground transition-transform duration-150 ease-out",
              props.checked ? "scale-100" : "scale-0"
            )}
          />
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-foreground">
            {props.title}
            {props.badge}
          </span>
          <Show when={props.description}>
            <span class="mt-0.5 block text-xs leading-5 text-muted-foreground">
              {props.description}
            </span>
          </Show>
        </span>
      </label>
      <Show when={props.checked && props.children}>
        <div class="px-3 pb-3 pl-10">{props.children}</div>
      </Show>
    </div>
  )
}

export function RecommendedBadge() {
  return (
    <span class="rounded-full border border-border px-2 py-px text-[11px] font-medium text-muted-foreground">
      <T>Recommended</T>
    </span>
  )
}

/** An account as avatar, name and email, truncating long addresses. */
export function AccountLine(props: {
  account: MergeIdentity
  caption?: JSX.Element
  class?: string
}) {
  return (
    <span class={cn("flex min-w-0 items-center gap-2.5", props.class)}>
      <AccountAvatar account={props.account} class="size-8 shrink-0" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium text-foreground">
          {identityLabel(props.account)}
        </span>
        <Show
          when={
            props.account.email &&
            props.account.email !== identityLabel(props.account)
          }
        >
          <span class="block truncate text-xs text-muted-foreground">
            {props.account.email}
          </span>
        </Show>
        <Show when={props.caption}>
          <span class="block text-xs text-muted-foreground">
            {props.caption}
          </span>
        </Show>
      </span>
    </span>
  )
}

/**
 * Which account goes where, kept in view on every step after the first:
 * the account on the left is deleted, the one on the right keeps everything.
 */
export function MergePath(props: {
  source: MergeIdentity
  target: MergeIdentity
}) {
  const t = useT()
  return (
    <div
      class="grid grid-cols-1 items-center gap-1.5 rounded-lg border border-border bg-muted/30 p-2.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-2"
      role="group"
      aria-label={t(msg("{{source}} merges into {{target}}"), {
        source: props.source.email || identityLabel(props.source),
        target: props.target.email || identityLabel(props.target),
      })}
      data-testid="merge-path"
    >
      <AccountLine
        account={props.source}
        caption={<span class="text-destructive">{t(msg("Deleted"))}</span>}
      />
      <ArrowRight
        class="ml-2.5 size-4 rotate-90 text-muted-foreground sm:ml-0 sm:rotate-0"
        aria-hidden="true"
      />
      <AccountLine
        account={props.target}
        caption={t(msg("Keeps everything"))}
      />
    </div>
  )
}

/** A blocker, explained as what to do about it. */
export function blockerCopy(
  t: Translate,
  notice: MergeNotice
): { title: string; fix: string } {
  switch (notice.code) {
    case "owns_team":
      return {
        title: t(msg("It owns a team with other members")),
        fix: t(
          msg(
            "Make someone else the team's owner in the Admin console, or remove the other members."
          )
        ),
      }
    case "encrypted_spaces":
      return {
        title: t(msg("Some of its Spaces are encrypted")),
        fix: t(
          msg(
            "Turn off encryption in Settings › Privacy & security while signed in to that account."
          )
        ),
      }
    case "own_storage":
      return {
        title: t(msg("Its files live in its own storage bucket")),
        fix: t(msg("Disconnect the bucket in Settings › Storage first.")),
      }
    default:
      return {
        title: notice.detail ?? t(msg("Something needs attention first")),
        fix: "",
      }
  }
}

/** Something that won't move, said as what happens to it. */
export function notMovedCopy(
  t: Translate,
  notice: MergeNotice
): { title: string; what: string } {
  const n = notice.count ?? 0
  switch (notice.code) {
    case "connected_apps":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} connected app"),
                msg("{{n}} connected apps")
              )
            : t(msg("Connected apps")),
        what: t(msg("Disconnected. Reconnect them on the account you keep.")),
      }
    case "api_keys":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} API or MCP key"),
                msg("{{n}} API and MCP keys")
              )
            : t(msg("API and MCP keys")),
        what: t(msg("Stop working. Create new keys on the account you keep.")),
      }
    case "secrets":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} vault secret"),
                msg("{{n}} vault secrets")
              )
            : t(msg("Vault secrets")),
        what: t(msg("Deleted with the account.")),
      }
    case "team_memberships":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} team membership"),
                msg("{{n}} team memberships")
              )
            : t(msg("Team memberships")),
        what: t(msg("End. Ask to be invited again with the account you keep.")),
      }
    case "subscription":
      return {
        title: t(msg("Plan")),
        what: t(
          msg("Cancelled. Purchased credits move; plan allowances don't.")
        ),
      }
    default:
      return {
        title: notice.detail ?? t(msg("Other account settings")),
        what: notice.detail ? "" : t(msg("Deleted with the account.")),
      }
  }
}

/** The account-is-deleted warning both sides read before confirming. */
export function DeletionWarning(props: {
  email: string
  children?: JSX.Element
}) {
  return (
    <div
      role="note"
      class="flex gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
      data-testid="merge-deletion-warning"
    >
      <TriangleAlert
        class="mt-0.5 size-4 shrink-0 text-destructive"
        aria-hidden="true"
      />
      <div class="min-w-0 space-y-1 text-sm">
        <p class="font-semibold text-foreground">
          <T>
            <Var name="email">{props.email}</Var> will be permanently deleted
          </T>
        </p>
        <p class="text-muted-foreground">
          <T>
            After the merge, Ditto deletes it and anything that didn't move. You
            can't undo this.
          </T>
        </p>
        {props.children}
      </div>
    </div>
  )
}

/** A short list of lines with a heading, used on the review screens. */
export function ReviewList(props: {
  title: JSX.Element
  items: { key: string; title: JSX.Element; detail?: JSX.Element }[]
  testId?: string
}) {
  return (
    <section class="space-y-1.5" data-testid={props.testId}>
      <h3 class="text-sm font-semibold text-foreground">{props.title}</h3>
      <ul class="divide-y divide-border rounded-lg border border-border">
        <For each={props.items}>
          {(item) => (
            <li class="px-3 py-2">
              <p class="text-sm text-foreground">{item.title}</p>
              <Show when={item.detail}>
                <p class="text-xs leading-5 text-muted-foreground">
                  {item.detail}
                </p>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}
