import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import V2ExternalSaveDestinationsDialog from "./V2ExternalSaveDestinationsDialog"

const state = vi.hoisted(() => ({
  uid: (): string | undefined => "owner",
  kg: (): string | undefined => "",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (state.uid() ? { uid: state.uid() } : null) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.kg(),
}))
vi.mock("@/components/agents/AgentConnectionsCard", () => ({
  default: (props: {
    agentId?: string
    destinationsOnly?: boolean
    onOpenSetup?: () => void
  }) => (
    <div
      data-testid="connections"
      data-agent={props.agentId ?? "all"}
      data-destinations={props.destinationsOnly}
    >
      <button onClick={() => props.onOpenSetup?.()}>Setup</button>
    </div>
  ),
}))
vi.mock("@/components/ui/dialog", () => ({
  Dialog: (props: { open: boolean; children: JSX.Element }) => (
    <div data-open={props.open}>{props.children}</div>
  ),
  DialogContent: (props: { children: JSX.Element }) => (
    <section role="dialog">{props.children}</section>
  ),
  DialogHeader: (props: { children: JSX.Element }) => (
    <header>{props.children}</header>
  ),
  DialogTitle: (props: { children: JSX.Element }) => <h2>{props.children}</h2>,
  DialogDescription: (props: { children: JSX.Element }) => (
    <p>{props.children}</p>
  ),
}))

beforeEach(() => {
  state.uid = () => "owner"
  state.kg = () => ""
})
afterEach(cleanup)

describe("external save destinations dialog", () => {
  it("uses an exact contextual ID, never an agent name as a connection identity", async () => {
    const setup = vi.fn()
    render(() => (
      <V2ExternalSaveDestinationsDialog
        agentId="agent-123"
        agentName="Work"
        onClose={vi.fn()}
        onOpenSetup={setup}
      />
    ))
    expect(screen.getByTestId("connections").dataset.agent).toBe("agent-123")
    expect(screen.getByTestId("connections").dataset.destinations).toBe("true")
    expect(
      screen.getByText(/Existing chats and memories stay where they are/)
    ).toBeTruthy()
    expect(screen.getByText("Work")).toBeTruthy()
    await fireEvent.click(screen.getByRole("button", { name: "Setup" }))
    expect(setup).toHaveBeenCalledOnce()
  })

  it("opens all connections without substituting the active agent", () => {
    render(() => (
      <V2ExternalSaveDestinationsDialog
        agentName="Display only"
        onClose={vi.fn()}
      />
    ))
    expect(screen.getByTestId("connections").dataset.agent).toBe("all")
    expect(screen.queryByText("Display only")).toBeNull()
  })

  it.each(["account", "Space"])(
    "unmounts the editor when %s changes",
    (kind) => {
      const [uid, setUid] = createSignal<string | undefined>("owner")
      const [kg, setKg] = createSignal<string | undefined>("")
      state.uid = uid
      state.kg = kg
      const close = vi.fn()
      render(() => <V2ExternalSaveDestinationsDialog onClose={close} />)
      expect(screen.getByTestId("connections")).toBeTruthy()
      if (kind === "account") setUid("other")
      else setKg("other-space")
      expect(screen.queryByTestId("connections")).toBeNull()
      expect(close).toHaveBeenCalledOnce()
    }
  )

  it("does not mount editable controls for an unresolved Space", () => {
    state.kg = () => undefined
    const close = vi.fn()
    render(() => <V2ExternalSaveDestinationsDialog onClose={close} />)
    expect(screen.queryByTestId("connections")).toBeNull()
    expect(close).toHaveBeenCalledOnce()
  })
})
