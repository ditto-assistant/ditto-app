import { msg, type TranslateFn } from "@/i18n"
import { DittoHTTPError } from "@/types/errors"
import type { UserFacingError } from "./userFacingError"

type Verdict = Omit<
  UserFacingError,
  "code" | "status" | "referenceId" | "technical"
>

function paramsOf(error: unknown): Record<string, unknown> | undefined {
  const payload =
    error instanceof DittoHTTPError
      ? error.payload
      : error && typeof error === "object"
        ? error
        : undefined
  const params =
    payload && typeof payload === "object"
      ? (payload as { params?: unknown }).params
      : undefined
  return params && typeof params === "object" && !Array.isArray(params)
    ? (params as Record<string, unknown>)
    : undefined
}

/** A short, single-line name from `params`, or undefined. */
function shortParam(error: unknown, key: string): string | undefined {
  const value = paramsOf(error)?.[key]
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed && trimmed.length <= 80 && !/[\r\n]/.test(trimmed)
    ? trimmed
    : undefined
}

/**
 * Space templates (DITTO-1589) and the Space capacity codes a template spawn
 * shares with creating a Space. Copy is fixed per code; only the workflow's
 * own name is read from `params`. The secret paths of
 * `template_contains_secret` are listed by the publish dialog itself
 * (templateSecretFindingPaths), never here.
 */
export function spaceTemplateRefusal(
  error: unknown,
  code: string | undefined,
  t: TranslateFn
): Verdict | undefined {
  switch (code) {
    case "template_not_found":
      return {
        title: t(msg("This template isn't available")),
        message: t(
          msg("It may have been removed, or you no longer have access to it.")
        ),
        retryable: false,
        reportable: false,
      }
    case "template_retired":
      return {
        title: t(msg("This template is no longer offered")),
        message: t(
          msg(
            "Its owner stopped offering it. Spaces made from it earlier keep working."
          )
        ),
        retryable: false,
        reportable: false,
      }
    case "template_source_archived":
      return {
        title: t(msg("The Space behind this template is archived")),
        message: t(
          msg("Unarchive that Space to publish or use its template again.")
        ),
        retryable: false,
        reportable: false,
      }
    case "template_source_encrypted":
      return {
        title: t(msg("Encrypted Spaces can't become templates")),
        message: t(
          msg(
            "A template keeps a readable copy of the Space, and this Space's content is encrypted."
          )
        ),
        retryable: false,
        reportable: false,
      }
    case "template_company_visibility_unavailable":
      return {
        title: t(msg("Only organization Spaces can be shared with one")),
        message: t(
          msg(
            "This Space isn't owned by an organization. Choose Private instead."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "template_contains_secret":
      return {
        title: t(msg("This Space contains something that looks like a secret")),
        message: t(
          msg(
            "Remove the keys or passwords Ditto found, then publish again. Nothing was published."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "template_too_large":
      return {
        title: t(msg("This Space is too large for a template")),
        message: t(
          msg(
            "Remove some agents, docs or workflows from the Space, then try again."
          )
        ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "template_workflow_unsupported": {
      const workflow = shortParam(error, "workflow")
      return {
        title: t(msg("A workflow can't be copied")),
        message: workflow
          ? t(
              msg(
                "“{{workflow}}” runs a workflow you don't own. Remove that step, then try again."
              ),
              { workflow }
            )
          : t(
              msg(
                "One of its workflows runs a workflow you don't own. Remove that step, then try again."
              )
            ),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    }
    case "template_input_invalid":
      return {
        title: t(msg("Check the template's details")),
        message: t(msg("Check the name and version, then try again.")),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    case "template_workflow_limit":
      return {
        title: t(msg("You're at your workflow or schedule limit")),
        message: t(
          msg(
            "Remove a workflow or schedule you no longer use, then try again."
          )
        ),
        retryable: false,
        reportable: false,
      }
    case "idempotency_conflict":
      // Other operations use this code too, so the copy names none.
      return {
        title: t(msg("This request changed since you sent it")),
        message: t(msg("Check the details, then try again.")),
        // A caller that can retry with a new key (template spawn) offers it;
        // without an onRetry, notifyError shows no button.
        action: "retry",
        retryable: true,
        reportable: false,
      }
    case "organization_manager_required":
      return {
        title: t(msg("Only organization owners and admins can do this")),
        message: t(msg("Create the Space in Personal instead.")),
        action: "fix_input",
        retryable: false,
        reportable: false,
      }
    // Spaces are unlimited on every plan (DITTO-2668). The backend sends this
    // only while a plan still limits Spaces (an older backend, mid-rollout),
    // and then the upgrade advice is accurate.
    case "space_limit_reached":
      return {
        title: t(msg("You've reached your Space limit")),
        message: t(
          msg(
            "Upgrade your plan, or archive a Space you no longer use, then try again."
          )
        ),
        action: "upgrade",
        retryable: false,
        reportable: false,
      }
    case "resource_limit_reached":
      return {
        title: t(msg("You've reached a plan limit")),
        message: t(
          msg("Upgrade your plan, or remove something you no longer use.")
        ),
        action: "upgrade",
        retryable: false,
        reportable: false,
      }
    default:
      return undefined
  }
}
