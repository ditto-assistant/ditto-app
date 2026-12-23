import { msg, type TranslateFn } from "@/i18n"
import type { UserFacingError } from "./userFacingError"

type Verdict = Omit<
  UserFacingError,
  "code" | "status" | "referenceId" | "technical"
>

const fix = (title: string, message: string): Verdict => ({
  title,
  message,
  action: "fix_input",
  retryable: false,
  reportable: false,
})

const refused = (title: string, message: string): Verdict => ({
  title,
  message,
  retryable: false,
  reportable: false,
})

/**
 * Plugin-store import refusals (DITTO-1580, backend pkg/api/v5/plugins.go).
 * Copy is fixed per code; the backend's message is never shown. A refused
 * preview, install or update changes nothing, so none of them says otherwise.
 */
export function pluginRefusal(
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "plugin_source_invalid":
      return fix(
        t(msg("Check the repository link")),
        t(
          msg(
            "Ditto reads public GitHub repositories. Enter owner/repo or a github.com link, then preview it again."
          )
        )
      )
    case "plugin_source_not_found":
      return fix(
        t(msg("Repository not found")),
        t(msg("Check the link, and that the repository is public."))
      )
    case "plugin_source_empty":
      return fix(
        t(msg("Nothing to import there")),
        t(
          msg(
            "Ditto found no plugin marketplace, plugin manifest or SKILL.md at that location. Try the repository's root."
          )
        )
      )
    case "plugin_source_too_large":
      return refused(
        t(msg("That repository is too large")),
        t(msg("Ditto can't import from a repository this size."))
      )
    case "plugin_source_unavailable":
      return {
        title: t(msg("GitHub couldn't be read")),
        message: t(msg("Try again in a minute.")),
        action: "retry",
        retryable: true,
        reportable: false,
      }
    case "plugin_unknown":
      return fix(
        t(msg("That plugin isn't listed there")),
        t(msg("Preview the repository again and choose from its list."))
      )
    case "plugin_not_importable":
      return refused(
        t(msg("No skills Ditto can import yet")),
        t(msg("The review lists why each part of this plugin was left out."))
      )
    case "plugin_already_installed":
      return refused(
        t(msg("Already installed")),
        t(
          msg(
            "A plugin with this name is installed here. Check it for updates instead."
          )
        )
      )
    case "plugin_limit":
      return refused(
        t(msg("Plugin limit reached")),
        t(msg("Up to 32 plugins can be installed here. Remove one first."))
      )
    case "plugin_reinstall_required":
      return refused(
        t(msg("Review this update as a new install")),
        t(
          msg(
            "It changes an MCP server host, adds code, or changes the publisher or licence."
          )
        )
      )
    case "plugin_changed":
      return refused(
        t(msg("The plugin changed since you reviewed it")),
        t(msg("Review the latest version before installing it."))
      )
    default:
      return undefined
  }
}
