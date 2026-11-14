import { msg } from "@/i18n"
import type { WeekTone } from "./weekMusic"

export const TONE_LABEL: Record<WeekTone, string> = {
  calm: msg("Calm"),
  joyful: msg("Joyful"),
  tense: msg("Tense"),
  chaotic: msg("Chaotic"),
}

export const toneColor = (tone: WeekTone | null) =>
  tone ? `var(--week-${tone})` : "var(--week-rest)"

const noon = (date: string) => new Date(`${date}T12:00:00Z`)

export const weekdayShort = (date: string) =>
  noon(date).toLocaleDateString(undefined, {
    weekday: "short",
    timeZone: "UTC",
  })

export const weekdayLong = (date: string) =>
  noon(date).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Phones get the share sheet (save to Files, AirDrop, a DAW); desktops get a
 * plain download, which is what a desktop user expects from "Export".
 */
export async function shareOrDownload(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type })
  const nav = navigator as Navigator & {
    canShare?: (data: { files: File[] }) => boolean
  }
  const touch =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  if (touch && nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: name })
      return "shared" as const
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError")
        return "cancelled" as const
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return "downloaded" as const
}

/** The player's identity for a week: same graph, same window. */
export const weekKey = (week: { kgID: string; from: string }) =>
  `${week.kgID}|${week.from}`
