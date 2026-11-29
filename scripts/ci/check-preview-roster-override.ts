/**
 * Preflight for a backend-only (`be-N`) preview: validate the roster override
 * the backend PR forwarded (DITTO-1535) before the lane is provisioned.
 *
 *   PR_BODY='<!-- preview-accounts {...} -->' bun scripts/ci/check-preview-roster-override.ts
 *
 * PR_BODY here is the `<!-- preview-accounts ... -->` block the backend's
 * dispatch extracted from its PR body (empty when it had none). The seed step
 * reads the same variable through the same parser, so what this accepts is
 * what gets minted. A malformed block exits non-zero, so no lane, account or
 * embedding work is created for a request that would otherwise have fallen
 * back to a roster nobody asked for.
 */
import { describeRosterOverride } from "../preview-test-accounts"

try {
  const body = process.env.PR_BODY ?? ""
  if (body.length > 16_384)
    throw new Error(
      "preview-accounts: the override must be at most 16384 characters"
    )
  if (body && !/^<!--\s*preview-accounts\b[\s\S]*-->$/i.test(body))
    throw new Error("preview-accounts: expected one forwarded roster block")
  if (process.env.PREVIEW_ACTION !== "destroy")
    console.log("preview-accounts: " + describeRosterOverride(body))
} catch (error) {
  console.error(
    (error instanceof Error ? error.message : String(error)) +
      " (fix the preview-accounts block in the backend PR body, then push or re-request the preview)"
  )
  process.exit(1)
}
