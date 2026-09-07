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
