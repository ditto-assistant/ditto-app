import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  addAppDomain,
  type AppDomainsResponse,
  applyCloudflareDomainDNS,
  checkAppDomain,
  listAppDomains,
} from "@/api/appDomains"
import AppDomainsDialog from "./AppDomainsDialog"

vi.mock("@/api/appDomains", async (original) => ({
  ...(await original<typeof import("@/api/appDomains")>()),
  listAppDomains: vi.fn(),
  addAppDomain: vi.fn(),
  checkAppDomain: vi.fn(),
  applyCloudflareDomainDNS: vi.fn(),
}))

const requestSettings = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useHomeScreen", () => ({ requestSettings }))

function renderDialog(
  projectName = "App Domains Pilot",
  handlers: { onClose?: () => void; onViewPlans?: () => void } = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <AppDomainsDialog
        open
        onClose={() => handlers.onClose?.()}
        onViewPlans={() => handlers.onViewPlans?.()}
        projectName={projectName}
        target={{ userId: "owner", kgID: "", projectDir: "pilot" }}
      />
    </QueryClientProvider>
  ))
}

describe("AppDomainsDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("links only Live hostnames while keeping the setup controls available", async () => {
    const host = (
      name: string,
      status: "active" | "pending" | "provisioning"
    ) => ({
      id: name,
      hostname: name,
      url: `https://${name}`,
      kind: "custom" as const,
      status,
      records: [],
      createdAt: "2026-12-06T00:00:00Z",
    })
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      domains: [
        host("dns.example.com", "pending"),
        host("tls.example.com", "provisioning"),
        host("live.example.com", "active"),
      ],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)

    renderDialog("Pilot")

    const live = await screen.findByRole("link", { name: "live.example.com" })
    expect(live).toHaveAttribute("href", "https://live.example.com")
    expect(
      screen.getByText(/doesn't show visitors your name or handle/)
    ).toBeVisible()
    expect(screen.getByText("dns.example.com")).toBeVisible()
    expect(screen.getByText("tls.example.com")).toBeVisible()
    expect(screen.queryByRole("link", { name: "dns.example.com" })).toBeNull()
    expect(screen.queryByRole("link", { name: "tls.example.com" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(2)
  })

  it("offers one-click free heyditto.app suggestion and claims with .heyditto.app suffix", async () => {
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      allowance: {
        planName: "Free",
        platformUsed: 0,
        platformLimit: 13,
        staticPlatformUsed: 0,
        staticPlatformLimit: 10,
        dynamicPlatformUsed: 0,
        dynamicPlatformLimit: 3,
        customUsed: 0,
        customIncluded: 0,
        customHardLimit: 100,
        extraCustomMonthlyCents: 50,
        customDomainsAllowed: false,
        canPayExtra: false,
      },
      domains: [],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)
    vi.mocked(addAppDomain).mockResolvedValue({
      id: "p1",
      hostname: "app-domains-pilot.heyditto.app",
      kind: "platform",
      status: "active",
      url: "https://app-domains-pilot.heyditto.app",
      records: [],
      createdAt: "2026-12-07T00:00:00Z",
    })

    renderDialog("App Domains Pilot")

    const useSuggestion = await screen.findByRole("button", {
      name: /Use app-domains-pilot\.heyditto\.app/i,
    })
    fireEvent.click(useSuggestion)

    const claimBtn = screen.getByRole("button", { name: "Claim" })
    await waitFor(() => {
      expect(claimBtn).toBeEnabled()
    })
    fireEvent.click(claimBtn)

    await waitFor(() => {
      expect(addAppDomain).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        { subdomain: "app-domains-pilot" }
      )
    })
    // In the window: notifications wait until it has closed (DITTO-5049).
    expect(
      await screen.findByText("app-domains-pilot.heyditto.app is live")
    ).toHaveTextContent("is live")
    await waitFor(() => expect(claimBtn).toBeDisabled())

    vi.mocked(addAppDomain).mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )
    fireEvent.input(screen.getByLabelText("Pick a free address"), {
      target: { value: "second" },
    })
    await waitFor(() => expect(claimBtn).toBeEnabled())
    fireEvent.click(claimBtn)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't claim the address"
    )
    expect(
      screen.queryByText("app-domains-pilot.heyditto.app is live")
    ).toBeNull()
  })

  it("blocks custom domains on the Free plan while keeping free heyditto.app claims active", async () => {
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      allowance: {
        planName: "Free",
        platformUsed: 1,
        platformLimit: 13,
        staticPlatformUsed: 0,
        staticPlatformLimit: 10,
        dynamicPlatformUsed: 1,
        dynamicPlatformLimit: 3,
        customUsed: 0,
        customIncluded: 0,
        customHardLimit: 100,
        extraCustomMonthlyCents: 50,
        customDomainsAllowed: false,
        canPayExtra: false,
      },
      domains: [
        {
          id: "p1",
          hostname: "pilot.heyditto.app",
          kind: "platform",
          status: "active",
          url: "https://pilot.heyditto.app",
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
      ],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)

    const order: string[] = []
    requestSettings.mockImplementation((tab) => order.push(`settings:${tab}`))
    renderDialog("Pilot", {
      onClose: () => order.push("close"),
      onViewPlans: () => order.push("close host"),
    })

    // Stays on the free heyditto.app tab even though a platform domain is already claimed.
    expect(await screen.findByText(/1 of 3 free/i)).toBeVisible()
    const platformInput = screen.getByLabelText("Pick a free address")
    expect(platformInput).toBeEnabled()

    // Switching to Custom domain shows the paid-plan upgrade notice and disables submission.
    fireEvent.click(screen.getByRole("button", { name: "Custom domain" }))
    const customInput = await screen.findByLabelText("Your domain")
    expect(customInput).toBeDisabled()
    expect(
      screen.getByText(/Custom domains require a paid Ditto plan/i)
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Add ($0.50/mo)" })).toBeNull()

    // The plans open once nothing is left covering Settings.
    fireEvent.click(screen.getByRole("button", { name: "View plans" }))
    expect(order).toEqual(["close", "close host", "settings:usage"])
  })

  it("shows $0.50/mo PAYG confirmation and sends acceptExtraCharge past included custom limit", async () => {
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      allowance: {
        planName: "Pay as you go",
        platformUsed: 1,
        platformLimit: 60,
        staticPlatformUsed: 0,
        staticPlatformLimit: 50,
        dynamicPlatformUsed: 1,
        dynamicPlatformLimit: 10,
        customUsed: 3,
        customIncluded: 3,
        customHardLimit: 100,
        extraCustomMonthlyCents: 50,
        customDomainsAllowed: true,
        canPayExtra: true,
      },
      domains: [
        {
          id: "p1",
          hostname: "pilot.heyditto.app",
          kind: "platform",
          status: "active",
          url: "https://pilot.heyditto.app",
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
      ],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)
    vi.mocked(addAppDomain).mockResolvedValue({
      id: "c2",
      hostname: "extra.omniaura.co",
      kind: "custom",
      status: "pending",
      url: "https://extra.omniaura.co",
      isPaidExtra: true,
      records: [],
      createdAt: "2026-12-07T00:00:00Z",
    })

    renderDialog("Pilot")

    const customInput = await screen.findByLabelText("Your domain")
    fireEvent.input(customInput, { target: { value: "extra.omniaura.co" } })

    const addBtn = screen.getByRole("button", { name: "Add ($0.50/mo)" })
    await waitFor(() => {
      expect(addBtn).toBeEnabled()
    })
    fireEvent.click(addBtn)

    await waitFor(() => {
      expect(addAppDomain).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        { hostname: "extra.omniaura.co", acceptExtraCharge: true }
      )
    })
  })

  it("shows one-click Domain Connect verify button when onboarded and Cloudflare quick-setup when pending onboarding", async () => {
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      domains: [
        {
          id: "dc-1",
          hostname: "oneclick.omniaura.co",
          kind: "custom",
          status: "pending",
          url: "https://oneclick.omniaura.co",
          dnsSetup: {
            provider: "cloudflare",
            providerName: "Cloudflare",
            domainConnectUrl:
              "https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/heyditto.ai/services/app-domain/apply?domain=omniaura.co&host=oneclick&token=t1&key=_dcpubkeyv1&sig=s1",
            tokenCreateUrl:
              "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=...",
          },
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
        {
          id: "cf-2",
          hostname: "tokenflow.omniaura.co",
          kind: "custom",
          status: "pending",
          url: "https://tokenflow.omniaura.co",
          dnsSetup: {
            provider: "cloudflare",
            providerName: "Cloudflare",
            tokenCreateUrl:
              "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=dns",
          },
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
      ],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)
    vi.mocked(applyCloudflareDomainDNS).mockResolvedValue({
      appliedRecords: 2,
      domain: {
        ...response.domains[1]!,
        status: "provisioning",
      },
    })

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    vi.mocked(checkAppDomain).mockResolvedValue({
      ...response.domains[0]!,
      status: "provisioning",
    })
    renderDialog("Pilot")

    // 1. Domain Connect true 1-click button + automatic re-check on window focus
    const oneClickBtn = await screen.findByRole("button", {
      name: /One-click verify in Cloudflare/i,
    })
    fireEvent.click(oneClickBtn)
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining("https://dash.cloudflare.com/domainconnect/"),
      "_blank",
      "noopener,noreferrer"
    )
    openSpy.mockRestore()

    await waitFor(() => {
      window.dispatchEvent(new Event("focus"))
      expect(checkAppDomain).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        "dc-1"
      )
    })

    // 2. Cloudflare quick-setup token fallback
    const verifyBtn = screen.getByRole("button", {
      name: /^Verify in Cloudflare$/i,
    })
    await waitFor(() => {
      expect(verifyBtn).toBeEnabled()
    })
    fireEvent.click(verifyBtn)

    const tokenLink = await screen.findByRole("link", {
      name: /1\. Create DNS token in Cloudflare/i,
    })
    expect(tokenLink).toHaveAttribute(
      "href",
      "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=dns"
    )

    const tokenInput = screen.getByLabelText("Cloudflare API token")
    fireEvent.input(tokenInput, { target: { value: "cf-temp-token-123" } })
    const submitBtn = screen.getByRole("button", {
      name: "Add records & verify",
    })
    await waitFor(() => {
      expect(submitBtn).toBeEnabled()
    })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(applyCloudflareDomainDNS).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        "cf-2",
        "cf-temp-token-123"
      )
    })
  })

  it("preserves manual tab selection made before domains finish loading", async () => {
    let resolveList!: (value: AppDomainsResponse) => void
    vi.mocked(listAppDomains).mockImplementation(
      () =>
        new Promise<AppDomainsResponse>((resolve) => {
          resolveList = resolve
        })
    )

    renderDialog("Pilot")

    const customBtn = screen.getByRole("button", { name: "Custom domain" })
    fireEvent.click(customBtn)
    await screen.findByLabelText("Your domain")

    resolveList({
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      domains: [],
      maxDomains: 5,
      edgeConfigured: true,
    })

    await screen.findByText("No domains yet.")
    expect(screen.getByLabelText("Your domain")).toBeVisible()
    expect(customBtn).toHaveAttribute("aria-pressed", "true")
  })

  it("queues Domain Connect focus check while another operation is busy and runs it once idle", async () => {
    const response: AppDomainsResponse = {
      platformDomain: "heyditto.app",
      cnameTarget: "cname.heyditto.app",
      domains: [
        {
          id: "dc-1",
          hostname: "oneclick.omniaura.co",
          kind: "custom",
          status: "pending",
          url: "https://oneclick.omniaura.co",
          dnsSetup: {
            provider: "cloudflare",
            providerName: "Cloudflare",
            domainConnectUrl:
              "https://dash.cloudflare.com/domainconnect/v2/domainTemplates/providers/heyditto.ai/services/app-domain/apply?domain=omniaura.co&host=oneclick&token=t1&key=_dcpubkeyv1&sig=s1",
          },
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
        {
          id: "other-1",
          hostname: "other.example.com",
          kind: "custom",
          status: "pending",
          url: "https://other.example.com",
          records: [],
          createdAt: "2026-12-07T00:00:00Z",
        },
      ],
      maxDomains: 5,
      edgeConfigured: true,
    }
    vi.mocked(listAppDomains).mockResolvedValue(response)

    let finishFirstCheck!: () => void
    vi.mocked(checkAppDomain).mockImplementation((_target, domainId) => {
      if (domainId === "other-1") {
        return new Promise((resolve) => {
          finishFirstCheck = () =>
            resolve({ ...response.domains[1]!, status: "pending" })
        })
      }
      return Promise.resolve({ ...response.domains[0]!, status: "active" })
    })

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    renderDialog("Pilot")

    const oneClickBtn = await screen.findByRole("button", {
      name: /One-click verify in Cloudflare/i,
    })
    fireEvent.click(oneClickBtn)
    openSpy.mockRestore()

    // Start another operation so busy() is non-null when window focus arrives.
    const checkButtons = screen.getAllByRole("button", { name: "Check" })
    fireEvent.click(checkButtons[1]!)
    await waitFor(() => {
      expect(checkAppDomain).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        "other-1"
      )
    })

    window.dispatchEvent(new Event("focus"))
    expect(checkAppDomain).toHaveBeenCalledTimes(1)

    // Once the in-flight operation settles, the queued focus check runs automatically.
    finishFirstCheck()
    await waitFor(() => {
      expect(checkAppDomain).toHaveBeenCalledWith(
        { userId: "owner", kgID: "", projectDir: "pilot" },
        "dc-1"
      )
    })
  })
})
