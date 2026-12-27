// Decide whether a waiting Mac release build is already replaced by a newer one.
//
// Desktop releases build one at a time, and merges can arrive faster than that.
// Installed apps only ever move to the latest version, so when a newer stable
// Mac release is already waiting in the queue, this one can be skipped.
//
// Usage: node scripts/desktop-release-superseded.mjs <version> <run id> <runs.json>
// <runs.json> is GitHub's "list workflow runs" reply for desktop-release.yml.
// Prints the newer version, or nothing when this build must run.
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

// Set by run-name in desktop-release.yml, for signed stable Mac releases only.
const TITLE =
  /^Desktop Release v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/
const compare = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(BigInt))
  const i = x.findIndex((part, index) => part !== y[index])
  return i === -1 ? 0 : x[i] > y[i] ? 1 : -1
}

export function newerQueuedVersion(version, runId, runs) {
  if (!TITLE.test(`Desktop Release v${version}`))
    throw new Error("Expected a stable desktop version")
  return runs
    .filter(
      (run) =>
        String(run.id) !== String(runId) &&
        run.status !== "completed" &&
        run.event === "workflow_dispatch" &&
        run.head_branch === "main"
    )
    .map((run) => TITLE.exec(run.display_title ?? "")?.[1])
    .filter((queued) => queued && compare(queued, version) > 0)
    .sort(compare)
    .at(-1)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version, runId, file] = process.argv.slice(2)
  const { workflow_runs: runs } = JSON.parse(readFileSync(file, "utf8"))
  console.log(newerQueuedVersion(version, runId, runs) ?? "")
}
