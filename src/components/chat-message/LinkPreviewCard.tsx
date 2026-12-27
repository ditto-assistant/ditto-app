import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  Show,
} from "solid-js"
import { Check, Copy, ExternalLink, Globe } from "lucide-solid"
import {
  fetchLinkPreview,
  forgetFailedLinkPreview,
  getCachedLinkPreview,
  type LinkPreviewData,
} from "@/api/linkPreview"
import { msg, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import {
  buildCompactLinkFallback,
  isCustomLinkLabel,
  isSafePreviewMediaUrl,
} from "@/lib/linkPreview"
import { toast } from "@/lib/toast"
import "./LinkPreviewCard.css"

const LONG_PRESS_MS = 480
const LONG_PRESS_MOVE_PX = 8

export interface LinkPreviewCardProps {
  /** Full original URL (always preserved for open & copy actions). */
  url: string
  /** Optional custom markdown link label used as title fallback. */
  label?: string
  /** When true, a preview cannot be asked for until the message finishes. */
  streaming?: boolean
  /** Optional custom preview fetcher (used in tests). */
  fetcher?: (url: string) => Promise<LinkPreviewData | null>
}

/**
 * A link as a card. The card itself loads nothing: the page's title and image
 * come only after the person asks for them with "Show preview".
 */
export function LinkPreviewCard(props: LinkPreviewCardProps) {
  const t = useT()

  const initialCached = () =>
    props.fetcher ? undefined : getCachedLinkPreview(props.url.trim())

  const [preview, setPreview] = createSignal<
    LinkPreviewData | null | undefined
  >(initialCached())
  // The address the person asked to preview; another address asks again.
  // Each press is a new object, so asking again after a failure works.
  const [requested, setRequested] = createSignal<{ url: string } | null>(null)
  const isRequested = () => requested()?.url === props.url.trim()
  const [imageFailed, setImageFailed] = createSignal(false)
  const [copied, setCopied] = createSignal(false)

  let cardLink: HTMLAnchorElement | undefined
  let copyResetTimer: ReturnType<typeof setTimeout> | undefined
  let longPressTimer: ReturnType<typeof setTimeout> | undefined
  let pressOrigin: { x: number; y: number } | null = null
  let swallowClick = false

  onCleanup(() => {
    if (copyResetTimer) clearTimeout(copyResetTimer)
    if (longPressTimer) clearTimeout(longPressTimer)
  })

  // Read the cache whenever url changes; fetch only for the address asked for.
  createEffect(
    () => ({
      rawUrl: props.url.trim(),
      mayFetch: isRequested() && !props.streaming,
      customFetcher: props.fetcher,
    }),
    ({ rawUrl, mayFetch, customFetcher }) => {
      setImageFailed(false)

      if (!customFetcher) {
        const cached = getCachedLinkPreview(rawUrl)
        if (cached !== undefined) {
          setPreview(cached)
          return
        }
      }

      setPreview(undefined)
      if (!mayFetch) return

      let cancelled = false
      const controller = new AbortController()
      const run = customFetcher
        ? customFetcher(rawUrl)
        : fetchLinkPreview(rawUrl, { signal: controller.signal })

      run
        .then((data) => {
          if (!cancelled) setPreview(data)
        })
        .catch(() => {
          if (!cancelled) setPreview(null)
        })

      return () => {
        cancelled = true
        controller.abort()
      }
    }
  )

  const fallback = createMemo(() =>
    buildCompactLinkFallback(props.url, props.label)
  )

  const hasRichMetadata = createMemo(() => {
    const data = preview()
    if (!data || !data.fetched) return false
    return !!(data.title || data.description || data.image)
  })

  const resolvedTitle = createMemo(() => {
    const data = preview()
    if (data?.title) return data.title
    if (isCustomLinkLabel(props.label, props.url)) return props.label!.trim()
    return fallback().title
  })

  const resolvedDescription = createMemo(() => {
    const data = preview()
    if (data?.description && data.description !== resolvedTitle()) {
      return data.description
    }
    const sub = fallback().subtitle
    if (sub && sub !== resolvedTitle()) return sub
    return undefined
  })

  const resolvedDomain = createMemo(() => {
    const data = preview()
    return data?.domain || fallback().domain
  })

  const resolvedSiteLabel = createMemo(() => {
    const data = preview()
    if (data?.siteName && data.siteName.toLowerCase() !== resolvedDomain()) {
      return `${data.siteName} · ${resolvedDomain()}`
    }
    return resolvedDomain()
  })

  const intentBadge = createMemo(() => {
    const data = preview()
    return data?.intentAction || fallback().intentBadge
  })

  const ogImageUrl = createMemo(() => {
    if (imageFailed()) return undefined
    const candidate = preview()?.image
    return isSafePreviewMediaUrl(candidate) ? candidate : undefined
  })

  const previewState = createMemo(() => {
    if (hasRichMetadata()) return "loaded"
    if (preview() === null || preview()) return "fallback"
    return isRequested() ? "loading" : "idle"
  })

  const handleShowPreview = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // This button goes away; keep the focus in the card.
    cardLink?.focus({ preventScroll: true })
    const url = props.url.trim()
    forgetFailedLinkPreview(url)
    setRequested({ url })
  }

  const copyFullUrl = async () => {
    const ok = await copyTextToClipboard(props.url)
    if (!ok) {
      toast.error(t(msg("Failed to copy link")))
      return
    }
    triggerHaptic(HapticPattern.Light)
    setCopied(true)
    toast.success(t(msg("Link copied")))
    if (copyResetTimer) clearTimeout(copyResetTimer)
    copyResetTimer = setTimeout(() => setCopied(false), 1800)
  }

  const handleCopyClick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    void copyFullUrl()
  }

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = undefined
    }
    pressOrigin = null
  }

  const handlePointerDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return
    e.stopPropagation()
    clearLongPress()
    swallowClick = false
    pressOrigin = { x: e.clientX, y: e.clientY }
    longPressTimer = setTimeout(() => {
      longPressTimer = undefined
      pressOrigin = null
      swallowClick = true
      void copyFullUrl()
    }, LONG_PRESS_MS)
  }

  const handlePointerMove = (e: PointerEvent) => {
    if (!pressOrigin) return
    const dx = Math.abs(e.clientX - pressOrigin.x)
    const dy = Math.abs(e.clientY - pressOrigin.y)
    if (dx > LONG_PRESS_MOVE_PX || dy > LONG_PRESS_MOVE_PX) {
      clearLongPress()
    }
  }

  const handleAnchorClick = (e: MouseEvent) => {
    if (swallowClick) {
      swallowClick = false
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return (
    <span
      class={`link-preview-card-wrap link-preview-state-${previewState()}`}
      data-testid="link-preview-card"
      data-link-url={props.url}
      data-preview-state={previewState()}
    >
      <a
        ref={(element) => {
          cardLink = element
        }}
        class={`link-preview-card${hasRichMetadata() ? " is-rich" : " is-compact"}`}
        href={props.url}
        target="_blank"
        rel="noopener noreferrer"
        title={props.url}
        aria-label={`${resolvedTitle()} (${resolvedDomain()})`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onClick={handleAnchorClick}
        onContextMenu={(e) => e.preventDefault()}
        style={{ "-webkit-touch-callout": "none" }}
      >
        <Show
          when={ogImageUrl()}
          fallback={
            <span class="link-preview-icon-box" aria-hidden="true">
              {/* Our own icon, so the card itself loads nothing. */}
              <Globe size={16} class="link-preview-globe-icon" />
            </span>
          }
        >
          {(imgSrc) => (
            <span class="link-preview-thumb-box" aria-hidden="true">
              <img
                class="link-preview-thumb"
                src={imgSrc()}
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                onError={() => setImageFailed(true)}
              />
            </span>
          )}
        </Show>

        <span class="link-preview-body">
          <Show when={intentBadge()}>
            {(badge) => (
              <span
                class="link-preview-intent-badge"
                data-testid="link-preview-intent-badge"
              >
                {badge()}
              </span>
            )}
          </Show>
          <span class="link-preview-title" data-testid="link-preview-title">
            {resolvedTitle()}
          </span>
          <Show when={resolvedDescription()}>
            {(desc) => (
              <span
                class="link-preview-description"
                data-testid="link-preview-description"
              >
                {desc()}
              </span>
            )}
          </Show>
          <span class="link-preview-meta" data-testid="link-preview-domain">
            <span class="link-preview-domain-text">{resolvedSiteLabel()}</span>
            <ExternalLink
              size={11}
              class="link-preview-ext-icon"
              aria-hidden="true"
            />
          </span>
        </span>
      </a>

      <Show
        when={!props.streaming && ["idle", "fallback"].includes(previewState())}
      >
        <button
          type="button"
          class="link-preview-show-btn"
          data-testid="link-preview-show"
          title={t(msg("Load this page's title and image"))}
          onClick={handleShowPreview}
        >
          {t(msg("Show preview"))}
        </button>
      </Show>

      <button
        type="button"
        class={`link-preview-copy-btn${copied() ? " is-copied" : ""}`}
        data-testid="link-preview-copy"
        aria-label={copied() ? t(msg("Copied link")) : t(msg("Copy link"))}
        title={t(msg("Copy full URL"))}
        onClick={handleCopyClick}
      >
        <Show when={copied()} fallback={<Copy size={13} aria-hidden="true" />}>
          <Check size={13} aria-hidden="true" />
        </Show>
      </button>
    </span>
  )
}

export default LinkPreviewCard
