import { For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  ArrowUpRight,
  AtSign,
  CircleDot,
  FileText,
  GitPullRequest,
  Link2,
  MessageSquare,
  PenTool,
  Play,
  Ticket,
  X,
} from "lucide-solid"
import type { HomeLink } from "@/api/homeLinks"
import { useHomeLinks } from "@/hooks/useHomeLinks"
import {
  homeLinkHref,
  homeLinkImage,
  homeLinkProviderName,
  homeLinkRefLine,
  homeLinkSourceName,
  homeLinkTitle,
} from "@/lib/homeLinks"
import { queryData } from "@/lib/queryData"
import { msg, useT } from "@/i18n"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

const stamp = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function ProviderIcon(props: { link: HomeLink }): JSX.Element {
  const size = 18
  return (
    <>
      {(() => {
        switch (props.link.provider) {
          case "github":
            return props.link.kind === "issue" ? (
              <CircleDot size={size} />
            ) : (
              <GitPullRequest size={size} />
            )
          case "jira":
          case "linear":
            return <Ticket size={size} />
          case "figma":
            return <PenTool size={size} />
          case "youtube":
          case "loom":
          case "descript":
            return <Play size={size} />
          case "x":
            return <AtSign size={size} />
          case "google_docs":
          case "notion":
          case "confluence":
            return <FileText size={size} />
          case "slack":
          case "discord":
          case "telegram":
            return <MessageSquare size={size} />
          default:
            return <Link2 size={size} />
        }
      })()}
    </>
  )
}

/** Home's links module (DITTO-2397): recent, and what may have slipped by. */
export function HomeLinks(props: {
  /** The parent's useHomeLinks() result, so Home keeps one observer. */
  links?: ReturnType<typeof useHomeLinks>
  /** Rows an answer's source filter keeps (same rule as other sections). */
  include?: (id: string) => boolean
}) {
  const t = useT()
  const links = props.links ?? useHomeLinks()
  const data = () => queryData(links.query)
  const keep = (link: HomeLink) => props.include?.(link.id) ?? true
  const recent = () => (data()?.recent ?? []).filter(keep)
  const missed = () => (data()?.missed ?? []).filter(keep)

  const meta = (link: HomeLink) => {
    const where = homeLinkSourceName(link.source)
    const parts = [homeLinkProviderName(link)]
    if (!link.fromSelf && link.senderName) {
      parts.push(
        t(msg("from {{name}} in {{where}}"), { name: link.senderName, where })
      )
    } else {
      parts.push(t(msg("in {{where}}"), { where }))
    }
    if (link.mentionCount > 1) {
      parts.push(
        t(msg("mentioned {{count}} times"), { count: link.mentionCount })
      )
    }
    parts.push(stamp(link.lastSeenAt))
    return parts.filter(Boolean).join(" · ")
  }

  const Row = (props: { link: HomeLink; dismissible?: boolean }) => (
    <Show when={homeLinkHref(props.link)}>
      {(href) => (
        <li
          class="group flex items-center gap-3 py-2.5"
          data-home-link={props.link.id}
        >
          <a
            href={href()}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            onClick={(event) => void links.open(props.link, event)}
            onAuxClick={(event) => {
              if (
                event.button === 1 &&
                !event.altKey &&
                !event.defaultPrevented
              )
                void links.open(props.link, event)
            }}
            class={`flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left ${focus}`}
          >
            <Show
              when={homeLinkImage(props.link)}
              fallback={
                <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <ProviderIcon link={props.link} />
                </span>
              }
            >
              {(image) => (
                <img
                  src={image()}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  class="h-11 w-16 shrink-0 rounded-xl bg-muted object-cover"
                />
              )}
            </Show>
            <span class="min-w-0 flex-1">
              <span class="flex min-w-0 items-center gap-1.5">
                <Show when={props.link.unread}>
                  <span
                    class="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                    role="img"
                    aria-label={t(msg("Unread"))}
                  />
                </Show>
                <span
                  class="block min-w-0 truncate text-sm font-medium"
                  title={homeLinkTitle(props.link)}
                >
                  {homeLinkTitle(props.link)}
                </span>
              </span>
              <Show when={homeLinkRefLine(props.link)}>
                {(ref) => (
                  <span class="block truncate text-xs text-muted-foreground">
                    {ref()}
                  </span>
                )}
              </Show>
              {/* Metadata can carry a bare host or a long sender name. It wraps
                  anywhere, up to two lines, so the date stays visible and no
                  token can widen the row (DITTO-2557). */}
              <span class="mt-0.5 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {meta(props.link)}
              </span>
            </span>
            <ArrowUpRight size={15} class="shrink-0 text-muted-foreground" />
          </a>
          <Show when={props.dismissible}>
            <button
              type="button"
              class={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus}`}
              aria-label={t(msg("Hide {{title}}"), {
                title: homeLinkTitle(props.link),
              })}
              onClick={() =>
                void links.dismiss(props.link.id).catch(() => undefined)
              }
            >
              <X size={15} />
            </button>
          </Show>
        </li>
      )}
    </Show>
  )

  return (
    <Show when={recent().length || missed().length}>
      <section
        class="mt-9"
        aria-labelledby="continue-links-title"
        data-home-links
      >
        <h2
          id="continue-links-title"
          class="mb-3 text-xl font-semibold tracking-tight"
        >
          {t(msg("Links"))}
        </h2>
        {/* An explicit minmax(0, 1fr) track: an implicit auto column grows to
            its widest nowrap title, which made Home wider than a phone
            (DITTO-2557). min-w-0 lets each column shrink below that title. */}
        <div class="grid grid-cols-1 gap-x-8 gap-y-5 min-[850px]:grid-cols-2">
          <Show when={recent().length}>
            <div class="min-w-0">
              <h3 class="text-sm font-semibold text-muted-foreground">
                {t(msg("Recent"))}
              </h3>
              <ul class="divide-y divide-border/70">
                <For each={recent()} keyed={(link) => link.id}>
                  {(link) => <Row link={link()} />}
                </For>
              </ul>
            </div>
          </Show>
          <Show when={missed().length}>
            <div class="min-w-0">
              <h3 class="text-sm font-semibold text-muted-foreground">
                {t(msg("You might have missed"))}
              </h3>
              <ul class="divide-y divide-border/70">
                <For each={missed()} keyed={(link) => link.id}>
                  {(link) => <Row link={link()} dismissible />}
                </For>
              </ul>
            </div>
          </Show>
        </div>
      </section>
    </Show>
  )
}
