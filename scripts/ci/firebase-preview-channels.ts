/** Firebase Hosting URL cleanup. Never selects live, unrelated sites, or non-PR channels. */
const project = "ditto-app-dev"
/**
 * Every Hosting site a PR preview can deploy to. PRs based on main use the
 * project's default site; PRs based on v2 copy firebase.v2.json over
 * firebase.json and deploy to ditto-v2. A site missing here leaks one channel
 * per PR until the site's channel quota blocks every new preview.
 */
export const previewSites = [project, "ditto-v2"] as const
const hosting = "https://firebasehosting.googleapis.com/v1beta1"
const config = `https://identitytoolkit.googleapis.com/admin/v2/projects/${project}/config`
const sitePattern = previewSites.join("|")
type Channel = { name: string }
type PreviewChannel = { site: string; id: string; pr: number }

/**
 * Channel IDs come from the PR branch name, truncated, and keep its dots:
 * release-notes/v2.16.0 deploys to pr3578-release-notes-v2.16. A dot-free
 * pattern skipped every release-notes channel, so each one leaked until the
 * site's channel quota blocked all new previews.
 */
function prNumber(id: string): number | null {
  const match = /^pr([1-9][0-9]*)(?:-[a-z0-9.-]+)?$/.exec(id)
  const number = match ? Number(match[1]) : NaN
  return Number.isSafeInteger(number) ? number : null
}

export class FirebasePreviews {
  constructor(
    private token: string,
    private request: (
      url: string,
      init: RequestInit
    ) => Promise<Response> = fetch
  ) {}

  private async call(url: string, method = "GET") {
    const response = await this.request(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "X-Goog-User-Project": project,
      },
      signal: AbortSignal.timeout(30_000),
    })
    if (method === "DELETE" && response.status === 404) return {}
    if (!response.ok)
      throw new Error(`Firebase ${method} failed: ${response.status}`)
    return method === "DELETE" ? {} : response.json()
  }

  private async siteChannels(site: string): Promise<PreviewChannel[]> {
    const result: PreviewChannel[] = []
    let token = ""
    const seen = new Set<string>()
    for (let page = 0; page < 100; page++) {
      const data = await this.call(
        `${hosting}/sites/${site}/channels?pageSize=100${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`
      )
      if (data.channels !== undefined && !Array.isArray(data.channels))
        throw new Error("Invalid channel inventory")
      for (const channel of (data.channels ?? []) as Channel[]) {
        // The API can return projects/<project>/sites/... or sites/... names.
        const match =
          /^(?:projects\/[^/]+\/)?sites\/([^/]+)\/channels\/([^/]+)$/.exec(
            channel.name
          )
        if (!match || match[1] !== site)
          throw new Error("Unexpected Hosting channel scope")
        const number = prNumber(match[2])
        if (number !== null) result.push({ site, id: match[2], pr: number })
      }
      if (!data.nextPageToken) return result
      if (
        typeof data.nextPageToken !== "string" ||
        seen.has(data.nextPageToken)
      )
        throw new Error("Invalid channel pagination")
      token = data.nextPageToken
      seen.add(token)
    }
    throw new Error("Incomplete channel inventory")
  }

  // Inventory every site before acting, so one unreadable site aborts the
  // whole run instead of reporting a partial cleanup as complete.
  private async channels(): Promise<PreviewChannel[]> {
    const result: PreviewChannel[] = []
    for (const site of previewSites)
      result.push(...(await this.siteChannels(site)))
    return result
  }

  async candidates(): Promise<number[]> {
    const numbers = new Set((await this.channels()).map((c) => c.pr))
    const data = await this.call(config)
    if (!Array.isArray(data.authorizedDomains))
      throw new Error("Invalid Auth domain inventory")
    const preview = new RegExp(
      `^(?:${sitePattern})--(pr[1-9][0-9]*(?:-[a-z0-9-]+)?)\\.web\\.app$`
    )
    for (const domain of data.authorizedDomains) {
      if (typeof domain !== "string") throw new Error("Invalid Auth domain")
      const match = preview.exec(domain)
      const number = match ? prNumber(match[1]) : null
      if (number !== null) numbers.add(number)
    }
    return [...numbers].sort((a, b) => a - b)
  }

  async removeChannels(number: number): Promise<void> {
    if (!Number.isSafeInteger(number) || number <= 0)
      throw new Error("Invalid PR number")
    const matching = (await this.channels()).filter((c) => c.pr === number)
    for (const channel of matching) {
      await this.call(
        `${hosting}/sites/${channel.site}/channels/${encodeURIComponent(channel.id)}`,
        "DELETE"
      )
      console.log(
        `Deleted Firebase Hosting channel ${channel.site}/${channel.id}`
      )
    }
    console.log(`PR ${number}: Hosting channels removed=${matching.length}`)
  }
}
