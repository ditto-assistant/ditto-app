/**
 * Verified X media attachment limits, validation, and files-as-first-class-context
 * adaptation for Ditto desktop approval cards.
 *
 * Verified against X media docs & OpenAPI v2.175 on 2026-12-05 and aligned with
 * Option 2 local x.com session auth (ditto-app#4831) on 2026-12-08.
 *
 * Security rule: this module handles ONLY file metadata and local context
 * references. Session cookies live strictly in OS secure storage inside
 * Electron main process (`desktop/xLocalAuth.ts`) and are never accepted or
 * emitted here.
 */

export type XMediaCategory =
  | "tweet_image"
  | "tweet_gif"
  | "tweet_video"
  | "amplify_video"
  | "dm_image"
  | "dm_gif"
  | "dm_video"
  | "subtitles"

export type XTargetAction = "post" | "reply" | "quote" | "dm"
export type XAccountTier = "default" | "premium"
export type XFileOrigin = "local_file" | "video_studio" | "chat_attachment"

export interface XCaptionTrack {
  fileId?: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256?: string
  languageCode: string
  displayName?: string
  origin?: XFileOrigin
  videoSlug?: string
}

export interface XMediaAttachmentItem {
  fileId?: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256?: string
  origin?: XFileOrigin
  videoSlug?: string
  mediaCategory?: XMediaCategory
  animated?: boolean
  durationSec?: number
  width?: number
  height?: number
  frames?: number
  altText?: string
  captionTrack?: XCaptionTrack | null
}

export interface XTargetPost {
  action: XTargetAction
  text: string
  targetPostId?: string
  targetHandle?: string
  accountHandle?: string
}

export interface FirstClassFileContext {
  id: string
  name: string
  mimeType: string
  sizeBytes: number
  sha256?: string
  origin?: XFileOrigin
  videoSlug?: string
  animated?: boolean
  durationSec?: number
  width?: number
  height?: number
  frames?: number
  altText?: string
  captionTrack?: XCaptionTrack | null
}

export const X_MEDIA_LIMITS = {
  maxImageBytes: 5 * 1024 * 1024,
  maxImagesPerPost: 4,
  maxGifBytes: 15 * 1024 * 1024,
  maxGifsPerPost: 1,
  recommendedGifMaxWidth: 1280,
  recommendedGifMaxHeight: 1080,
  recommendedGifMaxFrames: 350,
  recommendedGifMaxPixels: 300_000_000,
  maxVideosPerPost: 1,
  minVideoDurationSec: 0.5,
  maxPostVideoBytesDefault: 8 * 1024 * 1024 * 1024,
  maxPostVideoDurationDefaultSec: 20 * 60,
  maxPostVideoBytesPremium: 16 * 1024 * 1024 * 1024,
  maxPostVideoDurationPremiumSec: 125 * 60,
  maxDmVideoBytesDefault: 512 * 1024 * 1024,
  maxDmVideoDurationDefaultSec: 140,
  maxDmVideoBytesPremium: 1024 * 1024 * 1024,
  maxDmVideoDurationPremiumSec: 10 * 60,
  maxAltTextChars: 1000,
  maxSubtitleBytes: 5 * 1024 * 1024,
} as const

const IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
])
const VIDEO_MIMES = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/mp2t",
])
const SUBTITLE_MIMES = new Set([
  "text/srt",
  "text/vtt",
  "text/webvtt",
  "application/x-subrip",
])
const SUBTITLE_LANG_RE = /^[A-Z]{2}$/
const MIXED_MEDIA_ERROR =
  "X posts cannot mix photos, animated GIFs, and videos in one post."

export function formatMediaBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

export function normalizeSubtitleLanguageCode(code: string): string | null {
  const primary = code.trim().split(/[-_]/)[0]?.toUpperCase() ?? ""
  return SUBTITLE_LANG_RE.test(primary) ? primary : null
}

export function mediaTypeLabelForItem(item: XMediaAttachmentItem): string {
  const cat = item.mediaCategory
  if (cat === "tweet_gif" || cat === "dm_gif") return "Animated GIF"
  if (cat === "tweet_video" || cat === "amplify_video" || cat === "dm_video") {
    return "Video"
  }
  if (cat === "tweet_image" || cat === "dm_image") return "Image"
  const mime = item.mimeType.trim().toLowerCase()
  if (mime === "image/gif" && item.animated !== false) return "Animated GIF"
  if (IMAGE_MIMES.has(mime)) return "Image"
  if (VIDEO_MIMES.has(mime)) return "Video"
  return "File"
}

/**
 * Adapts a file arriving through Ditto's files-as-first-class-context path
 * into an XMediaAttachmentItem without uploading bytes to Ditto cloud.
 */
export function fromFirstClassFileContext(
  file: FirstClassFileContext,
  action: XTargetAction = "post"
): XMediaAttachmentItem {
  const mime = file.mimeType.trim().toLowerCase()
  const isDm = action === "dm"
  let mediaCategory: XMediaCategory | undefined
  // Treat image/gif as an animated GIF unless the caller explicitly marks animated: false.
  if (mime === "image/gif" && file.animated !== false) {
    mediaCategory = isDm ? "dm_gif" : "tweet_gif"
  } else if (IMAGE_MIMES.has(mime)) {
    mediaCategory = isDm ? "dm_image" : "tweet_image"
  } else if (VIDEO_MIMES.has(mime)) {
    mediaCategory = isDm ? "dm_video" : "tweet_video"
  }
  return {
    fileId: file.id,
    fileName: file.name,
    mimeType: mime,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    origin: file.origin ?? "local_file",
    videoSlug: file.videoSlug,
    mediaCategory,
    animated: file.animated,
    durationSec: file.durationSec,
    width: file.width,
    height: file.height,
    frames: file.frames,
    altText: file.altText,
    captionTrack: file.captionTrack ?? null,
  }
}

export interface XMediaValidationResult {
  valid: boolean
  errors: string[]
  warnings: string[]
}

export function validateXMediaAttachments(
  items: readonly XMediaAttachmentItem[],
  action: XTargetAction = "post",
  tier: XAccountTier = "default"
): XMediaValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  if (items.length === 0) {
    return {
      valid: false,
      errors: ["Attach at least one image, GIF, or video."],
      warnings,
    }
  }

  let firstKind: "image" | "gif" | "video" | null = null
  let images = 0
  let gifs = 0
  let videos = 0

  for (const item of items) {
    const name = item.fileName.trim() || "attachment"
    const mime = item.mimeType.trim().toLowerCase()
    if (
      item.mediaCategory &&
      item.mediaCategory.startsWith("dm_") !== (action === "dm")
    ) {
      errors.push(
        `${name}: ${item.mediaCategory} cannot be used for an X ${action === "dm" ? "DM" : "Post"}.`
      )
      continue
    }
    if (!Number.isFinite(item.sizeBytes) || item.sizeBytes <= 0) {
      errors.push(`${name}: file size must be greater than 0 bytes.`)
      continue
    }

    let kind: "image" | "gif" | "video" | null = null
    if (item.mediaCategory) {
      if (
        item.mediaCategory === "tweet_gif" ||
        item.mediaCategory === "dm_gif"
      ) {
        kind = "gif"
      } else if (
        item.mediaCategory === "tweet_image" ||
        item.mediaCategory === "dm_image"
      ) {
        kind = "image"
      } else if (
        item.mediaCategory === "tweet_video" ||
        item.mediaCategory === "amplify_video" ||
        item.mediaCategory === "dm_video"
      ) {
        kind = "video"
      } else {
        errors.push(
          `${name}: unsupported X media category (${item.mediaCategory}).`
        )
        continue
      }
    } else if (mime === "image/gif" && item.animated !== false) {
      kind = "gif"
    } else if (IMAGE_MIMES.has(mime)) {
      kind = "image"
    } else if (VIDEO_MIMES.has(mime)) {
      kind = "video"
    }

    if (!kind) {
      errors.push(`${name}: unsupported X media type (${item.mimeType}).`)
      continue
    }

    if (kind === "image" && !IMAGE_MIMES.has(mime)) {
      errors.push(
        `${name}: unsupported image MIME type (${item.mimeType})${item.mediaCategory ? ` for ${item.mediaCategory}` : ""}.`
      )
      continue
    }
    if (kind === "gif" && mime !== "image/gif") {
      errors.push(
        `${name}: animated GIF category requires image/gif (got ${item.mimeType}).`
      )
      continue
    }
    if (kind === "video" && !VIDEO_MIMES.has(mime)) {
      errors.push(
        `${name}: unsupported video MIME type (${item.mimeType})${item.mediaCategory ? ` for ${item.mediaCategory}` : ""}.`
      )
      continue
    }

    if (
      firstKind &&
      firstKind !== kind &&
      !errors.includes(MIXED_MEDIA_ERROR)
    ) {
      errors.push(MIXED_MEDIA_ERROR)
    }
    firstKind = kind

    if (kind === "image") {
      images++
      if (item.sizeBytes > X_MEDIA_LIMITS.maxImageBytes) {
        errors.push(
          `${name} (${formatMediaBytes(item.sizeBytes)}) exceeds X's 5 MB image limit.`
        )
      }
      if (item.captionTrack) {
        errors.push(`${name}: SRT/VTT captions are only supported for videos.`)
      }
    } else if (kind === "gif") {
      gifs++
      if (item.sizeBytes > X_MEDIA_LIMITS.maxGifBytes) {
        errors.push(
          `${name} (${formatMediaBytes(item.sizeBytes)}) exceeds X's 15 MB GIF limit.`
        )
      }
      if (item.captionTrack) {
        errors.push(`${name}: SRT/VTT captions are only supported for videos.`)
      }
      if (
        (item.width && item.width > X_MEDIA_LIMITS.recommendedGifMaxWidth) ||
        (item.height && item.height > X_MEDIA_LIMITS.recommendedGifMaxHeight)
      ) {
        warnings.push(
          `${name} exceeds X's recommended GIF resolution of 1280x1080.`
        )
      }
      if (item.frames && item.frames > X_MEDIA_LIMITS.recommendedGifMaxFrames) {
        warnings.push(
          `${name} has ${item.frames} frames (X recommends <= 350 frames).`
        )
      }
      if (
        item.width &&
        item.height &&
        item.frames &&
        item.width * item.height * item.frames >
          X_MEDIA_LIMITS.recommendedGifMaxPixels
      ) {
        warnings.push(
          `${name} exceeds X's recommended 300M total pixel budget for animated GIFs.`
        )
      }
    } else if (kind === "video") {
      videos++
      const isDm = action === "dm" || item.mediaCategory === "dm_video"
      const maxBytes = isDm
        ? tier === "premium"
          ? X_MEDIA_LIMITS.maxDmVideoBytesPremium
          : X_MEDIA_LIMITS.maxDmVideoBytesDefault
        : tier === "premium"
          ? X_MEDIA_LIMITS.maxPostVideoBytesPremium
          : X_MEDIA_LIMITS.maxPostVideoBytesDefault
      const maxDur = isDm
        ? tier === "premium"
          ? X_MEDIA_LIMITS.maxDmVideoDurationPremiumSec
          : X_MEDIA_LIMITS.maxDmVideoDurationDefaultSec
        : tier === "premium"
          ? X_MEDIA_LIMITS.maxPostVideoDurationPremiumSec
          : X_MEDIA_LIMITS.maxPostVideoDurationDefaultSec
      if (item.sizeBytes > maxBytes) {
        errors.push(
          `${name} (${formatMediaBytes(item.sizeBytes)}) exceeds X's ${formatMediaBytes(maxBytes)} video limit.`
        )
      }
      if (item.durationSec !== undefined) {
        if (
          typeof item.durationSec !== "number" ||
          !Number.isFinite(item.durationSec) ||
          item.durationSec < 0
        ) {
          errors.push(`${name}: video duration must be a non-negative number.`)
        } else if (
          item.durationSec > 0 &&
          item.durationSec < X_MEDIA_LIMITS.minVideoDurationSec
        ) {
          errors.push(
            `${name} is shorter than X's 0.5s minimum video duration.`
          )
        } else if (item.durationSec > maxDur) {
          errors.push(
            `${name} (${Math.round(item.durationSec)}s) exceeds X's ${maxDur}s video duration limit.`
          )
        }
      }
      if (item.captionTrack) {
        if (isDm) {
          errors.push(
            `${name}: X caption tracks are supported for Post videos (TweetVideo), not DM videos.`
          )
        }
        const capMime = item.captionTrack.mimeType.trim().toLowerCase()
        if (!SUBTITLE_MIMES.has(capMime)) {
          errors.push(
            `${item.captionTrack.fileName}: unsupported caption type (${item.captionTrack.mimeType}).`
          )
        }
        if (!normalizeSubtitleLanguageCode(item.captionTrack.languageCode)) {
          errors.push(
            `${item.captionTrack.fileName}: language code must be a 2-letter BCP-47 code (e.g. EN).`
          )
        }
        if (
          item.captionTrack.sizeBytes <= 0 ||
          item.captionTrack.sizeBytes > X_MEDIA_LIMITS.maxSubtitleBytes
        ) {
          errors.push(
            `${item.captionTrack.fileName}: caption file must be between 1 B and 5 MB.`
          )
        }
      }
    }

    if (item.altText && item.altText.trim().length > 0) {
      if (kind === "video") {
        errors.push(
          `${name}: alt text is for images/GIFs; use an SRT caption track for video.`
        )
      } else if (
        [...item.altText.trim()].length > X_MEDIA_LIMITS.maxAltTextChars
      ) {
        errors.push(
          `${name}: alt text exceeds X's ${X_MEDIA_LIMITS.maxAltTextChars}-character limit.`
        )
      }
    }
  }

  if (images > X_MEDIA_LIMITS.maxImagesPerPost) {
    errors.push(`X posts support at most 4 photos (attached ${images}).`)
  }
  if (gifs > X_MEDIA_LIMITS.maxGifsPerPost) {
    errors.push(`X posts support at most 1 animated GIF (attached ${gifs}).`)
  }
  if (videos > X_MEDIA_LIMITS.maxVideosPerPost) {
    errors.push(`X posts support at most 1 video (attached ${videos}).`)
  }

  return { valid: errors.length === 0, errors, warnings }
}
