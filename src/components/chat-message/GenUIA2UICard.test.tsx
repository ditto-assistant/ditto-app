/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { DEFAULT_APPEARANCE } from "@/lib/appearance"
import { afterEach, describe, expect, it, vi } from "vitest"

const submit = vi.fn(async () => ({ status: "started" as const }))
const setMessage = vi.fn()

// The card submits through the normal composer path; stub it so the test
// asserts wiring rather than the whole chat pipeline.
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ setMessage, handleSubmit: submit }),
}))

// The card resolves fileIds against the viewer's own artifacts and can open
// one in Files. Both are app-wide providers; stub them so this stays a unit
// test of the card rather than of the shell.
const openFiles = vi.fn()
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openFiles }),
}))
// Stateful, so a change and its undo are both observable.
let themeState = "dark"
const setAppearance = vi.fn((patch: { theme?: string }) => {
  if (patch.theme) themeState = patch.theme
})
vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ ...DEFAULT_APPEARANCE, theme: themeState }),
    setAppearance,
    resetAppearance: () => {},
    effectiveTheme: () => "dark",
  }),
}))
vi.mock("@/hooks/useEnterKeyBehavior", () => ({
  useEnterKeyBehavior: () => ({
    enterKeyBehavior: () => "send",
    setEnterKeyBehavior: vi.fn(),
    isPending: false,
  }),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  ALL_AGENT_ARTIFACTS_ID: "__all__",
  useAgentArtifacts: () => ({
    isPending: false,
    isLoading: false,
    data: { items: [] },
  }),
}))

import GenUIA2UICard, { GenUICardSchema } from "./GenUIA2UICard"
import { renderGenerativeCard } from "./GenerativeCardRuntime"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  themeState = "dark"
})

/** A card exactly as backend#2125's gen_ui tool emits it. */
const card = {
  kind: "gen_ui",
  version: "1",
  uiId: "ui-1",
  placement: "inline",
  presentation: "review",
  state: "approval",
  eyebrow: "Founder Ops",
  title: "Ready to share the launch brief?",
  summary: "Sharing notifies six people.",
  sections: [
    {
      type: "facts",
      title: "What will be shared",
      body: "",
      items: [
        {
          id: "f1",
          label: "File",
          value: "Launch brief.pdf",
          description: "",
          status: "ready",
        },
      ],
    },
  ],
  actions: [
    {
      id: "send",
      label: "Share it",
      kind: "respond",
      response: "Share the launch brief",
      style: "primary",
    },
  ],
}

describe("gen_ui integration", () => {
  it("is accepted by the shared generative-card runtime", () => {
    // Proves the adapter is registered, not just that the component exists.
    expect(renderGenerativeCard(card, { toolCallId: "t1" })).toBeTruthy()
  })

  it("rejects a malformed card rather than rendering a partial surface", () => {
    expect(renderGenerativeCard({ ...card, title: "" })).toBeNull()
    expect(renderGenerativeCard({ ...card, sections: [] })).toBeNull()
  })

  it("validates the A2UI envelope rather than trusting the flat fields", () => {
    // backend#2125 ships `a2ui` alongside the semantic fields, and the shared
    // protocol re-materializes the card from that envelope. A malformed
    // envelope must fail closed — a schema that merely ignored the extra key
    // would happily render the (unverified) flat copy instead.
    expect(renderGenerativeCard({ ...card, a2ui: {} })).toBeNull()
    expect(
      renderGenerativeCard({ ...card, a2ui: { mimeType: "text/plain" } })
    ).toBeNull()
  })

  it("renders the backend data as real product UI", () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    // Header + summary come through...
    expect(screen.getByText("Ready to share the launch brief?")).toBeTruthy()
    // ...and the `facts` section became an actual table, not a text blob.
    const table = document.querySelector(".table")
    expect(table).toBeTruthy()
    expect(table?.textContent).toContain("Launch brief.pdf")
  })

  it("marks itself as a conversation object for the V2 card material", () => {
    const { container } = render(() => (
      <GenUIA2UICard card={GenUICardSchema.parse(card)} />
    ))
    expect(
      container.querySelector("[data-chat-inline-card]"),
      "must opt into V2's light chat-card material"
    ).toBeTruthy()
  })

  it("sends the action's response through the composer", async () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    const button = screen.getByRole("button", { name: /Share it/ })
    button.click()
    await Promise.resolve()
    await Promise.resolve()

    // The backend's `response` string is what gets sent — not the label.
    expect(setMessage).toHaveBeenCalledWith("Share the launch brief")
    expect(submit).toHaveBeenCalledOnce()
  })

  it("re-enables the card when the composer could not send", async () => {
    submit.mockResolvedValueOnce({ status: "unavailable" } as never)
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    const button = screen.getByRole("button", { name: /Share it/ })
    button.click()
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    // Nothing went out, so the card must not look permanently answered.
    expect(screen.queryByText(/^Sent/)).toBeNull()
  })
})

describe("setting controls actually change settings", () => {
  const settingCard = {
    ...card,
    settingControl: {
      key: "theme",
      label: "Theme",
      current: "dark",
      options: [
        { value: "dark", label: "Dark", description: "" },
        { value: "light", label: "Light", description: "" },
        { value: "sepia", label: "Sepia", description: "" },
      ],
    },
  }

  it("applies the chosen value through the real setter", async () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(settingCard)} />)
    const light = screen.getByRole("radio", { name: /Light/ })
    light.click()
    await Promise.resolve()

    // Before this, the bridge emitted `settingChange` and nothing listened —
    // the control moved and the app never changed.
    expect(setAppearance).toHaveBeenCalledWith({ theme: "light" })
  })

  it("refuses a value outside the setting's own options", async () => {
    // The card cannot write a value the user could not have picked.
    const { applySetting } = await import("@/a2ui/settings/registry")
    const host = {
      appearance: () => DEFAULT_APPEARANCE,
      setAppearance,
      enterKeyBehavior: () => "send",
      setEnterKeyBehavior: () => {},
    }
    expect(applySetting(host, "theme", "neon")).toBe(false)
    expect(setAppearance).not.toHaveBeenCalled()
  })
})

describe("placement and presentation are honoured", () => {
  it("marks an attention card so it does not read as one more inline block", () => {
    // Both fields were validated on the wire and then ignored by the renderer:
    // an "attention" card rendered identically to an inline one.
    const { container } = render(() => (
      <GenUIA2UICard
        card={GenUICardSchema.parse({
          ...card,
          placement: "attention",
          presentation: "choice",
        })}
      />
    ))
    const surface = container.querySelector(".ditto-a2ui")
    expect(surface?.getAttribute("data-placement")).toBe("attention")
    expect(surface?.getAttribute("data-presentation")).toBe("choice")
  })

  it("distinguishes a receipt from a request", () => {
    const { container } = render(() => (
      <GenUIA2UICard
        card={GenUICardSchema.parse({
          ...card,
          placement: "inline",
          presentation: "receipt",
        })}
      />
    ))
    expect(
      container.querySelector(".ditto-a2ui")?.getAttribute("data-presentation")
    ).toBe("receipt")
  })
})

describe("a card's changes can be taken back", () => {
  const themeCard = {
    ...card,
    settingControl: {
      key: "theme",
      label: "Theme",
      current: "dark",
      options: [
        { value: "dark", label: "Dark", description: "" },
        { value: "light", label: "Light", description: "" },
        { value: "sepia", label: "Sepia", description: "" },
      ],
    },
  }

  it("names what changed and restores it on undo", async () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(themeCard)} />)
    screen.getByRole("radio", { name: /Light/ }).click()
    await Promise.resolve()

    // The user must be told what moved, in their own words...
    expect(screen.getByText(/changed from/i).textContent).toContain("Dark")
    expect(themeState).toBe("light")

    // ...and be one action away from putting it back.
    screen.getByRole("button", { name: "Undo" }).click()
    await Promise.resolve()
    expect(themeState, "undo must restore the previous value").toBe("dark")
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("offers no undo until something has actually changed", () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(themeCard)} />)
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })
})

describe("cards can be collapsed", () => {
  it("collapses and expands, and shows its title only once", () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    // Expanded: the card renders the title; the toggle must not repeat it.
    expect(screen.getAllByText(card.title)).toHaveLength(1)

    const toggle = screen.getByRole("button", { name: /Collapse/ })
    toggle.click()
    expect(document.querySelector(".ditto-a2ui")).toBeNull()
    // Collapsed, the toggle carries the title so the row still identifies it.
    expect(screen.getByText(card.title)).toBeTruthy()

    screen.getByRole("button", { name: /Expand/ }).click()
    expect(document.querySelector(".ditto-a2ui")).toBeTruthy()
  })

  it("says so when a collapsed card still wants something", () => {
    // Hiding an unanswered request behind a chevron is how approvals get
    // missed, so a collapsed asking card keeps a visible marker.
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    screen.getByRole("button", { name: /Collapse/ }).click()
    expect(screen.getByText("Needs you")).toBeTruthy()
  })

  it("starts expanded", () => {
    render(() => <GenUIA2UICard card={GenUICardSchema.parse(card)} />)
    expect(document.querySelector(".ditto-a2ui")).toBeTruthy()
  })
})
