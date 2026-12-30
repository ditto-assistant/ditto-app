import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Host } from "@/api/sessionControl"

const mocks = vi.hoisted(() => ({
  hosts: (() => [] as Host[] | undefined) as () => Host[] | undefined,
  endpoints: [] as { slug: string }[],
  startHostSession: vi.fn(),
  openThread: vi.fn(),
}))

vi.mock("@/hooks/useSessionControl", () => ({
  useHosts: () => ({ hosts: () => mocks.hosts(), query: {} }),
}))

vi.mock("@/hooks/useInferenceEndpoints", () => ({
  useInferenceEndpoints: () => ({
    get isSuccess() {
      return true
    },
    get data() {
      return { endpoints: mocks.endpoints }
    },
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
  }),
}))

vi.mock("@/api/sessionControl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/sessionControl")>()
  return {
    ...actual,
    startHostSession: (...args: unknown[]) => mocks.startHostSession(...args),
  }
})

import DesktopSubscriptionLauncher from "./DesktopSubscriptionLauncher"

function makeHost(patch: Partial<Host> = {}): Host {
  return {
    id: "host-mac",
    name: "Peyton's Mac",
    kind: "desktop",
    online: true,
    sessionStart: true,
    sessions: [],
    inventory: {
      harnesses: [
        {
          id: "claude-code",
          installed: true,
          startable: true,
          signedIn: true,
          inference: ["router", "native"],
        },
        {
          id: "gemini",
          installed: true,
          startable: true,
          signedIn: true,
          inference: ["native"],
        },
      ],
      projects: [],
      defaultInference: "router",
      router: { available: true, endpoint: "default-ep" },
    },
    ...patch,
  }
}

describe("DesktopSubscriptionLauncher", () => {
  beforeEach(() => {
    mocks.hosts = () => []
    mocks.endpoints = [{ slug: "my-tools" }]
    mocks.startHostSession.mockReset()
    mocks.openThread.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it("stays hidden when no online host accepts session starts", () => {
    const queryClient = new QueryClient()
    mocks.hosts = () => [makeHost({ online: false })]
    render(() => (
      <QueryClientProvider client={queryClient}>
        <TranslationProvider translations={{}}>
          <DesktopSubscriptionLauncher />
        </TranslationProvider>
      </QueryClientProvider>
    ))
    expect(screen.queryByTestId("desktop-subscription-launcher")).toBeNull()
  })

  it("starts a BYOS chat session on Gemini native with zero projects and opens the thread", async () => {
    const queryClient = new QueryClient()
    const [hosts] = createSignal<Host[]>([makeHost()])
    mocks.hosts = hosts
    mocks.startHostSession.mockResolvedValue({
      threadId: "thread-chat-1",
      sessionId: "sess-chat-1",
      hostId: "host-mac",
      sessionMode: "chat",
    })
    const onNavigate = vi.fn()

    render(() => (
      <QueryClientProvider client={queryClient}>
        <TranslationProvider translations={{}}>
          <DesktopSubscriptionLauncher onNavigate={onNavigate} />
        </TranslationProvider>
      </QueryClientProvider>
    ))

    fireEvent.click(
      await screen.findByTestId("desktop-subscription-launcher-open")
    )

    const harnessSelect = (await screen.findByLabelText(
      "Subscription CLI"
    )) as HTMLSelectElement
    // Defaults to native inference when signed in natively.
    const routeSelect = screen.getByLabelText(
      "Billing & inference route"
    ) as HTMLSelectElement
    expect(routeSelect.value).toBe("native")

    // Switch to Gemini and verify Hybrid Coding is disabled with 0 projects.
    fireEvent.change(harnessSelect, { target: { value: "gemini" } })
    expect(
      (screen.getByTestId("byos-mode-coding") as HTMLButtonElement).disabled
    ).toBe(true)

    fireEvent.input(screen.getByLabelText("Initial message"), {
      target: { value: "Summarize my week using Ditto memories" },
    })
    await waitFor(() =>
      expect(
        (screen.getByTestId("byos-launcher-submit") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    fireEvent.click(screen.getByTestId("byos-launcher-submit"))

    await waitFor(() => expect(mocks.startHostSession).toHaveBeenCalledTimes(1))
    expect(mocks.startHostSession).toHaveBeenCalledWith(
      "host-mac",
      expect.objectContaining({
        harness: "gemini",
        sessionMode: "chat",
        project: "__ditto_chat__",
        inference: "native",
        prompt: "Summarize my week using Ditto memories",
      })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("thread-chat-1")
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })

  it("starts T3 Code in a project without asking for a Ditto endpoint", async () => {
    const queryClient = new QueryClient()
    const base = { installed: true, startable: true, inference: ["native"] }
    mocks.hosts = () => [
      makeHost({
        inventory: {
          harnesses: [
            { ...base, id: "codex", signedIn: true },
            { ...base, id: "t3code", signedIn: null },
          ],
          projects: ["ditto-app"],
        },
      }),
    ]
    mocks.startHostSession.mockResolvedValue({
      threadId: "thread-t3",
      sessionId: "sess-t3",
      hostId: "host-mac",
      sessionMode: "coding",
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <TranslationProvider translations={{}}>
          <DesktopSubscriptionLauncher />
        </TranslationProvider>
      </QueryClientProvider>
    ))
    fireEvent.click(
      await screen.findByTestId("desktop-subscription-launcher-open")
    )
    expect(await screen.findByLabelText("Ditto endpoint")).toBeTruthy()
    fireEvent.change(await screen.findByLabelText("Subscription CLI"), {
      target: { value: "t3code" },
    })
    await waitFor(() =>
      expect(
        (screen.getByTestId("byos-mode-chat") as HTMLButtonElement).disabled
      ).toBe(true)
    )
    expect(screen.queryByLabelText("Ditto endpoint")).toBeNull()
    fireEvent.input(screen.getByLabelText("Initial message"), {
      target: { value: "Fix the flaky test" },
    })
    await waitFor(() =>
      expect(
        (screen.getByTestId("byos-launcher-submit") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    fireEvent.click(screen.getByTestId("byos-launcher-submit"))
    await waitFor(() => expect(mocks.startHostSession).toHaveBeenCalledTimes(1))
    const request = mocks.startHostSession.mock.calls[0]![1]
    expect(request).toMatchObject({
      harness: "t3code",
      sessionMode: "coding",
      project: "ditto-app",
      inference: "native",
    })
    expect(request.endpoint).toBeUndefined()
  })

  it("supports Hybrid coding + chat mode with project selection", async () => {
    const queryClient = new QueryClient()
    const [hosts] = createSignal<Host[]>([
      makeHost({
        inventory: {
          harnesses: [
            {
              id: "grok",
              installed: true,
              startable: true,
              signedIn: true,
              inference: ["native"],
            },
          ],
          projects: ["ditto-app", "backend"],
          router: { available: true, endpoint: "default-ep" },
        },
      }),
    ])
    mocks.hosts = hosts
    mocks.startHostSession.mockResolvedValue({
      threadId: "thread-code-1",
      sessionId: "sess-code-1",
      hostId: "host-mac",
      sessionMode: "coding",
    })

    render(() => (
      <QueryClientProvider client={queryClient}>
        <TranslationProvider translations={{}}>
          <DesktopSubscriptionLauncher />
        </TranslationProvider>
      </QueryClientProvider>
    ))

    fireEvent.click(
      await screen.findByTestId("desktop-subscription-launcher-open")
    )
    fireEvent.click(await screen.findByTestId("byos-mode-coding"))
    fireEvent.change(await screen.findByLabelText("Project folder"), {
      target: { value: "backend" },
    })
    fireEvent.input(screen.getByLabelText("Initial message"), {
      target: { value: "Inspect failing tests" },
    })
    await waitFor(() =>
      expect(
        (screen.getByTestId("byos-launcher-submit") as HTMLButtonElement)
          .disabled
      ).toBe(false)
    )
    fireEvent.click(screen.getByTestId("byos-launcher-submit"))

    await waitFor(() => expect(mocks.startHostSession).toHaveBeenCalledTimes(1))
    expect(mocks.startHostSession).toHaveBeenCalledWith(
      "host-mac",
      expect.objectContaining({
        harness: "grok",
        sessionMode: "coding",
        project: "backend",
        inference: "native",
        prompt: "Inspect failing tests",
      })
    )
    expect(mocks.openThread).toHaveBeenCalledWith("thread-code-1")
  })
})
