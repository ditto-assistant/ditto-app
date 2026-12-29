import { ArrowRight, TriangleAlert } from "lucide-solid"
import { createSignal, For, onCleanup, Show } from "solid-js"
import {
  type MergeNotice,
  type MergeSourceSpace,
  type MergeSpacePlanChoice,
  OWN_PRIVATE_CHATS,
} from "@/api/accountMerge"
import { MERGE_INTO_MAIN, type SpaceMergeSummary } from "@/api/spaceMerge"
import { AccountAvatar } from "@/components/AccountIdentity"
import { DialogFooter } from "@/components/ui/dialog"
import {
  MyStoreSubscriptionNotice,
  StoreSubscriptionNotice,
} from "@/components/billing/StoreSubscriptionNotice"
import { formatDollarBalance } from "@/lib/billingFormat"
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

export const identityLabel = (account: MergeIdentity, fallback = ""): string =>
  account.displayName?.trim() || account.email?.trim() || fallback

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

const HOUR = 60 * 60 * 1000

/** "in 23 hours" / "in 40 minutes", or "5 minutes ago" once it has passed. */
function relativeFromNow(iso: string, now = Date.now()): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ""
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
  const ms = at - now
  const minutes = Math.round(ms / 60_000)
  // From the minute that rounds to 60, hours (never "in 60 minutes").
  // The distance is rounded, then given its direction, so 90 minutes reads
  // the same either way.
  if (Math.abs(minutes) >= 60)
    return rtf.format(Math.sign(ms) * Math.round(Math.abs(ms) / HOUR), "hour")
  // Under a minute either way still reads as a minute, in its direction.
  return rtf.format(minutes === 0 ? Math.sign(ms) : minutes, "minute")
}

/** "Expires in 23 hours", with the exact time on hover; it keeps counting. */
export function ExpiresIn(props: { at: string }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))
  return (
    <span title={formatMergeTime(props.at)}>
      <T>
        Expires <Var name="when">{relativeFromNow(props.at, now())}</Var>.
      </T>
    </span>
  )
}

/** Classes for a merge dialog: header, scrolling body, footer in a column. */
export const MERGE_DIALOG_CLASS =
  "merge-dialog flex max-h-[85dvh] flex-col overflow-hidden"

/**
 * The scrolling middle of a merge dialog. The header and footer stay put and
 * only this scrolls, so nothing ever sits under the actions. Reports whether
 * its content overflows, so the footer can draw a divider only then.
 */
export function MergeDialogBody(props: {
  children: JSX.Element
  ref?: (element: HTMLDivElement) => void
  onOverflowChange?: (overflowing: boolean) => void
  testId?: string
}) {
  let observer: ResizeObserver | undefined
  onCleanup(() => observer?.disconnect())
  const attach = (element: HTMLDivElement) => {
    props.ref?.(element)
    const measure = () =>
      props.onOverflowChange?.(element.scrollHeight > element.clientHeight + 1)
    if (typeof ResizeObserver === "undefined") return
    observer = new ResizeObserver(measure)
    observer.observe(element)
    const content = element.firstElementChild
    if (content) observer.observe(content)
  }
  return (
    <div
      ref={attach}
      class="merge-dialog-body -mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-1"
      data-testid={props.testId}
    >
      <div class="space-y-4">{props.children}</div>
    </div>
  )
}

/** The actions at the foot of a merge dialog; divided only when the body scrolls. */
export function MergeDialogFooter(props: {
  children: JSX.Element
  divided?: boolean
}) {
  return (
    <DialogFooter
      class={cn(
        "shrink-0 gap-2 border-t pt-3",
        props.divided ? "border-border" : "border-transparent"
      )}
    >
      {props.children}
    </DialogFooter>
  )
}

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

/**
 * What a Space merge does to encryption, for its preview: an encrypted Space
 * stays encrypted, so the Space it joins is encrypted afterwards, one way. The
 * preview does not say whether that Space already is, so this holds either way.
 */
export function spaceMergeEncryptionNote(
  t: Translate,
  summary: Pick<SpaceMergeSummary, "encrypted">,
  source: string,
  into: string
): string | undefined {
  if (!summary.encrypted) return undefined
  return t(
    msg(
      "{{source}} is encrypted and stays encrypted, so {{into}} is encrypted after the merge too. Encryption can't be turned off."
    ),
    { source, into }
  )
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
  let revealed: HTMLDivElement | undefined
  // A control this choice reveals (a name, a picker, an email) must not land
  // under the dialog's pinned footer: bring it into view once it renders.
  const select = () => {
    props.onSelect()
    requestAnimationFrame(() => revealed?.scrollIntoView({ block: "nearest" }))
  }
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
          onChange={select}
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
        <div
          ref={(el) => {
            revealed = el
          }}
          class="scroll-mb-28 px-3 pb-3 pl-10"
        >
          {props.children}
        </div>
      </Show>
    </div>
  )
}

/**
 * A compact single-choice list. Used instead of a dropdown inside merge
 * dialogs: the dropdown's menu portals under the drawer dialog's backdrop and
 * can't be clicked there.
 */
export function RadioList<V extends string>(props: {
  name: string
  /** The id of the visible label for the group. */
  labelledBy?: string
  /** An accessible name when there's no visible label. */
  label?: string
  value: V | ""
  options: { value: V; label: string; detail?: string }[]
  onChange: (value: V) => void
  disabled?: boolean
  testId?: string
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={props.labelledBy}
      aria-label={props.labelledBy ? undefined : props.label}
      class="divide-y divide-border rounded-md border border-border"
      data-testid={props.testId}
    >
      <For each={props.options}>
        {(option) => {
          const checked = () => props.value === option.value
          return (
            <label
              class={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 md:min-h-9",
                checked() && "bg-accent/40",
                props.disabled && "cursor-not-allowed opacity-60"
              )}
            >
              <input
                type="radio"
                class="peer sr-only"
                name={props.name}
                value={option.value}
                checked={checked()}
                disabled={props.disabled}
                // The label's two spans would run together: "AcmeOrganization".
                aria-label={
                  option.detail
                    ? `${option.label}, ${option.detail}`
                    : undefined
                }
                onChange={() => props.onChange(option.value)}
              />
              <span
                aria-hidden="true"
                class={cn(
                  "grid size-4 shrink-0 place-items-center rounded-full border-[1.5px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
                  checked() ? "border-foreground" : "border-muted-foreground/70"
                )}
              >
                <span
                  class={cn(
                    "size-2 rounded-full bg-foreground transition-transform duration-150 ease-out",
                    checked() ? "scale-100" : "scale-0"
                  )}
                />
              </span>
              <span class="min-w-0 flex-1 text-sm text-foreground">
                {option.label}
              </span>
              <Show when={option.detail}>
                <span class="shrink-0 text-xs text-muted-foreground">
                  {option.detail}
                </span>
              </Show>
            </label>
          )
        }}
      </For>
    </div>
  )
}

export function RecommendedBadge() {
  return (
    <span class="rounded-full border border-border px-2 py-px text-xs font-medium text-muted-foreground">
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
 * the account on the left will be deleted, the one on the right stays.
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
        caption={
          <span class="text-destructive">{t(msg("Will be deleted"))}</span>
        }
      />
      <ArrowRight
        class="ml-2.5 size-4 rotate-90 text-muted-foreground sm:ml-0 sm:rotate-0"
        aria-hidden="true"
      />
      <AccountLine account={props.target} caption={t(msg("Stays"))} />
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
        title: t(msg("It's the only owner of a team")),
        fix: t(
          msg(
            "Make another member an owner of the team in the Admin console first."
          )
        ),
      }
    case "team_endpoints":
      return {
        title: t(
          msg("A team's inference endpoint saves into one of its Spaces")
        ),
        fix: t(
          msg(
            "Point that endpoint at another Space in the Admin console first."
          )
        ),
      }
    // Encrypted Spaces merge and stay encrypted. Older backends refused them
    // with this code; the app says to wait for the update, never to turn
    // encryption off, which nothing can do.
    case "encrypted_spaces":
      return {
        title: t(msg("Some of its Spaces are encrypted")),
        fix: t(
          msg(
            "Ditto is being updated to move encrypted Spaces. Try again in a little while."
          )
        ),
      }
    case "sovereign_vault":
      return {
        title: t(msg("It has a Sovereign Vault")),
        fix: t(
          msg(
            "Only its own devices can open the vault, so it can't move to another account. Sign in to that account and merge the other one into it instead."
          )
        ),
      }
    case "files_of_others":
      return {
        title: t(msg("It still has files that belong to someone else")),
        fix: t(
          msg(
            "You handed a Space or an agent to another person, and its files haven't been moved to them yet. The merge is possible once they have."
          )
        ),
      }
    case "retained_traffic_encrypted":
      return {
        title: t(msg("It encrypts its retained AI traffic with its own key")),
        fix: t(
          msg(
            "That key can't move to another account yet. Send feedback from Settings › Help and feedback so the team can help."
          )
        ),
      }
    case "team_encrypted_spaces":
      return {
        title: t(msg("A team's encryption key protects some of its Spaces")),
        fix: t(
          msg(
            "That key belongs to the team and doesn't move. Send feedback from Settings › Help and feedback so the team can help."
          )
        ),
      }
    case "encryption_unsupported":
      return {
        title: t(msg("Some of its Spaces use an earlier kind of encryption")),
        fix: t(
          msg(
            "Those Spaces can't move yet. Send feedback from Settings › Help and feedback so the team can update them."
          )
        ),
      }
    case "encryption_changing":
      return {
        title: t(msg("The encryption of some of its Spaces is being changed")),
        fix: t(msg("Try again once Ditto support has finished.")),
      }
    case "encryption_key_unavailable":
      return {
        title: t(
          msg("Ditto can't open the key of some of its encrypted Spaces")
        ),
        fix: t(
          msg(
            "Moving them now could leave them unreadable, so the merge waits. Try again later."
          )
        ),
      }
    case "private_chats":
      return {
        title: t(msg("Some of its Spaces have private chats")),
        fix: t(
          msg(
            "Their memories can't move to another account yet, so this account can't be merged for now."
          )
        ),
      }
    case "encryption_unavailable":
      return {
        title: t(msg("Encrypted Spaces can't be moved right now")),
        fix: t(msg("Nothing has changed. Try again later.")),
      }
    case "credits_reserved":
      return {
        title: t(msg("Work running on it is holding credits")),
        fix: t(
          msg(
            "Wait for its running jobs or batches to finish, then try again, so no credits are left behind."
          )
        ),
      }
    case "deletion_pending":
      return {
        title: t(msg("It's being deleted")),
        fix: t(
          msg(
            "An account that's being deleted can't be part of a merge. If the deletion is still waiting, sign in to that account and take it back in Settings first."
          )
        ),
      }
    case "memories_saving":
      return {
        title: t(msg("Ditto is still saving its latest memories")),
        fix: t(
          msg(
            "Wait a minute for its newest memories to finish saving, then try again, so none of them are left behind."
          )
        ),
      }
    case "own_storage":
      return {
        title: t(msg("Its files live in its own storage bucket")),
        fix: t(msg("Disconnect the bucket in Settings › Storage first.")),
      }
    default:
      // An unknown code: the backend's own text is never shown.
      return {
        title: t(msg("Something needs attention before it can be merged")),
        fix: t(
          msg(
            "Send feedback from Settings › Help and feedback so the team can look."
          )
        ),
      }
  }
}

/** Something that won't move, said as what happens to it. */
function notMovedCopy(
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
    case "developer_apps":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} developer app"),
                msg("{{n}} developer apps")
              )
            : t(msg("Developer apps")),
        what: t(msg("Deleted with the account.")),
      }
    case "mcp_servers":
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("{{n}} custom MCP server"),
                msg("{{n}} custom MCP servers")
              )
            : t(msg("Custom MCP servers")),
        what: t(msg("Removed. Add them again on the account you keep.")),
      }
    case OWN_PRIVATE_CHATS:
      return {
        title:
          n > 0
            ? counted(
                t,
                n,
                msg("Your private chats in {{n}} Space you don't own"),
                msg("Your private chats in {{n}} Spaces you don't own")
              )
            : t(msg("Your private chats in other people's Spaces")),
        what: t(
          msg(
            "Deleted with the account, along with what Ditto remembers from them."
          )
        ),
      }
    case "subscription":
      return {
        title: t(msg("Plan")),
        what: t(
          msg(
            "Ends with the account. Purchased credits move; plan allowances don't."
          )
        ),
      }
    default:
      // An unknown code: the backend's own text is never shown.
      return {
        title: t(msg("Other account settings")),
        what: t(msg("Deleted with the account.")),
      }
  }
}

/** The account-is-deleted warning both sides read before confirming. */
export function DeletionWarning(props: {
  email: string
  children?: JSX.Element
}) {
  const accountName = () => props.email.trim()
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
          <Show
            when={accountName()}
            fallback={<T>This account will be permanently deleted</T>}
          >
            {(name) => (
              <T>
                <Var name="email">{name()}</Var> will be permanently deleted
              </T>
            )}
          </Show>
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

/**
 * The store subscription of the account merged away. The server only says that
 * it has a plan; which kind is known here for the signed-in account alone.
 */
export function MergeStoreSubscriptionNotice(props: {
  notMoved: readonly MergeNotice[]
  sourceIsActive: boolean
}) {
  return (
    <Show
      when={props.notMoved.some((notice) => notice.code === "subscription")}
    >
      <Show
        when={props.sourceIsActive}
        fallback={<StoreSubscriptionNotice subscription={{ kind: "unsure" }} />}
      >
        <MyStoreSubscriptionNotice hasPlan />
      </Show>
    </Show>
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

type MoveChoice = Pick<MergeSpacePlanChoice, "action" | "into" | "name">

/**
 * What moves, one line per Space with its counts, then the credits when
 * there are any. The source's review and the approver's read the same lines.
 */
export function moveItems(
  t: Translate,
  options: {
    spaces: readonly MergeSourceSpace[]
    choiceFor: (source: string) => MoveChoice | undefined
    /** "Maya's personal Space", "Work": where a merge lands. */
    intoName: (into: string) => string
    credits: number
    /** Counts are unknown (an older backend's request). */
    withoutCounts?: boolean
  }
): { key: string; title: string; detail?: string }[] {
  const items: { key: string; title: string; detail?: string }[] =
    options.spaces.map((space) => {
      const choice = options.choiceFor(space.source)
      const name = space.main ? t(msg("Personal Space")) : space.name
      const action = choice?.action ?? (space.main ? "merge" : "move")
      const title =
        action === "merge"
          ? t(msg("{{space}} → combined with {{into}}"), {
              space: name,
              into: options.intoName(choice?.into || MERGE_INTO_MAIN),
            })
          : space.main
            ? t(msg("{{space}} → new Space “{{name}}”"), {
                space: name,
                name: choice?.name?.trim() ?? "",
              })
            : t(msg("{{space}} → moves as its own Space"), { space: name })
      const parts = summaryParts(t, space.summary)
      const counts = options.withoutCounts
        ? undefined
        : parts.length > 0
          ? parts.join(" · ")
          : t(msg("Empty"))
      // An encrypted Space stays encrypted, and so does what it joins.
      const encryption = !space.summary.encrypted
        ? undefined
        : action === "merge"
          ? t(msg("Stays encrypted. {{into}} will be encrypted too."), {
              into: options.intoName(choice?.into || MERGE_INTO_MAIN),
            })
          : t(msg("Stays encrypted."))
      return {
        key: space.source,
        title,
        detail: [counts, encryption].filter(Boolean).join(" · ") || undefined,
      }
    })
  if (options.credits > 0)
    items.push({
      key: "credits",
      title: t(msg("{{amount}} in purchased credits"), {
        amount: formatDollarBalance(options.credits),
      }),
    })
  return items
}

/** What doesn't move: the notices, then sharing (which never moves). */
export function notMovedItems(
  t: Translate,
  notices: readonly MergeNotice[]
): { key: string; title: string; detail?: string }[] {
  return [
    ...notices.map((notice) => {
      const copy = notMovedCopy(t, notice)
      return { key: notice.code, title: copy.title, detail: copy.what }
    }),
    {
      key: "sharing",
      title: t(msg("Sharing settings on moved Spaces")),
      detail: t(msg("Share them again from the account you keep.")),
    },
  ]
}

/**
 * The full review both sides read before confirming: what moves, what rides
 * along with each Space, and what doesn't move.
 */
export function MergeReview(props: {
  title: JSX.Element
  moves: { key: string; title: string; detail?: string }[]
  notMoved: { key: string; title: string; detail?: string }[]
}) {
  return (
    <div class="space-y-4">
      <div class="space-y-1.5">
        <ReviewList
          title={props.title}
          items={props.moves}
          testId="merge-review-moves"
        />
        <p class="text-xs leading-5 text-muted-foreground">
          <T>Bookmarks, drafts and automations move with their Spaces.</T>
        </p>
      </div>
      <ReviewList
        title={<T>Doesn't move</T>}
        items={props.notMoved}
        testId="merge-review-not-moved"
      />
    </div>
  )
}
