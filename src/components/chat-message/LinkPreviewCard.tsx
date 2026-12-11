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
  parentDomainFaviconUrl,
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
  /** When true, defers fetching until the streaming message finishes. */
  streaming?: boolean
  /** Optional custom preview fetcher (used in tests). */
  fetcher?: (url: string) => Promise<LinkPreviewData | null>
}

export function LinkPreviewCard(props: LinkPreviewCardProps) {
  const t = useT()

  const initialCached = () =>
    props.fetcher ? undefined : getCachedLinkPreview(props.url.trim())

  const [preview, setPreview] = createSignal<
    LinkPreviewData | null | undefined
  >(initialCached())
  const [imageFailed, setImageFailed] = createSignal(false)
  // Favicon URLs that failed to load. Keyed by URL rather than by attempt,
  // so a favicon that arrives with the preview is still tried after the
  // URL-derived ones failed while it was loading.
  const [failedFavicons, setFailedFavicons] = createSignal<readonly string[]>(
    []
  )
  const markFaviconFailed = (event: Event) => {
    const src = (event.currentTarget as HTMLImageElement).getAttribute("src")
    if (src) setFailedFavicons((failed) => [...failed, src])
  }
  const [copied, setCopied] = createSignal(false)

  let copyResetTimer: ReturnType<typeof setTimeout> | undefined
  let longPressTimer: ReturnType<typeof setTimeout> | undefined
  let pressOrigin: { x: number; y: number } | null = null
  let swallowClick = false

  onCleanup(() => {
    if (copyResetTimer) clearTimeout(copyResetTimer)
    if (longPressTimer) clearTimeout(longPressTimer)
  })

  // Reset image/favicon error flags and fetch (or read cache) whenever url changes.
  createEffect(
    () => ({
      rawUrl: props.url.trim(),
      isStreaming: !!props.streaming,
      customFetcher: props.fetcher,
    }),
    ({ rawUrl, isStreaming, customFetcher }) => {
      setImageFailed(false)
      setFailedFavicons([])

      if (!customFetcher) {
        const cached = getCachedLinkPreview(rawUrl)
        if (cached !== undefined) {
          setPreview(cached)
          return
        }
      }

      if (isStreaming) {
        setPreview(undefined)
        return
      }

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

  const faviconUrl = createMemo(() => {
    const failed = failedFavicons()
    // The site's own icon, then its parent domain's; none left is the globe.
    return [
      preview()?.favicon || fallback().faviconUrl,
      parentDomainFaviconUrl(props.url),
    ].find(
      (candidate): candidate is string =>
        isSafePreviewMediaUrl(candidate) && !failed.includes(candidate!)
    )
  })

  const previewState = createMemo(() => {
    if (hasRichMetadata()) return "loaded"
    if (preview() === undefined) return "loading"
    return "fallback"
  })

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
              <Show
                when={faviconUrl()}
                fallback={<Globe size={16} class="link-preview-globe-icon" />}
              >
                {(iconSrc) => (
                  <img
                    class="link-preview-favicon"
                    src={iconSrc()}
                    alt=""
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    onError={markFaviconFailed}
                  />
                )}
              </Show>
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
            <Show when={ogImageUrl() && faviconUrl()}>
              {(iconSrc) => (
                <img
                  class="link-preview-meta-favicon"
                  src={iconSrc()}
                  alt=""
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  onError={markFaviconFailed}
                />
              )}
            </Show>
            <span class="link-preview-domain-text">{resolvedSiteLabel()}</span>
            <ExternalLink
              size={11}
              class="link-preview-ext-icon"
              aria-hidden="true"
            />
          </span>
        </span>
      </a>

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
