export type LinkedService = "platform" | "admin" | "landing" | "backroom"
export type ServiceArtifact = { url: string; sha: string }
export type ServiceSelection = {
  console: string
  landing?: string
  backroom?: string
}
export type BuildCheck = {
  name: string
  head_sha: string
  conclusion: string | null
  completed_at?: string | null
  app?: { slug?: string }
  output?: { summary?: string | null; text?: string | null }
}

/** Check runs paginate independently of commit identity. Old, successful
 * Workers builds can follow hundreds of newer GitHub workflow checks. */
export async function loadBuildChecks(
  readPage: (page: number) => Promise<{ check_runs: BuildCheck[] }>
): Promise<BuildCheck[]> {
  const all: BuildCheck[] = []
  for (let page = 1; ; page++) {
    const { check_runs } = await readPage(page)
    all.push(...check_runs)
    if (check_runs.length < 100) return all
  }
}

export function parseServiceSelection(title: string): ServiceSelection {
  const selected: ServiceSelection = { console: "main" }
  const seen = new Set<string>()
  for (const match of title.matchAll(
    /\[(console|landing|backroom):([^\]]*)\]/g
  )) {
    const name = match[1] as keyof ServiceSelection
    const ref = match[2].trim()
    if (seen.has(name)) throw new Error(`Use exactly one [${name}:ref] marker`)
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(ref) || ref.includes(".."))
      throw new Error(`Invalid ${name} ref`)
    seen.add(name)
    selected[name] = ref
  }
  return selected
}

export function artifactFromChecks(
  service: LinkedService,
  sha: string,
  checks: BuildCheck[]
): ServiceArtifact {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Expected full commit SHA")
  const name =
    service === "landing"
      ? "Deploy Preview"
      : `Workers Builds: ${service === "platform" || service === "admin" ? "console-" : ""}${service}`
  const publisher =
    service === "landing" ? "github-actions" : "cloudflare-workers-and-pages"
  const latest = checks
    .filter(
      (check) =>
        check.head_sha === sha &&
        check.name === name &&
        check.app?.slug === publisher
    )
    .sort((a, b) =>
      (b.completed_at ?? "").localeCompare(a.completed_at ?? "")
    )[0]
  if (!latest || latest.conclusion !== "success")
    throw new Error(`${service}: no successful ${name} for exact SHA ${sha}`)
  const content = `${latest.output?.summary ?? ""}\n${latest.output?.text ?? ""}`
  const worker =
    service === "platform" || service === "admin"
      ? `console-${service}`
      : "backroom"
  const pattern =
    service === "landing"
      ? /https:\/\/heyditto--[a-zA-Z0-9-]+\.web\.app\b/g
      : new RegExp(
          `https://[a-f0-9]{8}-${worker}\\.omni-aura\\.workers\\.dev\\b`,
          "g"
        )
  const urls = [...new Set(content.match(pattern) ?? [])]
  if (urls.length === 0 && service !== "landing") {
    // Production-main builds omit Preview URL but still publish an immutable
    // version. Derive only from the verified Cloudflare check's UUID field.
    const versions = [
      ...new Set(
        [
          ...content.matchAll(
            /^Version ID: ([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\s*$/gm
          ),
        ].map((match) => match[1])
      ),
    ]
    if (versions.length === 1)
      urls.push(
        `https://${versions[0].slice(0, 8)}-${worker}.omni-aura.workers.dev`
      )
  }
  if (urls.length !== 1)
    throw new Error(
      `${service}: successful build did not report exactly one supported version URL`
    )
  return { url: urls[0], sha }
}

/** Fail closed when an older controller accepts link input but ignores services. */
export function verifyUnifiedLink(
  pr: number,
  requested: Record<string, ServiceArtifact>,
  value: unknown
): string {
  const manifest = value as {
    status?: string
    api_url?: string
    app_url?: string
    services?: Record<string, ServiceArtifact>
    service_urls?: Record<string, string>
    secondary_app?: { pr: number; url: string; sha: string }
  } | null
  const canonical = (service: string) =>
    `https://pr-${pr}-${service}.heyditto.ai`
  // A paired preview keeps the primary canonical route but uses APP_BASE_URL
  // for its one exact companion origin. Validate both instead of rejecting a
  // healthy primary rebuild after a companion has been attached.
  const secondary = manifest?.secondary_app
  const validAppURL = secondary
    ? Number.isInteger(secondary.pr) &&
      secondary.pr > 0 &&
      secondary.pr < 100000000 &&
      secondary.pr !== pr &&
      /^[a-f0-9]{40}$/.test(secondary.sha) &&
      /^https:\/\/ditto-app-dev--[a-z0-9-]+\.web\.app\/?$/.test(
        secondary.url
      ) &&
      manifest?.app_url === secondary.url
    : manifest?.app_url === canonical("app")
  if (
    !manifest ||
    manifest.status !== "ready" ||
    manifest.api_url !== canonical("api") ||
    !validAppURL ||
    !manifest.services ||
    !manifest.service_urls ||
    Object.keys(manifest.services).sort().join(",") !==
      Object.keys(requested).sort().join(",")
  )
    throw new Error(
      "Unified link manifest is missing the expected canonical services; verify the installed preview controller"
    )
  for (const [service, artifact] of Object.entries(requested)) {
    const actual = manifest.services[service]
    if (
      !actual ||
      actual.sha !== artifact.sha ||
      actual.url !== artifact.url ||
      manifest.service_urls[service] !== canonical(service)
    )
      throw new Error(
        `Unified link did not confirm the exact ${service} revision and URL`
      )
  }
  for (const service of ["api", "share"])
    if (manifest.service_urls[service] !== canonical(service))
      throw new Error(`Unified link did not confirm canonical ${service}`)
  return secondary?.url ?? canonical("app")
}

/**
 * Backroom-only previews link exactly one artifact and never an app. Fail
 * closed when the controller predates the `backroom` kind, echoes a different
 * revision or upstream, or routes anything but the canonical `br-N` hosts.
 */
export function verifyBackroomLink(
  pr: number,
  artifact: ServiceArtifact,
  value: unknown
): void {
  const manifest = value as {
    status?: string
    api_url?: string
    services?: Record<string, ServiceArtifact>
    service_urls?: Record<string, string>
  } | null
  const canonical = (service: string) =>
    `https://br-${pr}-${service}.heyditto.ai`
  if (
    !manifest ||
    manifest.status !== "ready" ||
    manifest.api_url !== canonical("api") ||
    !manifest.services ||
    !manifest.service_urls ||
    Object.keys(manifest.services).join(",") !== "backroom"
  )
    throw new Error(
      "Backroom link manifest is missing the expected canonical service; verify the installed preview controller"
    )
  const actual = manifest.services.backroom
  if (
    actual.sha !== artifact.sha ||
    actual.url !== artifact.url ||
    manifest.service_urls.backroom !== canonical("backroom")
  )
    throw new Error(
      "Backroom link did not confirm the exact backroom revision and URL"
    )
  for (const service of ["api", "share"])
    if (manifest.service_urls[service] !== canonical(service))
      throw new Error(`Backroom link did not confirm canonical ${service}`)
}
