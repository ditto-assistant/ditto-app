import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { describe, expect, it, vi } from "vitest"
import { type AppDomainsResponse, listAppDomains } from "@/api/appDomains"
import AppDomainsDialog from "./AppDomainsDialog"

vi.mock("@/api/appDomains", async (original) => ({
  ...(await original<typeof import("@/api/appDomains")>()),
  listAppDomains: vi.fn(),
}))

describe("AppDomainsDialog", () => {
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
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(() => (
      <QueryClientProvider client={client}>
        <AppDomainsDialog
          open
          onClose={() => {}}
          projectName="Pilot"
          target={{ userId: "owner", kgID: "", projectDir: "pilot" }}
        />
      </QueryClientProvider>
    ))

    const live = await screen.findByRole("link", { name: "live.example.com" })
    expect(live).toHaveAttribute("href", "https://live.example.com")
    expect(screen.getByText("dns.example.com")).toBeVisible()
    expect(screen.getByText("tls.example.com")).toBeVisible()
    expect(screen.queryByRole("link", { name: "dns.example.com" })).toBeNull()
    expect(screen.queryByRole("link", { name: "tls.example.com" })).toBeNull()
    expect(screen.getAllByRole("button", { name: "Check" })).toHaveLength(2)
  })
})
