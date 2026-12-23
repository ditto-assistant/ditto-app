import { msg } from "@/i18n"

type Descriptor = ReturnType<typeof msg>

/** Video Studio's loudness target, from the demo-video pipeline. */
export const TARGET_LUFS = -16
export const LUFS_TOLERANCE = 0.5

/**
 * SRT captions as WebVTT for a `<track>`: a header, and `.` instead of `,`
 * before the milliseconds in each timing line. Cue numbers are kept; WebVTT
 * reads them as cue identifiers.
 */
export function srtToVtt(srt: string): string {
  const body = srt
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .replace(
      /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
      "$1.$2 --> $3.$4"
    )
    .trim()
  return `WEBVTT\n\n${body}\n`
}

/** 61.5 → "1:02"; 3725 → "1:02:05"; null when unknown. */
export function formatDuration(
  seconds: number | null | undefined
): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

export function lufsOnTarget(lufs: number | null | undefined): boolean {
  return (
    lufs != null &&
    Number.isFinite(lufs) &&
    Math.abs(lufs - TARGET_LUFS) <= LUFS_TOLERANCE
  )
}

/** "launch-bulk-invoicing" → "Launch bulk invoicing". */
export function titleFromSlug(slug: string): string {
  const words = slug.split("-").filter(Boolean).join(" ")
  return words ? words[0].toUpperCase() + words.slice(1) : slug
}

/** What each job tool is doing, in the user's terms. */
export function jobLabel(tool: string): Descriptor {
  switch (tool) {
    case "video_sim_start":
      return msg("Starting the simulator")
    case "video_scene_record":
      return msg("Recording scenes")
    case "video_voice_render":
      return msg("Rendering narration")
    case "video_music_render":
      return msg("Rendering music")
    case "video_cut_build":
      return msg("Building the cut")
    case "video_deliver":
      return msg("Delivering to Library")
    default:
      return msg("Working")
  }
}

/**
 * Copy for the video tool codes the Studio view can explain. Anything else
 * goes through notifyError, which never shows the raw message.
 */
export function videoErrorCopy(code: string): Descriptor | null {
  switch (code) {
    case "video_studio_disabled":
      return msg("Video Studio is off on this Mac. Turn it on in setup.")
    case "local_stopped":
      return msg(
        "Local STOP is on, so Video Studio is paused. Resume it in Safety to continue."
      )
    case "video_dependency_missing":
      return msg(
        "A local tool is missing. Open setup to copy its install command."
      )
    case "video_auth_required":
      return msg("Sign in to Ditto Desktop again to deliver to your Library.")
    case "video_too_large":
      return msg("The cut is larger than the 25 MiB Library limit.")
    case "video_input_missing":
      return msg("This video has no finished cut yet.")
    case "video_repo_not_registered":
      return msg("That checkout is no longer registered on this Mac.")
    case "video_job_busy":
      return msg(
        "Four video jobs are already running. Try again when one ends."
      )
    case "video_job_cancelled":
      return msg("Cancelled.")
    case "video_job_timeout":
      return msg("Stopped after 30 minutes.")
    case "video_deliver_failed":
      return msg("The Library upload failed. Try again.")
    default:
      return null
  }
}
