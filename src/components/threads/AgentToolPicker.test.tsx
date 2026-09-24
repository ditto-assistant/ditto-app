import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import type { AgentToolsResponse } from "@/api/agentTools"
import { AgentToolPicker } from "@/components/threads/AgentToolPicker"

const memberCatalog: AgentToolsResponse = {
  workspaceKind: "company",
  personalConnectionPolicy: "deny",
  companyId: "company-1",
  companyRole: "member",
  tools: [],
  connections: [
    {
      id: "descript-1",
      name: "Descript",
      description: "Video editing",
      group: "mcp",
      accessStatus: "requestable",
    },
  ],
}

describe("AgentToolPicker company MCP access", () => {
  it("lets a company member request a personal MCP connection", () => {
    const request = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={memberCatalog}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
        onRequestConnection={request}
      />
    ))

    fireEvent.click(
      screen.getByRole("button", { name: "Request access for Descript" })
    )
    expect(request).toHaveBeenCalledWith("descript-1")
  })

  it("shows pending requests without offering a second request", () => {
    render(() => (
      <AgentToolPicker
        catalog={{
          ...memberCatalog,
          connections: [
            { ...memberCatalog.connections[0], accessStatus: "pending" },
          ],
        }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
      />
    ))

    expect(screen.getByText("Pending")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Request access for Descript" })
    ).not.toBeInTheDocument()
  })

  it("does not offer requests to a company workspace guest", () => {
    render(() => (
      <AgentToolPicker
        catalog={{ ...memberCatalog, companyRole: "" }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
      />
    ))

    expect(
      screen.queryByRole("button", { name: "Request access for Descript" })
    ).not.toBeInTheDocument()
  })

  it("prevents overlapping access requests", () => {
    render(() => (
      <AgentToolPicker
        catalog={{
          ...memberCatalog,
          connections: [
            ...memberCatalog.connections,
            {
              ...memberCatalog.connections[0],
              id: "linear-1",
              name: "Linear",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="all"
        selected={[]}
        onModeChange={() => undefined}
        onSelectedChange={() => undefined}
        requestingConnectionId="descript-1"
      />
    ))

    expect(
      screen.getByRole("button", { name: "Request access for Linear" })
    ).toBeDisabled()
  })

  it("keeps owner MCP tools subject to the per-agent selector", () => {
    const selected = vi.fn()
    render(() => (
      <AgentToolPicker
        catalog={{
          workspaceKind: "company",
          personalConnectionPolicy: "deny",
          companyId: "company-1",
          companyRole: "owner",
          connections: [
            {
              id: "descript-1",
              name: "Descript",
              description: "Video editing",
              group: "mcp",
              accessStatus: "available",
            },
          ],
          tools: [
            {
              name: "descript__edit_video",
              label: "Edit Video",
              description: "Edit a video",
              group: "mcp",
              connectionId: "descript-1",
              connectionName: "Descript",
              personalConnection: true,
              available: true,
              blockedReason: "",
            },
          ],
        }}
        loading={false}
        error={false}
        mode="custom"
        selected={["descript__edit_video"]}
        onModeChange={() => undefined}
        onSelectedChange={selected}
      />
    ))

    expect(
      screen.getByText(
        /As the company owner, your MCP connections are available/
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("switch", { name: "Descript tools" }))
    expect(selected).toHaveBeenCalledWith([])
  })
})
