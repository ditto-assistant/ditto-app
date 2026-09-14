/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import InferenceIntegrations, {
  apiRootOf,
  integrationText,
  KEY_PLACEHOLDER,
} from "./InferenceIntegrations"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Check: Icon, ClipboardCopy: Icon }
})

describe("InferenceIntegrations", () => {
  it("renders the Ditto CLI first and switches tabs", () => {
    render(() => (
      <InferenceIntegrations baseUrl="https://api.test/v1" model="fable-work" />
    ))
    expect(
      screen.getByText(/npx -y @heyditto\/cli claude --endpoint fable-work/)
    ).toBeTruthy()
    expect(
      screen.getByText(/npx -y @heyditto\/cli codex --endpoint fable-work/)
    ).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Cline" }))
    expect(screen.getAllByText(/OpenAI Compatible/).length).toBeGreaterThan(0)
    expect(screen.getByText(/https:\/\/api.test\/v1$/)).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Claude Code" }))
    expect(
      screen.getByText(/ANTHROPIC_BASE_URL=https:\/\/api.test$/)
    ).toBeTruthy()
    expect(
      screen.getByText((text) =>
        text.includes("ANTHROPIC_AUTH_TOKEN=" + KEY_PLACEHOLDER)
      )
    ).toBeTruthy()
    expect(screen.getByText(/X-Ditto-Session-Id: my-project/)).toBeTruthy()
    expect(screen.queryByText(/ANTHROPIC_API_KEY=/)).toBeNull()
    fireEvent.click(screen.getByRole("tab", { name: "Vercel AI SDK" }))
    expect(screen.getByText(/ditto.chat\("fable-work"\)/)).toBeTruthy()
  })

  it("embeds the fresh key and shows a Responses-wire Codex config", () => {
    render(() => (
      <InferenceIntegrations
        baseUrl="https://api.test/v1"
        model="work"
        apiKey="ditto_inf_abc123"
      />
    ))
    fireEvent.click(screen.getByRole("tab", { name: "Codex CLI" }))
    expect(screen.getAllByText(/ditto_inf_abc123/).length).toBeGreaterThan(0)
    expect(screen.getByText(/^model_provider = "ditto"/)).toBeTruthy()
    expect(screen.getByText(/^wire_api = "responses"/)).toBeTruthy()
    expect(screen.queryByText(/^wire_api = "chat"/)).toBeNull()
    expect(
      screen.getByText(/-c model_providers.ditto.wire_api="responses"/)
    ).toBeTruthy()
    const text = integrationText("codex", "https://api.test/v1", "work", "k1")
    expect(text).toContain("export DITTO_API_KEY=k1")
    expect(text).toContain('base_url="https://api.test/v1"')
    expect(text).not.toContain('wire_api = "chat"')
  })

  it("targets the router host for API-key traffic", () => {
    expect(apiRootOf("https://router.heyditto.ai/v1")).toBe(
      "https://router.heyditto.ai"
    )
    const text = integrationText(
      "claude-code",
      "https://router.heyditto.ai/v1",
      "m"
    )
    expect(text).toContain("ANTHROPIC_BASE_URL=https://router.heyditto.ai")
    expect(text).not.toContain("api.heyditto.ai")
  })

  it("builds copy text per integration", () => {
    expect(apiRootOf("https://api.test/v1")).toBe("https://api.test")
    expect(integrationText("curl", "https://api.test/v1", "m")).toContain(
      "https://api.test/v1/chat/completions"
    )
    expect(integrationText("cursor", "https://api.test/v1", "m")).toContain(
      "Custom model            m"
    )
    expect(integrationText("ditto-cli", "https://api.test/v1", "m")).toBe(
      [
        "npx -y @heyditto/cli login",
        "npx -y @heyditto/cli claude --endpoint m",
        "npx -y @heyditto/cli codex --endpoint m",
      ].join("\n")
    )
  })
})
