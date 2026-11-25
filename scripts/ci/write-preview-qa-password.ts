#!/usr/bin/env bun
/**
 * Trusted CI step (run from the default-branch `.preview-control` checkout):
 * write ONE preview's QA password to a mode-0600 file for the smoke tests that
 * run the PR head's code. Those tests read it through QA_PASSWORD_FILE
 * (previewQAPassword) and never receive PREVIEW_TEST_ACCOUNT_SECRET, which
 * derives every preview's password. A file, not an env var or step output, so
 * the value is never in a log line or step header.
 *
 *   PREVIEW_TEST_ACCOUNT_SECRET=... PR_NUMBER=123 \
 *     bun scripts/ci/write-preview-qa-password.ts "$RUNNER_TEMP/preview-qa-password"
 */
import { writeFileSync } from "node:fs"
import { derivePassword, prScope } from "../preview-test-accounts"

const file = process.argv[2]
const secret = process.env.PREVIEW_TEST_ACCOUNT_SECRET
const pr = Number(process.env.PR_NUMBER)
if (!file || !secret || !Number.isSafeInteger(pr) || pr <= 0) {
  console.error(
    "usage: PREVIEW_TEST_ACCOUNT_SECRET=... PR_NUMBER=<n> write-preview-qa-password.ts <file>"
  )
  process.exit(2)
}
// Exclusive create: refuse an existing file or symlink rather than write the
// password through it (mode only applies to a newly created file).
writeFileSync(file, derivePassword(secret, prScope(pr)) + "\n", {
  mode: 0o600,
  flag: "wx",
})
console.log("preview-qa-password: wrote pr" + pr + "'s password to " + file)
