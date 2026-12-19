import type { Page } from "playwright"
import { LabelledFailure } from "./shareBridgeDiagnosis"

// Only invoked on an isolated PR lane with an explicitly opted-in test account.
// Use the same first-party session as the developer playground. Never pay.
export async function partnerStorefrontSmoke(
  page: Page,
  pr: number,
  output: string
) {
  const api = `https://pr-${pr}-api.heyditto.ai`
  const app = `https://pr-${pr}-app.heyditto.ai`
  const request = page.context().request
  let session = ""
  let id = 0
  async function rpc(method: string, params: Record<string, unknown>) {
    const response = await request.post(
      api + "/api/v5/developer/playground/mcp",
      {
        headers: {
          Origin: app,
          Accept: "application/json, text/event-stream",
          ...(session
            ? {
                "Mcp-Session-Id": session,
                "MCP-Protocol-Version": "2025-06-18",
              }
            : {}),
        },
        data: {
          jsonrpc: "2.0",
          ...(method.startsWith("notifications/") ? {} : { id: ++id }),
          method,
          params,
        },
      }
    )
    const label = method === "tools/call" ? String(params.name) : method
    if (!response.ok())
      throw new LabelledFailure(label + " HTTP " + response.status())
    session = response.headers()["mcp-session-id"] ?? session
    if (method.startsWith("notifications/")) return
    const body = await response.json()
    if (body.error || body.result?.isError) {
      // Classify known errors without exposing a raw response to CI.
      const reason = String(body.result?.content?.[0]?.text ?? "")
      const category = body.error
        ? "RPC error"
        : reason.includes("not enabled")
          ? "disabled"
          : reason.includes("permission denied")
            ? "permission denied"
            : reason.includes("temporarily unavailable")
              ? "unavailable"
              : "tool refused"
      throw new LabelledFailure(label + " " + category)
    }
    return body.result
  }
  async function call(name: string, args: Record<string, unknown>) {
    const result = await rpc("tools/call", { name, arguments: args })
    return JSON.parse(result.content[0].text)
  }
  await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "preview-qa", version: "1" },
  })
  await rpc("notifications/initialized", {})
  const name = "Practice " + Date.now()
  const { appId: space } = await call("partner_create_draft_space", { name })
  await call("partner_create_agent", {
    space,
    name: "Reception",
    instructions: "Help prepare appointment checklists.",
  })
  await call("partner_template", { space, name, preview_only: true })
  const { template } = await call("partner_template", { space, name })
  const store = await call("partner_publish_storefront", {
    template_ids: [template.id],
    headline: "Your patient intake team",
    summary: "Appointment checklists for your practice.",
    built_by_name: "Preview QA",
    confirm_distribution: true,
  })
  const url = app + "/build/" + encodeURIComponent(store.id)
  async function withdraw() {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await call("partner_withdraw_storefront", {
          storefront_id: store.id,
        })
        if (result.withdrawn) return
        // A response may have been lost after withdrawal committed.
        const response = await request.get(
          api + "/api/v5/storefronts/" + encodeURIComponent(store.id)
        )
        if (response.status() === 404) return
      } catch {
        // Retry only cleanup, never publication.
      }
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new LabelledFailure("Storefront withdrawal failed")
  }
  try {
    const guest = await page
      .context()
      .browser()!
      .newPage({ serviceWorkers: "block" })
    try {
      await guest.route("**/api/**", (route) =>
        new URL(route.request().url()).origin === api
          ? route.continue()
          : route.abort()
      )
      await guest.goto(url)
      await guest
        .getByRole("heading", { name: "Your patient intake team", exact: true })
        .waitFor()
      await guest
        .getByRole("button", { name: "Sign in or create account" })
        .waitFor()
      await guest.screenshot({
        path: output + "/partner-public.png",
        fullPage: false,
      })
    } finally {
      await guest.close()
    }
    const signedIn = await page.context().newPage()
    try {
      await signedIn.goto(url)
      await signedIn.getByLabel("Organization name").fill("Preview buyer")
      await signedIn
        .locator("button:enabled")
        .filter({ hasText: "Start setup" })
        .waitFor()
      await signedIn.screenshot({
        path: output + "/partner-signed-in.png",
        fullPage: false,
      })
    } finally {
      await signedIn.close()
    }
  } finally {
    await withdraw()
  }
}
