import { msg, type TranslateFn } from "@/i18n"

/**
 * Why a passport import job failed, written for the person. The job's own
 * `error` can hold parser text, filenames or excerpts of the export, so it is
 * only matched against known server categories and never shown.
 */
export function importJobErrorMessage(
  reason: string,
  vendor: string,
  t: TranslateFn
): string {
  if (reason === "job timed out") return t(msg("This import timed out."))
  if (reason.includes("This export is too large")) {
    return t(
      msg("The expanded archive is too large. Split it into smaller exports.")
    )
  }
  if (reason.includes("parse failed")) {
    return vendor === "paste"
      ? t(
          msg(
            "Ditto couldn’t find memories in this JSON. Check that it matches the format above."
          )
        )
      : t(
          msg(
            "Ditto couldn’t read this export. Check the source and use an unchanged export."
          )
        )
  }
  return t(msg("Ditto couldn’t finish this import."))
}

/** Why a passport export job failed. The same rule: never show its `error`. */
export function exportJobErrorMessage(reason: string, t: TranslateFn): string {
  if (reason === "job timed out") {
    return t(
      msg(
        "Export is taking longer than expected and may be temporarily unavailable. Please try again in a few minutes."
      )
    )
  }
  if (reason.includes("workspace access revoked")) {
    return t(
      msg(
        "This workspace is unavailable or you no longer have access. Choose another workspace before exporting."
      )
    )
  }
  return t(
    msg("Ditto couldn’t finish this export. Try again in a few minutes.")
  )
}
