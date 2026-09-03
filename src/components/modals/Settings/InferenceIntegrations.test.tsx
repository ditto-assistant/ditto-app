/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import InferenceIntegrations, {
  apiRootOf,
  integrationText,
} from "./InferenceIntegrations"

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Check: Icon, ClipboardCopy: Icon }
})

describe("InferenceIntegrations", () => {
  it("renders Cline first and switches tabs", () => {
    render(() => (
      <InferenceIntegrations baseUrl="https://api.test/v1" model="fable-work" />
    ))
    expect(screen.getAllByText(/OpenAI Compatible/).length).toBeGreaterThan(0)
    expect(screen.getByText(/https:\/\/api.test\/v1$/)).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Claude Code" }))
    expect(
      screen.getByText(/ANTHROPIC_BASE_URL=https:\/\/api.test$/)
    ).toBeTruthy()
    expect(screen.getByText(/ANTHROPIC_API_KEY=ditto_inf_/)).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "Vercel AI SDK" }))
    expect(screen.getByText(/ditto.chat\("fable-work"\)/)).toBeTruthy()
  })

  it("builds copy text per integration", () => {
    expect(apiRootOf("https://api.test/v1")).toBe("https://api.test")
    expect(integrationText("curl", "https://api.test/v1", "m")).toContain(
      "https://api.test/v1/chat/completions"
    )
    expect(integrationText("cursor", "https://api.test/v1", "m")).toContain(
      "Custom model            m"
    )
  })
})
