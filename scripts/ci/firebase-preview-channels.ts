/** Firebase Hosting URL cleanup. Never selects live, unrelated sites, or non-PR channels. */
const site = "ditto-app-dev"
const hosting = "https://firebasehosting.googleapis.com/v1beta1"
const config = `https://identitytoolkit.googleapis.com/admin/v2/projects/${site}/config`
type Channel = { name: string }

function prNumber(id: string): number | null {
  const match = /^pr([1-9][0-9]*)(?:-[a-z0-9-]+)?$/.exec(id)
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
        "X-Goog-User-Project": site,
      },
      signal: AbortSignal.timeout(30_000),
    })
    if (method === "DELETE" && response.status === 404) return {}
    if (!response.ok)
      throw new Error(`Firebase ${method} failed: ${response.status}`)
    return method === "DELETE" ? {} : response.json()
  }

  private async channels(): Promise<{ id: string; pr: number }[]> {
    const result: { id: string; pr: number }[] = []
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
          /^(?:projects\/[^/]+\/)?sites\/ditto-app-dev\/channels\/([^/]+)$/.exec(
            channel.name
          )
        if (!match) throw new Error("Unexpected Hosting channel scope")
        const number = prNumber(match[1])
        if (number !== null) result.push({ id: match[1], pr: number })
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

  async candidates(): Promise<number[]> {
    const numbers = new Set((await this.channels()).map((c) => c.pr))
    const data = await this.call(config)
    if (!Array.isArray(data.authorizedDomains))
      throw new Error("Invalid Auth domain inventory")
    for (const domain of data.authorizedDomains) {
      if (typeof domain !== "string") throw new Error("Invalid Auth domain")
      const match =
        /^ditto-app-dev--(pr[1-9][0-9]*(?:-[a-z0-9-]+)?)\.web\.app$/.exec(
          domain
        )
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
        `${hosting}/sites/${site}/channels/${encodeURIComponent(channel.id)}`,
        "DELETE"
      )
      console.log(`Deleted Firebase Hosting channel ${channel.id}`)
    }
    console.log(`PR ${number}: Hosting channels removed=${matching.length}`)
  }
}
