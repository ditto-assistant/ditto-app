/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, For } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { ChevronDown: Icon }
})

// The themed select is a Kobalte dropdown; a plain <select> keeps the test on
// the form's behaviour rather than portal/pointer mechanics.
vi.mock("@/components/ui/themed-select", () => ({
  ThemedSelect: (props: {
    id?: string
    value: string
    options: { value: string; label: string }[]
    onChange: (v: string) => void
    "aria-label"?: string
  }) => (
    <select
      id={props.id}
      aria-label={props["aria-label"]}
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
    >
      <For each={props.options}>
        {(o) => <option value={o.value}>{o.label}</option>}
      </For>
    </select>
  ),
}))

import {
  AgentConnectionForm,
  type AgentConnectionValue,
  agentConnectionValueValid,
  agentTargetFor,
  defaultAgentConnectionValue,
  NEW_AGENT_ID,
} from "@/components/agents/AgentConnectionForm"
import { buildConsentRequest, CONSENT_DURATION } from "@/screens/OAuthConsent"
import type { JSX } from "@solidjs/web"

const agents: ChatAgent[] = [
  {
    id: "work",
    kind: "chat",
    name: "Work",
    mainThreadId: "work",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 2,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  },
  {
    id: "tg",
    kind: "connector",
    name: "Telegram",
    mainThreadId: "tg",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  },
  {
    id: "external:inference-abcdef012345",
    kind: "chat",
    name: "inference:ditto-code",
    mainThreadId: "external:inference-abcdef012345",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: null,
    metadata: {},
    connections: [],
  },
]

function renderForm(initial: Partial<AgentConnectionValue> = {}) {
  const [value, setValue] = createSignal(defaultAgentConnectionValue(initial))
  render(() => (
    <AgentConnectionForm
      idPrefix="test"
      value={value()}
      onChange={setValue}
      agents={agents}
    />
  ))
  return value
}

describe("AgentConnectionForm", () => {
  it("offers Main Agent, chat agents and a new-agent option, not connectors or Router endpoints", async () => {
    renderForm()
    const select = screen.getByLabelText("Agent") as HTMLSelectElement
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).toEqual(["Ditto", "Work", "New agent…"])
  })

  it("keeps listing the agent a connection already uses", () => {
    renderForm({ agentId: "external:inference-abcdef012345" })
    expect(screen.getByLabelText("Agent")).toHaveValue(
      "external:inference-abcdef012345"
    )
  })

  it("reveals the new agent name field and validates it", async () => {
    const value = renderForm()
    const select = screen.getByLabelText("Agent")
    await fireEvent.change(select, { target: { value: NEW_AGENT_ID } })
    expect(value().agentId).toBe(NEW_AGENT_ID)
    expect(agentConnectionValueValid(value())).toBe(false)
    await fireEvent.input(screen.getByLabelText("New agent name"), {
      target: { value: "Research" },
    })
    expect(agentConnectionValueValid(value())).toBe(true)
    expect(agentTargetFor(value())).toEqual({ newAgentName: "Research" })
  })

  it("edits name, duration and cooldown", async () => {
    const value = renderForm({ duration: "1mo" })
    await fireEvent.input(screen.getByLabelText("Connection name"), {
      target: { value: "Claude Desktop" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "8 hours" }))
    await fireEvent.change(screen.getByLabelText("Session ends after"), {
      target: { value: "1800" },
    })
    expect(value()).toMatchObject({
      name: "Claude Desktop",
      duration: "8h",
      cooldownSeconds: 1800,
      agentId: "main",
    })
    expect(screen.getByRole("button", { name: "8 hours" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  })
})

describe("buildConsentRequest", () => {
  const params = {
    client_id: "https://claude.ai/mcp-oauth-client-metadata",
    redirect_uri: "https://claude.ai/cb",
    code_challenge: "abc",
    code_challenge_method: "S256",
    response_type: "code",
    state: "s1",
  }

  it("posts the duration, connection name, agent and cooldown", async () => {
    const body = buildConsentRequest(
      params,
      defaultAgentConnectionValue({
        duration: "1w",
        name: "Claude",
        agentId: "work",
        cooldownSeconds: 600,
      })
    )
    expect(body).toMatchObject({
      ...params,
      authorization_duration_seconds: 7 * 24 * 60 * 60,
      connection_name: "Claude",
      agent_id: "work",
      session_cooldown_seconds: 600,
    })
    expect(body?.new_agent_name).toBeUndefined()
  })

  it("posts new_agent_name instead of agent_id for a new agent", async () => {
    const body = buildConsentRequest(
      params,
      defaultAgentConnectionValue({
        duration: "1d",
        agentId: NEW_AGENT_ID,
        newAgentName: "Research",
      })
    )
    expect(body?.agent_id).toBeUndefined()
    expect(body?.new_agent_name).toBe("Research")
    expect(body?.authorization_duration_seconds).toBe(24 * 60 * 60)
  })

  it("sends partner CRM only when ticked, and confirms it", async () => {
    const scoped = {
      ...params,
      scope:
        "mcp:read mcp:write partner:crm:read partner:crm:write offline_access",
    }
    const connection = defaultAgentConnectionValue({ agentId: "work" })
    const unticked = buildConsentRequest(scoped, connection)
    expect(unticked?.scope).toBe("mcp:read mcp:write offline_access")
    expect(unticked?.confirmed_scopes).toBeUndefined()
    const ticked = buildConsentRequest(
      scoped,
      connection,
      false,
      undefined,
      undefined,
      false,
      ["partner:crm:read"]
    )
    expect(ticked?.scope).toBe(
      "mcp:read mcp:write offline_access partner:crm:read"
    )
    expect(ticked?.confirmed_scopes).toEqual(["partner:crm:read"])
  })

  it("refuses an invalid value", async () => {
    expect(
      buildConsentRequest(
        params,
        defaultAgentConnectionValue({ agentId: NEW_AGENT_ID, newAgentName: "" })
      )
    ).toBeNull()
  })

  it("asks for a connection that lasts until revoked, with no duration (DITTO-2489)", async () => {
    expect(CONSENT_DURATION).toBe("never")
    const body = buildConsentRequest(
      params,
      defaultAgentConnectionValue({
        duration: CONSENT_DURATION,
        agentId: "work",
      })
    )
    expect(body?.authorization_never_expires).toBe(true)
    // The backend refuses never_expires together with a duration.
    expect(body).not.toHaveProperty("authorization_duration_seconds")
  })
})
