import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { ComposioApp } from "@/api/composio"
import { activityForProgress } from "@/components/pixel3d/activityFor"
import PixelTyping from "@/components/pixel3d/PixelTyping"
import { useOptionalQueryClient } from "@/lib/autoDecision"
import type { ChatProgressState } from "@/lib/chatProgress"
import {
  type ResolvedProgressIcon,
  resolveProgressAppIcon,
} from "@/lib/progressAppIcons"

interface AgentProgressLineProps {
  progress: ChatProgressState
  ariaLabel?: string
}

const WIPE_OUT_MS = 220

function IconBadge(props: { icon: ResolvedProgressIcon; index: number }) {
  const [imgFailed, setImgFailed] = createSignal(false)
  createEffect(
    () => props.icon.imageUrl,
    () => {
      setImgFailed(false)
    }
  )

  return (
    <span
      class="chat-progress-icon-badge"
      data-testid={`chat-progress-icon-${props.icon.slug}`}
      style={{ "z-index": String(10 - props.index) }}
      title={props.icon.label}
      aria-hidden="true"
    >
      <Show
        when={props.icon.imageUrl && !imgFailed()}
        fallback={
          <span
            class="chat-progress-icon-svg"
            innerHTML={props.icon.svg ?? ""}
          />
        }
      >
        <img
          src={props.icon.imageUrl}
          alt=""
          width={14}
          height={14}
          loading="eager"
          decoding="async"
          onError={() => setImgFailed(true)}
        />
      </Show>
    </span>
  )
}

/**
 * Single-line rolling agent progress bar (Claude Code / Grok / Codex inspired):
 * - Leftmost tiny Pixel doing what the update says (when 3D is available)
 * - Overlapping app icon stack (1 icon or overlapping stack of up to 4)
 * - Left-justified concise summary (3-5 words, single-line even on mobile)
 * - Smooth bottom-up wipe transition between consecutive updates
 * - Gentle muted-gray to bright-white left-to-right shimmer wave
 */
export default function AgentProgressLine(props: AgentProgressLineProps) {
  const queryClient = useOptionalQueryClient()
  const [catalogRev, setCatalogRev] = createSignal(0)

  if (queryClient) {
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      const key = event?.query?.queryKey
      if (Array.isArray(key) && key[0] === "composio-apps") {
        setCatalogRev((n) => n + 1)
      }
    })
    onCleanup(unsubscribe)
  }

  // Read cached Composio app logos without triggering any network fetch.
  const catalogLogoLookup = createMemo(() => {
    catalogRev()
    const map = new Map<string, { name?: string; logo?: string }>()
    if (!queryClient) return map
    const queries = queryClient.getQueriesData<unknown>({
      queryKey: ["composio-apps"],
    })
    for (const [, data] of queries) {
      const list = Array.isArray(data)
        ? data
        : data &&
            typeof data === "object" &&
            Array.isArray((data as { apps?: unknown[] }).apps)
          ? (data as { apps: unknown[] }).apps
          : []
      for (const item of list) {
        if (!item || typeof item !== "object") continue
        const app = item as Partial<ComposioApp> & { logo?: string }
        const slug = typeof app.slug === "string" ? app.slug.toLowerCase() : ""
        const rawLogo =
          typeof app.iconUrl === "string" && app.iconUrl.trim()
            ? app.iconUrl.trim()
            : typeof app.logo === "string" && app.logo.trim()
              ? app.logo.trim()
              : undefined
        if (slug && rawLogo && !map.has(slug)) {
          map.set(slug, { name: app.name, logo: rawLogo })
        }
      }
    }
    return map
  })

  const resolveIcon = (slug: string) => {
    const lookup = catalogLogoLookup()
    return resolveProgressAppIcon(slug, (s) => lookup.get(s))
  }

  // Track outgoing text briefly so consecutive summaries wipe cleanly upward
  // while the new summary fades and rises in from below.
  const [exiting, setExiting] = createSignal<{
    key: number
    summary: string
  } | null>(null)
  let previous: { key: number; summary: string } | null = null
  let exitTimer: ReturnType<typeof setTimeout> | null = null

  createEffect(
    () => [props.progress.updateId, props.progress.summary] as const,
    ([updateId, summary]) => {
      if (previous && previous.summary !== summary) {
        if (exitTimer) clearTimeout(exitTimer)
        setExiting(previous)
        exitTimer = setTimeout(() => {
          setExiting(null)
          exitTimer = null
        }, WIPE_OUT_MS)
      }
      previous = { key: updateId, summary }
    }
  )

  onCleanup(() => {
    if (exitTimer) clearTimeout(exitTimer)
  })

  const hasStructuredProgress = () =>
    Boolean(
      props.progress.detail ||
      (props.progress.step !== undefined && props.progress.total !== undefined)
    )

  const clampedStep = () => {
    const { step, total } = props.progress
    if (step === undefined || total === undefined || total <= 0) return null
    return Math.max(1, Math.min(step, total))
  }

  const progressPercent = () => {
    const step = clampedStep()
    const { total } = props.progress
    if (step === null || total === undefined || total <= 0) return null
    return Math.min(94, Math.max(12, Math.round(((step - 0.15) / total) * 100)))
  }

  return (
    <div
      class={[
        "chat-progress-line not-prose",
        { "has-detail": hasStructuredProgress() },
      ]}
      data-testid="chat-progress-line"
      data-phase={props.progress.phase ?? "working"}
      role="status"
      aria-live="polite"
      aria-label={props.ariaLabel}
    >
      <div class="chat-progress-row">
        <PixelTyping activity={activityForProgress(props.progress)}>
          {undefined}
        </PixelTyping>
        <Show when={props.progress.icons.length > 0}>
          <span
            class="chat-progress-icons"
            data-testid="chat-progress-icons"
            data-count={props.progress.icons.length}
            aria-hidden="true"
          >
            <For each={props.progress.icons}>
              {(slug, index) => (
                <IconBadge icon={resolveIcon(slug)} index={index()} />
              )}
            </For>
          </span>
        </Show>
        <span class="chat-progress-text-track">
          <Show when={exiting()}>
            {(old) => (
              <span
                class="chat-progress-text chat-progress-text-out"
                aria-hidden="true"
              >
                {old().summary}
              </span>
            )}
          </Show>
          <Show when={props.progress} keyed>
            {(current) => (
              <span
                class="chat-progress-text chat-progress-text-in"
                data-testid="chat-progress-summary"
              >
                {current.summary}
              </span>
            )}
          </Show>
        </span>
        <Show when={clampedStep() !== null}>
          <span class="chat-progress-step" data-testid="chat-progress-step">
            {clampedStep()}/{props.progress.total}
          </span>
        </Show>
      </div>
      <Show when={hasStructuredProgress()}>
        <div
          class="chat-progress-bar-track"
          data-testid="chat-progress-bar"
          data-indeterminate={progressPercent() === null ? "true" : undefined}
          role="progressbar"
          aria-valuemin={clampedStep() !== null ? 0 : undefined}
          aria-valuemax={
            clampedStep() !== null ? props.progress.total : undefined
          }
          aria-valuenow={clampedStep() ?? undefined}
          aria-label={props.progress.summary}
        >
          <div
            class={[
              "chat-progress-bar-fill",
              { "is-indeterminate": progressPercent() === null },
            ]}
            data-testid="chat-progress-bar-fill"
            style={
              progressPercent() !== null
                ? { width: `${progressPercent()}%` }
                : undefined
            }
          />
        </div>
      </Show>
      <Show when={props.progress.detail}>
        {(detail) => (
          <p class="chat-progress-detail" data-testid="chat-progress-detail">
            {detail()}
          </p>
        )}
      </Show>
    </div>
  )
}
