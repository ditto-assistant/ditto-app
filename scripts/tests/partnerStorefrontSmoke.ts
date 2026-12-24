import type { Page } from "playwright"
import { passOnboardingIfShown } from "./onboardingFlow"
import { LabelledFailure } from "./shareBridgeDiagnosis"

// Only invoked on an isolated PR lane with an explicitly opted-in test account.
// Use the same first-party session as the developer playground. Never pay.
export async function partnerStorefrontSmoke(
  page: Page,
  pr: number,
  output: string,
  buyer?: { email: string; uid: string; password: string }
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
  const team = [
    {
      title: "Reception",
      description:
        "Turn an appointment request into a list of details to confirm.",
    },
    {
      title: "Visit planner",
      description:
        "Build a checklist for the next visit from your practice guidelines.",
    },
    {
      title: "Follow-up writer",
      description: "Draft a short reminder for your team to review and send.",
    },
  ]
  for (const agent of team) {
    await call("partner_create_agent", {
      space,
      name: agent.title,
      instructions: agent.description,
    })
  }
  await call("partner_template", { space, name, preview_only: true })
  const { template } = await call("partner_template", { space, name })
  const draft = await call("partner_publish_storefront", {
    template_ids: [template.id],
    preview_only: true,
  })
  if (!draft.privateSources[0].agents.includes("Reception"))
    throw new LabelledFailure("Missing draft agent")
  const pitch = {
    template_ids: [template.id],
    headline: "Walk into every visit prepared.",
    subtitle: "For independent practices",
    summary:
      "Give your front desk a team of three Ditto agents to organize intake, prepare checklists and draft reminders before the first appointment.",
    built_by_name: "Juniper Studio",
    theme: "forest",
    cta_label: "Get my intake team",
    demos: [
      {
        title: "Prepare for a visit",
        agent: "Reception",
        prompt: "What should I confirm before a first visit?",
        response:
          "Check the appointment time, contact details and completed intake forms.",
      },
      {
        title: "Draft a reminder",
        agent: "Follow-up writer",
        prompt: "Write a reminder for Tuesday.",
        response:
          "Your visit is scheduled for Tuesday. Please bring your completed intake forms.",
      },
    ],
    testimonials: [
      {
        quote:
          "Preview only. This is where a customer describes how the team helped.",
        attribution: "Illustrative layout • No customer endorsement",
      },
    ],
    confirm_testimonial_permission: true,
    sections: [
      { kind: "agents", title: "Meet your front desk team", items: team },
      {
        kind: "examples",
        title: "Try these on day one",
        items: [
          {
            title: "Before a first visit",
            description: "What should I confirm before a new patient comes in?",
          },
          {
            title: "When plans change",
            description:
              "Draft a friendly reminder for someone who just rescheduled.",
          },
        ],
      },
      {
        kind: "steps",
        title: "From signup to first checklist",
        items: [
          {
            title: "Name your practice",
            description: "Create a workspace your team owns.",
          },
          {
            title: "Add your process",
            description:
              "Share your intake checklist and policies with your agents.",
          },
          {
            title: "Ask Reception",
            description:
              "Check the next appointment against your intake steps.",
          },
        ],
      },
      {
        kind: "faq",
        title: "Common questions",
        items: [
          {
            title: "Who owns the workspace?",
            description:
              "Your practice owns its copy and chooses who can join.",
          },
        ],
      },
    ],
  }
  await call("partner_publish_storefront", { ...pitch, preview_only: true })
  const store = await call("partner_publish_storefront", {
    ...pitch,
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
        .getByRole("heading", { name: pitch.headline, exact: true })
        .waitFor()
      await guest
        .getByRole("button", { name: "Sign in or create account" })
        .waitFor()
      await guest.getByRole("heading", { name: "Visit planner" }).waitFor()
      await guest
        .locator(".pitch-portrait [data-pixel-shape]")
        .first()
        .waitFor()
      await guest
        .getByRole("button", { name: "Draft a reminder", exact: true })
        .click()
      await guest.getByText(pitch.demos[1].response, { exact: true }).waitFor()
      await guest.locator(".pitch-proof").waitFor()
      await guest.locator(".store-page").evaluate((el) => (el.scrollTop = 0))
      await guest.screenshot({ path: output + "/partner-public.png" })
      await guest.setViewportSize({ width: 390, height: 844 })
      await guest.screenshot({ path: output + "/partner-mobile.png" })
      const overflow = await guest
        .locator(".store-page")
        .evaluate((el) => el.scrollWidth > el.clientWidth)
      if (overflow) throw new LabelledFailure("Mobile storefront overflow")
      await guest.getByText("Who owns the workspace?").click()
      await guest
        .getByText("Your practice owns its copy and chooses who can join.")
        .waitFor()
      await guest.getByRole("button", { name: pitch.cta_label }).click()
      await guest.locator("#setup:focus").waitFor()
      if (buyer) {
        // The selected roster creates a synthetic owner subscription in this lane.
        // Never follow a billing redirect, even if the fixture was misconfigured.
        await guest.route("https://*.stripe.com/**", (route) => route.abort())
        await guest
          .getByRole("button", { name: "Sign in or create account" })
          .click()
        await guest.waitForURL(
          (u) =>
            u.origin === app &&
            u.pathname === "/login" &&
            u.searchParams.get("redirect") === new URL(url).pathname
        )
        await guest.locator('input[type="email"]').fill(buyer.email)
        await guest.locator('input[type="password"]').fill(buyer.password)
        await guest.getByRole("button", { name: /^sign in$/i }).click()
        await passOnboardingIfShown(guest)
        await guest.waitForURL(url)
        await guest.getByLabel("Organization name").fill(name + " client")
        async function read(path: string) {
          const res = await guest.request.get(api + "/api/v5/" + path, {
            headers: { Origin: app },
            maxRedirects: 0,
          })
          if (!res.ok())
            throw new LabelledFailure(
              "Buyer " + path.split("/")[0] + " HTTP " + res.status()
            )
          return res.json()
        }
        if (
          !buyer.uid.startsWith("preview-pr" + pr + "-") ||
          (await read("auth/session")).userID !== buyer.uid
        )
          throw new LabelledFailure("Missing preview buyer session")
        const plan = await read(
          "users/" + encodeURIComponent(buyer.uid) + "/billing/subscription"
        )
        if (
          plan.planKey !== "pro" ||
          plan.status !== "active" ||
          !(Date.parse(plan.periodEnd) > Date.now())
        )
          throw new LabelledFailure("Missing preview Pro fixture")
        const result = guest.waitForResponse(
          (r) =>
            r.url() ===
              api + "/api/v5/storefronts/" + encodeURIComponent(store.id) &&
            r.request().method() === "POST"
        )
        await guest.getByRole("button", { name: "Start setup" }).click()
        const response = await result
        if (!response.ok())
          throw new LabelledFailure(
            "Storefront provisioning HTTP " + response.status()
          )
        const { slug } = await response.json()
        if (!slug) throw new LabelledFailure("Missing buyer organization")
        const { knowledgeGraphs } = await read("knowledge-graphs")
        const copies = knowledgeGraphs.filter(
          (g: { companySlug: string; isCompanyMain: boolean }) =>
            g.companySlug === slug && !g.isCompanyMain
        )
        const copy = copies[0]
        if (
          copies.length !== 1 ||
          copy.name !== name ||
          copy.appID === space ||
          copy.companyName !== name + " client" ||
          !copy.canWrite
        )
          throw new LabelledFailure("Wrong buyer Space")
        const { agents } = await read(
          "chat-agents?kg=" + encodeURIComponent(copy.kgID)
        )
        if (
          !team.every((a) =>
            agents.some((row: { name: string }) => row.name === a.title)
          )
        )
          throw new LabelledFailure("Missing client agents")
        const open = guest.getByRole("button", {
          name: "Open " + name,
          exact: true,
        })
        await open.waitFor()
        await guest.screenshot({ path: output + "/partner-buyer.png" })
        await open.click()
        await guest.waitForURL(
          (u) => u.origin === app && u.searchParams.get("graph") === copy.alias
        )
        await guest.getByText("Reception", { exact: true }).first().waitFor()
        await guest.screenshot({ path: output + "/partner-installed.png" })
      }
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
