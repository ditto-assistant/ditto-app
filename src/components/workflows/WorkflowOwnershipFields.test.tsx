/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { WorkflowOutputRouting, WorkflowOwner } from "@/api/recipes"
import {
  isWorkflowRoutingValid,
  normalizeWorkflowRouting,
  WorkflowOwnershipFields,
} from "./WorkflowOwnershipFields"

vi.mock("@/i18n", () => ({
  msg: (s: string) => s,
  useT: () => (text: string) => text,
  T: (props: { children: unknown }) => props.children,
}))

const lookedUpOwners = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useChatAgents", () => ({
  useArtifactOwnerAgents: (ids: () => readonly string[]) => ({
    isSuccess: true,
    get data() {
      lookedUpOwners(ids())
      return ids().includes("agent-old")
        ? [{ id: "agent-old", name: "Archived Bot", status: "archived" }]
        : []
    },
  }),
  useChatAgents: () => ({
    isSuccess: true,
    isPending: false,
    data: {
      agents: [
        { id: "main", kind: "main", name: "Main Agent", status: "active" },
        {
          id: "agent-triage",
          kind: "chat",
          name: "Inbox Triage",
          status: "active",
        },
        {
          id: "agent-old",
          kind: "chat",
          name: "Archived Bot",
          status: "archived",
        },
      ],
    },
  }),
}))

afterEach(cleanup)

describe("WorkflowOwnershipFields", () => {
  it("lists active Ditto agents, hides archived agents, and propagates owner & routing edits", () => {
    const onOwner = vi.fn()
    const onRouting = vi.fn()
    const [owner, setOwner] = createSignal<WorkflowOwner>({
      agentId: "main",
      agentUserId: "",
    })
    const [routing, setRouting] = createSignal<WorkflowOutputRouting>(
      normalizeWorkflowRouting(undefined)
    )

    render(() => (
      <WorkflowOwnershipFields
        owner={owner()}
        outputRouting={routing()}
        onChangeOwner={(next) => {
          setOwner(next)
          onOwner(next)
        }}
        onChangeRouting={(next) => {
          setRouting(next)
          onRouting(next)
        }}
      />
    ))

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    const labels = [...ownerSelect.options].map((o) => o.textContent)
    expect(labels).toEqual(["Ditto", "Inbox Triage"])

    fireEvent.change(ownerSelect, { target: { value: "agent-triage" } })
    expect(onOwner).toHaveBeenCalledWith({
      agentId: "agent-triage",
      agentUserId: "",
    })

    const destSelect = screen.getByTestId(
      "workflow-destination-select"
    ) as HTMLSelectElement
    fireEvent.change(destSelect, { target: { value: "thread" } })
    flush()
    expect(
      screen.getByTestId("workflow-destination-session-input")
    ).toBeTruthy()

    const sessionInput = screen.getByTestId(
      "workflow-destination-session-input"
    ) as HTMLInputElement
    fireEvent.input(sessionInput, { target: { value: "thread-xyz" } })
    flush()
    expect(onRouting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        destination: { kind: "thread", sessionId: "thread-xyz" },
      })
    )

    const wakeSelect = screen.getByTestId(
      "workflow-wake-mode-select"
    ) as HTMLSelectElement
    fireEvent.change(wakeSelect, { target: { value: "on_non_empty" } })
    flush()
    expect(onRouting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wake: expect.objectContaining({ mode: "on_non_empty" }),
      })
    )

    const overrideCheckbox = screen.getByTestId(
      "workflow-wake-override-checkbox"
    ) as HTMLInputElement
    expect(overrideCheckbox.checked).toBe(true)
    fireEvent.change(overrideCheckbox, { target: { checked: false } })
    flush()
    expect(onRouting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wake: expect.objectContaining({ allowStepOverride: false }),
      })
    )

    // Switching to inbox hides wake controls.
    fireEvent.change(destSelect, { target: { value: "inbox" } })
    flush()
    expect(screen.queryByTestId("workflow-wake-mode-select")).toBeNull()
  })

  it("clears previous agentUserId when reassigning owner and rejects blank thread IDs", () => {
    const onOwner = vi.fn()
    const onRouting = vi.fn()
    const [owner, setOwner] = createSignal<WorkflowOwner>({
      agentId: "main",
      agentUserId: "user-previous-owner",
    })
    const [routing, setRouting] = createSignal<WorkflowOutputRouting>({
      destination: { kind: "thread", sessionId: "   " },
      wake: { mode: "on_action_needed", allowStepOverride: true },
    })

    expect(isWorkflowRoutingValid(routing())).toBe(false)

    render(() => (
      <WorkflowOwnershipFields
        owner={owner()}
        outputRouting={routing()}
        onChangeOwner={(next) => {
          setOwner(next)
          onOwner(next)
        }}
        onChangeRouting={(next) => {
          setRouting(next)
          onRouting(next)
        }}
      />
    ))

    expect(screen.getByRole("alert")).toBeTruthy()

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    fireEvent.change(ownerSelect, { target: { value: "agent-triage" } })
    expect(onOwner).toHaveBeenCalledWith({
      agentId: "agent-triage",
      agentUserId: "",
    })
  })

  it("normalizes space main agent IDs to the Ditto option without adding a duplicate raw entry", () => {
    render(() => (
      <WorkflowOwnershipFields
        owner={{ agentId: "main:app_team_u1", agentUserId: "u1" }}
        outputRouting={normalizeWorkflowRouting(undefined)}
        onChangeOwner={vi.fn()}
        onChangeRouting={vi.fn()}
      />
    ))

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    expect(ownerSelect.value).toBe("main")
    const values = [...ownerSelect.options].map((o) => o.value)
    expect(values).toEqual(["main", "agent-triage"])
  })

  it.each([
    ["agent-old", "Archived Bot"],
    ["agent-gone", "agent-gone"],
  ])("keeps an owner that is no longer listed: %s as %s", (agentId, label) => {
    render(() => (
      <WorkflowOwnershipFields
        owner={{ agentId, agentUserId: "" }}
        onChangeOwner={vi.fn()}
        onChangeRouting={vi.fn()}
      />
    ))

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    expect(ownerSelect.value).toBe(agentId)
    expect([...ownerSelect.options].map((o) => o.textContent)).toEqual([
      "Ditto",
      "Inbox Triage",
      label,
    ])
    expect(lookedUpOwners).toHaveBeenLastCalledWith([agentId])
  })

  // DITTO-4490: the server refuses an inbox routing that can wake an agent, and
  // the wake controls are hidden there, so the workflow could not be saved.
  it("sends no wake setting with Inbox only and restores it afterwards", () => {
    const [routing, setRouting] = createSignal<
      WorkflowOutputRouting | undefined
    >({
      destination: { kind: "owner_thread" },
      wake: {
        mode: "on_failure",
        outcomes: { failed: "wake", completedEmpty: "silent" },
        allowStepOverride: true,
      },
    })
    render(() => (
      <WorkflowOwnershipFields
        outputRouting={routing()}
        onChangeOwner={vi.fn()}
        onChangeRouting={setRouting}
      />
    ))
    const choose = (kind: string) => {
      fireEvent.change(screen.getByTestId("workflow-destination-select"), {
        target: { value: kind },
      })
      flush()
    }

    choose("inbox")
    expect(routing()).toEqual({
      destination: { kind: "inbox" },
      wake: {
        mode: "never",
        outcomes: { completedEmpty: "silent" },
        allowStepOverride: false,
      },
    })

    choose("owner_thread")
    expect(routing()?.wake).toEqual({
      mode: "on_failure",
      outcomes: { failed: "wake", completedEmpty: "silent" },
      allowStepOverride: true,
    })
  })

  it("wakes on action needed when a saved Inbox only workflow moves to a chat", () => {
    const onRouting = vi.fn()
    render(() => (
      <WorkflowOwnershipFields
        outputRouting={{
          destination: { kind: "inbox" },
          wake: { mode: "never", allowStepOverride: false },
        }}
        onChangeOwner={vi.fn()}
        onChangeRouting={onRouting}
      />
    ))
    fireEvent.change(screen.getByTestId("workflow-destination-select"), {
      target: { value: "owner_thread" },
    })
    flush()
    expect(onRouting).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wake: { mode: "on_action_needed", allowStepOverride: true },
      })
    )
  })

  it("sets when a workflow interrupts and keeps it through other edits", () => {
    const [routing, setRouting] = createSignal<
      WorkflowOutputRouting | undefined
    >(undefined)
    render(() => (
      <WorkflowOwnershipFields
        outputRouting={routing()}
        notifyWhenUnset="every"
        onChangeOwner={vi.fn()}
        onChangeRouting={setRouting}
      />
    ))
    const select = screen.getByTestId(
      "workflow-notify-select"
    ) as HTMLSelectElement
    // Saved before the setting existed: it interrupts on every run.
    expect(select.value).toBe("every")
    expect(screen.queryByTestId("workflow-notify-about-input")).toBeNull()

    fireEvent.change(select, { target: { value: "matters" } })
    flush()
    fireEvent.input(screen.getByTestId("workflow-notify-about-input"), {
      target: { value: "a flight under $400" },
    })
    flush()
    fireEvent.change(screen.getByTestId("workflow-destination-select"), {
      target: { value: "inbox" },
    })
    flush()
    expect(routing()).toMatchObject({
      destination: { kind: "inbox" },
      notify: { when: "matters", about: "a flight under $400" },
    })
  })
})
