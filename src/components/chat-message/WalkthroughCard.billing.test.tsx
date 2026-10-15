import { readFileSync } from "node:fs"
import { render, screen } from "@solidjs/testing-library"
import { expect, it, vi } from "vitest"
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => "",
    setMessage: vi.fn(),
    focusMainInput: vi.fn(),
  }),
}))
import { WalkthroughCard } from "./WalkthroughCard"
it("renders a user-facing sign-in prerequisite for agent billing", () => {
  render(() => (
    <WalkthroughCard
      walkthrough={{
        kind: "capability_walkthrough",
        query: "billing",
        capabilities: [
          {
            title: "Manage billing",
            summary: "",
            category: "",
            kind: "",
            how_to: [],
            deep_link: "",
            example_queries: [],
            requires: ["authenticated"],
          },
        ],
      }}
    />
  ))
  expect(screen.getByText(/Requires/).parentElement).toHaveTextContent(
    "Signed in"
  )
  expect(screen.queryByText("authenticated")).toBeNull()
})
it("provides a translated sign-in prerequisite in all supported locales", () => {
  for (const locale of [
    "en",
    "es",
    "fr",
    "de",
    "it",
    "pt-BR",
    "ja",
    "ko",
    "zh-CN",
  ]) {
    const messages = JSON.parse(
      readFileSync(`src/locales/${locale}.json`, "utf8")
    )
    expect(messages["Signed in"]).toBeTruthy()
    if (locale !== "en") expect(messages["Signed in"]).not.toBe("Signed in")
  }
})
