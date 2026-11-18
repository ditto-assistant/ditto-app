import { createSignal } from "solid-js"
import type { HomeSection } from "@/lib/homeLayout"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { HomeTurn } from "@/hooks/useHomePanels"
import type { HomePanelsResult } from "@/lib/homePanels"
import {
  answerTermsRetry,
  markTermsSendHoldSync,
  publishTermsSendHold,
  setConversationalOnboarding,
} from "@/components/onboarding/conversationalOnboardingState"
import { HomeChatWorkspace } from "./HomeChatWorkspace"
import {
  resetAwayDigest,
  setAwayDigestPending,
  settleAwayDigest,
} from "@/lib/awayDigest"

const mocks = vi.hoisted(() => ({
  fail: false,
  memory: false,
  photo: false,
  open: vi.fn(),
  filter: vi.fn(),
  hidden: vi.fn(),
  focus: vi.fn(),
  reset: vi.fn(),
  openMain: vi.fn(),
  answer: "One conversation to return to.",
  restored: null as null | {
    result: HomePanelsResult | null
    question: string | null
    interrupted: string | null
    turns?: HomeTurn[]
  },
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => <span aria-hidden="true" />,
}))
// jsdom has no CSS.supports; the field's height is not under test here.
vi.mock("@/hooks/useAutoResizeTextarea", () => ({
  useAutoResizeTextarea: () => {},
}))
vi.mock("@/components/live/LiveModeDock", () => ({
  LiveModeButton: () => <button type="button" aria-label="Start live mode" />,
}))
// The handoff opens surfaces and the composer; here only its mount is under test.
vi.mock("./HomeContinueInChat", () => ({
  HomeContinueInChat: (props: {
    turns: { question: string; answer: string }[]
  }) => (
    <button
      type="button"
      data-handoff-turns={props.turns.length}
      data-handoff-answer={props.turns.at(-1)?.answer}
    >
      Continue with an agent
    </button>
  ),
}))
vi.mock("@/api/homeMemorySearch", () => ({
  searchHomeMemories: async () => ({
    sources: [],
    memories: [],
    query: "garden plans",
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openMainChat: mocks.openMain }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "alice" }) }),
}))
vi.mock("@/hooks/useHomePanels", async () => {
  const { createSignal } = await import("solid-js")
  return {
    useHomePanels: () => {
      const restored = mocks.restored
      const [turns, setTurns] = createSignal<HomeTurn[]>(
        restored?.turns ??
          (restored?.result
            ? [
                {
                  id: "restored",
                  question: restored.question ?? "",
                  result: restored.result,
                  status: "done",
                },
              ]
            : [])
      )
      const result = () =>
        [...turns()].reverse().find((turn) => turn.status === "done")?.result ??
        null
      const [error, setError] = createSignal<string | null>(null)
      return {
        result,
        turns,
        error,
        busy: () => false,
        progress: () => null,
        messages: () =>
          restored?.question
            ? [{ id: "q", role: "user" as const, content: restored.question }]
            : [],
        restored: () => !!restored,
        interrupted: () => restored?.interrupted ?? null,
        stop: vi.fn(),
        reset: () => {
          mocks.reset()
          setTurns([])
          setError(null)
        },
        submit: async (question: string) => {
          const id = `turn-${turns().length + 1}`
          if (mocks.fail) {
            setError("Home could not respond. Try again.")
            setTurns([
              ...turns(),
              { id, question, result: null, status: "error" },
            ])
            return null
          }
          setError(null)
          const plan: HomePanelsResult = {
            datasets: [],
            requests: [],
            message: mocks.answer,
            filter: { sourceIds: ["conversation:c1"] },
            panels: [
              {
                id: "result",
                title: "Weekend plans",
                layout: "list",
                sourceIds: ["conversation:c1"],
              },
            ],
          }
          if (mocks.memory) {
            plan.panels[0].sourceIds = ["memory:m1"]
            plan.panels[0].body = "Private retrieved summary"
            plan.memorySearch = {
              query: "garden plans",
              sources: [
                {
                  id: "memory:m1",
                  kind: "memory",
                  title: "Garden evidence",
                  excerpt:
                    "2026-11-05 · Human summary.\nprovider_user_id=internal raw message envelope",
                },
              ],
              memories: [],
            }
          }
          if (mocks.photo) {
            plan.filter = null
            plan.panels = [
              {
                id: "photos",
                title: "Your photos",
                layout: "gallery",
                sourceIds: ["memory:buddy:image:1"],
              },
            ]
            plan.memorySearch = {
              query: "Buddy dog",
              media: "images",
              sources: [
                {
                  id: "memory:buddy:image:1",
                  kind: "image",
                  title: "Buddy outdoors",
                  excerpt: "2024-10-26",
                },
              ],
              images: [
                {
                  sourceId: "memory:buddy:image:1",
                  memoryId: "buddy",
                  url: "https://photos.test/buddy.jpg",
                },
              ],
              memories: [],
            }
          }
          setTurns([...turns(), { id, question, result: plan, status: "done" }])
          return plan
        },
      }
    },
  }
})
const sources = [
  {
    id: "conversation:c1",
    kind: "conversation" as const,
    title: "Plan a garden",
    excerpt: "Seed planning",
    open: mocks.open,
  },
]
const mount = (scope = "alice:personal") =>
  render(() => {
    const [hidden, setHidden] = createSignal<HomeSection[]>([])
    const [filter, setFilter] = createSignal<string[] | null>(null)
    return (
      <div
        data-hidden={hidden().join(",")}
        data-filter={filter()?.join(",") ?? "all"}
      >
        <HomeChatWorkspace
          scope={scope}
          graphId=""
          sources={sources}
          loading={false}
          onFocusChange={mocks.focus}
          onFilter={(ids) => {
            setFilter(ids)
            mocks.filter(ids)
          }}
          onHidden={(sections) => {
            setHidden(sections)
            mocks.hidden(sections)
          }}
        />
      </div>
    )
  })
async function send() {
  await fireEvent.input(
    screen.getByRole("textbox", { name: "Ask Ditto about your Home" }),
    { target: { value: "Show my plans" } }
  )
  await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
  await waitFor(() =>
    expect(
      screen.getByText("One conversation to return to.")
    ).toBeInTheDocument()
  )
}
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mocks.fail = false
  mocks.memory = false
  mocks.photo = false
  mocks.answer = "One conversation to return to."
  mocks.restored = null
})
afterEach(cleanup)
describe("Home conversation UI", () => {
  it("filters in place, opens a real source, then restores the unfiltered Home", async () => {
    mount()
    await send()
    expect(mocks.filter).toHaveBeenLastCalledWith(["conversation:c1"])
    await fireEvent.click(screen.getByRole("button", { name: /Plan a garden/ }))
    expect(mocks.open).toHaveBeenCalledOnce()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show everything" })
    )
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
  })
  it("keeps the same composer through the dock and returns Home with an empty prompt", async () => {
    mount()
    const input = screen.getByRole("textbox")
    const composer = screen.getByRole("region", { name: "Chat with your Home" })
    expect(composer).toHaveAttribute("data-home-composer", "centered")
    input.focus()
    await send()
    expect(screen.getByRole("textbox")).toBe(input)
    expect(composer).toHaveAttribute("data-home-composer", "docked")
    // Cleared for the follow-up, and still where the keyboard is.
    expect(input).toHaveValue("")
    expect(input).toHaveFocus()
    expect(mocks.focus).toHaveBeenLastCalledWith(true)
    await fireEvent.click(screen.getByRole("button", { name: "Back to Home" }))
    expect(screen.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("")
    expect(mocks.focus).toHaveBeenLastCalledWith(false)
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
    expect(
      screen.queryByRole("region", { name: "Home response" })
    ).not.toBeInTheDocument()
    expect(composer).toHaveAttribute("data-home-composer", "centered")
    await waitFor(() => expect(input).toHaveFocus())
  })
  it("asks nothing while the account still owes consent (DITTO-2776)", async () => {
    setConversationalOnboarding({ uid: "alice", stage: "consent" })
    try {
      mount()
      const input = screen.getByRole("textbox", {
        name: "Ask Ditto about your Home",
      })
      await fireEvent.input(input, { target: { value: "Show my plans" } })
      await fireEvent.click(
        screen.getByRole("button", { name: "Send to Home" })
      )
      await fireEvent.keyDown(input, { key: "Enter" })
      // Not asked: no turn, the question is still in the box, and the
      // composer says why, in place.
      expect(
        screen.queryByRole("region", { name: "Home conversation" })
      ).toBeNull()
      expect(screen.queryByText("One conversation to return to.")).toBeNull()
      expect(input).toHaveValue("Show my plans")
      expect(screen.getByTestId("home-consent-hint")).toHaveTextContent(
        "Agree to the Terms to start. Your question will wait here."
      )
      // Typing again clears the line.
      await fireEvent.input(input, { target: { value: "Show my plans today" } })
      expect(screen.queryByTestId("home-consent-hint")).toBeNull()
    } finally {
      setConversationalOnboarding(null)
    }
    // Control: the same question goes once consent is given.
    cleanup()
    mount()
    await send()
  })

  it("keeps a typed draft over a held example chip, and says why (DITTO-2776)", async () => {
    setConversationalOnboarding({ uid: "alice", stage: "consent" })
    try {
      mount()
      const input = screen.getByRole("textbox", {
        name: "Ask Ditto about your Home",
      })
      await fireEvent.input(input, { target: { value: "my own words" } })
      // A chip cannot be tapped over a draft: it is disabled while the box
      // holds text, so it can never drop or replace what was typed.
      const chip = screen.getByRole("button", {
        name: /What needs my attention\?/,
      })
      expect(chip).toBeDisabled()
      await fireEvent.click(chip)
      await fireEvent.click(
        screen.getByRole("button", { name: "Send to Home" })
      )
      expect(input).toHaveValue("my own words")
      expect(screen.getByTestId("home-consent-hint")).toBeInTheDocument()
      expect(
        screen.queryByRole("region", { name: "Home conversation" })
      ).toBeNull()
    } finally {
      setConversationalOnboarding(null)
    }
  })

  it("clears the consent line once the Terms are accepted, not only on typing", async () => {
    setConversationalOnboarding({ uid: "alice", stage: "consent" })
    mount()
    const input = screen.getByRole("textbox", {
      name: "Ask Ditto about your Home",
    })
    await fireEvent.input(input, { target: { value: "Show my plans" } })
    await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
    expect(screen.getByTestId("home-consent-hint")).toBeInTheDocument()
    // Agreed elsewhere (the card): the hold lifts and the line goes, with
    // the question still waiting in the box.
    setConversationalOnboarding(null)
    await waitFor(() =>
      expect(screen.queryByTestId("home-consent-hint")).toBeNull()
    )
    expect(input).toHaveValue("Show my plans")
  })

  it("says the Terms could not be read, holds the question, and retries (DITTO-2776)", async () => {
    const retry = vi.fn()
    const stopRetry = answerTermsRetry(retry)
    render(() => {
      markTermsSendHoldSync()
      return null
    })
    publishTermsSendHold({ uid: "alice", terms: "error" })
    try {
      mount()
      const hint = await screen.findByTestId("terms-read-hint")
      expect(hint).toHaveTextContent(
        "We couldn't confirm your Terms. Retrying…"
      )
      const input = screen.getByRole("textbox", {
        name: "Ask Ditto about your Home",
      })
      await fireEvent.input(input, { target: { value: "Show my plans" } })
      await fireEvent.click(
        screen.getByRole("button", { name: "Send to Home" })
      )
      // Held: no turn, the question waits.
      expect(
        screen.queryByRole("region", { name: "Home conversation" })
      ).toBeNull()
      expect(input).toHaveValue("Show my plans")
      await fireEvent.click(screen.getByRole("button", { name: "Retry" }))
      expect(retry).toHaveBeenCalledOnce()
      // Recovered: accepted, so the line goes and the same question sends.
      publishTermsSendHold({ uid: "alice", terms: "accepted" })
      await waitFor(() =>
        expect(screen.queryByTestId("terms-read-hint")).toBeNull()
      )
      await fireEvent.click(
        screen.getByRole("button", { name: "Send to Home" })
      )
      await waitFor(() =>
        expect(
          screen.getByText("One conversation to return to.")
        ).toBeInTheDocument()
      )
    } finally {
      stopRetry()
      publishTermsSendHold(null)
    }
  })

  it("asks a follow-up as a second turn and keeps the first one", async () => {
    mount()
    await send()
    mocks.answer = "A second, shorter answer."
    const input = screen.getByRole("textbox")
    await fireEvent.input(input, { target: { value: "Make it shorter" } })
    await fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() =>
      expect(screen.getByText("A second, shorter answer.")).toBeInTheDocument()
    )
    const thread = screen.getByRole("region", { name: "Home conversation" })
    const turns = thread.querySelectorAll("[data-home-turn]")
    expect(turns).toHaveLength(2)
    expect(turns[0]).toHaveTextContent("Show my plans")
    expect(turns[0]).toHaveTextContent("One conversation to return to.")
    expect(turns[1]).toHaveTextContent("Make it shorter")
    expect(turns[1]).toHaveTextContent("A second, shorter answer.")
    expect(input).toHaveValue("")
    expect(
      screen.getAllByRole("region", { name: "Home response" })
    ).toHaveLength(2)
    // "Continue with an agent" sits right after the latest turn and carries
    // both answered turns.
    const actions = thread.querySelector("ol + [data-home-thread-actions]")
    expect(actions).not.toBe(null)
    expect(actions!.querySelector("[data-handoff-turns]")).toHaveAttribute(
      "data-handoff-turns",
      "2"
    )
  })
  it("returns Home with Escape without replacing the input", async () => {
    mount()
    const input = screen.getByRole("textbox")
    await send()
    await fireEvent.keyDown(input, { key: "Escape" })
    expect(screen.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("")
    expect(mocks.focus).toHaveBeenLastCalledWith(false)
    expect(
      screen.queryByRole("button", { name: "Back to Home" })
    ).not.toBeInTheDocument()
  })
  it("keeps the thread and a half-typed follow-up when Escape is pressed", async () => {
    mount()
    const input = screen.getByRole("textbox")
    await send()
    await fireEvent.input(input, {
      target: { value: "A follow-up I am still writing" },
    })
    await fireEvent.keyDown(input, { key: "Escape" })
    expect(input).toHaveValue("A follow-up I am still writing")
    expect(mocks.focus).not.toHaveBeenLastCalledWith(false)
    expect(
      screen.getByRole("button", { name: "Back to Home" })
    ).toBeInTheDocument()
  })
  it("keeps a typed draft when suggestion buttons are present", async () => {
    mount()
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "My unfinished question" },
    })
    expect(
      screen.getByRole("button", { name: "Show my photos" })
    ).toBeDisabled()
    expect(screen.getByRole("textbox")).toHaveValue("My unfinished question")
  })
  it("clearing a response restores filters and returns keyboard focus", async () => {
    mount()
    await send()
    await fireEvent.click(
      screen.getByRole("button", { name: "Show everything" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Home response" })
      ).not.toBeInTheDocument()
    )
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus())
  })
  it("pins and reloads a result only for the original scope", async () => {
    const view = mount()
    await send()
    await fireEvent.click(
      screen.getByRole("button", { name: "Pin Weekend plans" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Back to Home" }))
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Pinned to your Home" })
      ).toBeInTheDocument()
    )
    view.unmount()
    mount()
    expect(
      screen.getByRole("button", { name: "Unpin Weekend plans" })
    ).toBeInTheDocument()
    cleanup()
    mount("bob:personal")
    expect(
      screen.queryByRole("region", { name: "Pinned to your Home" })
    ).not.toBeInTheDocument()
  })
  it("retains the request when inference fails", async () => {
    mocks.fail = true
    mount()
    await fireEvent.input(screen.getByRole("textbox"), {
      target: { value: "Make a brief" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Try again")
    )
    // The failed question goes back in the box so it can be sent again.
    expect(screen.getByRole("textbox")).toHaveValue("Make a brief")
  })
  it("saves section visibility and restores it on reload", async () => {
    const view = mount()
    await fireEvent.click(screen.getByRole("checkbox", { name: "Photos" }))
    await waitFor(() =>
      expect(mocks.hidden).toHaveBeenLastCalledWith(["image"])
    )
    view.unmount()
    mount()
    expect(screen.getByRole("checkbox", { name: "Photos" })).not.toBeChecked()
  })
})

it("pins retrieved memory recipes once without persisting retrieved summaries", async () => {
  mocks.memory = true
  mount()
  await send()
  await fireEvent.click(
    screen.getByRole("button", { name: "Pin Weekend plans" })
  )
  expect(
    screen.getByRole("button", { name: "Pinned Weekend plans" })
  ).toBeDisabled()
  const saved = localStorage.getItem("ditto:home-layout:v1:alice:personal")
  expect(saved).toContain("garden plans")
  expect(saved).not.toContain("Private retrieved summary")
})

it("shows human memory summaries without the provider envelope", async () => {
  mocks.memory = true
  mount()
  await send()
  expect(screen.getByText("2026-11-05 · Human summary.")).toBeInTheDocument()
  expect(screen.queryByText(/provider_user_id/)).not.toBeInTheDocument()
})

it("renders retrieved photos and pins only the photo search recipe", async () => {
  mocks.photo = true
  mount()
  await fireEvent.input(
    screen.getByRole("textbox", { name: "Ask Ditto about your Home" }),
    { target: { value: "Photos of Buddy" } }
  )
  await fireEvent.click(screen.getByRole("button", { name: "Send to Home" }))
  await waitFor(() =>
    expect(screen.getByAltText("Buddy outdoors").getAttribute("src")).toBe(
      "https://photos.test/buddy.jpg"
    )
  )
  await fireEvent.click(screen.getByRole("button", { name: "Pin Your photos" }))
  await waitFor(() =>
    expect(
      localStorage.getItem("ditto:home-layout:v1:alice:personal")
    ).toContain("images")
  )
  expect(
    localStorage.getItem("ditto:home-layout:v1:alice:personal")
  ).not.toContain("https://photos.test")
})

describe("Home after a reload (DITTO-2146)", () => {
  const answer: HomePanelsResult = {
    datasets: [],
    requests: [],
    message: "PONG1608",
    filter: null,
    panels: [
      {
        id: "home-answer",
        title: "Ditto",
        layout: "brief",
        body: "PONG1608",
        sourceIds: [],
      },
    ],
  }

  it("opens docked on the restored answer, its question in the thread", async () => {
    mocks.restored = {
      result: answer,
      question: "QA usability 1608 ping, reply PONG1608",
      interrupted: null,
    }
    mount()
    expect(screen.getByRole("textbox")).toHaveValue("")
    expect(
      screen.getByRole("region", { name: "Chat with your Home" })
    ).toHaveAttribute("data-home-composer", "docked")
    expect(
      screen.getByText("QA usability 1608 ping, reply PONG1608")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("region", { name: "Home response" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("PONG1608").length).toBeGreaterThan(0)
    expect(
      screen.getByRole("button", { name: "Back to Home" })
    ).toBeInTheDocument()
    expect(mocks.focus).toHaveBeenCalledWith(true)
  })

  it("hands the agent a card-only answer once, not twice", () => {
    mocks.restored = {
      result: answer,
      question: "QA usability 1608 ping, reply PONG1608",
      interrupted: null,
    }
    mount()
    const handoff = document.querySelector("[data-handoff-answer]")
    // The message repeats the card body, so only the card is handed over.
    expect(handoff).toHaveAttribute("data-handoff-answer", "Ditto\nPONG1608")
  })

  it("restores every saved turn of the thread in order", () => {
    mocks.restored = {
      result: null,
      question: null,
      interrupted: null,
      turns: [
        {
          id: "t1",
          question: "What needs my attention?",
          result: { ...answer, message: "First", panels: [] },
          status: "done",
        },
        {
          id: "t2",
          question: "Only the urgent ones",
          result: answer,
          status: "done",
        },
      ],
    }
    mount()
    const turns = screen
      .getByRole("region", { name: "Home conversation" })
      .querySelectorAll("[data-home-turn]")
    expect(
      Array.from(turns, (turn) => turn.getAttribute("data-home-turn"))
    ).toEqual(["t1", "t2"])
    expect(turns[0]).toHaveTextContent("What needs my attention?")
    expect(turns[1]).toHaveTextContent("Only the urgent ones")
    expect(mocks.focus).toHaveBeenCalledWith(true)
  })

  it("puts an interrupted question back in the box, unsent", () => {
    mocks.restored = {
      result: null,
      question: null,
      interrupted: "Make me a catch-up brief",
    }
    mount()
    expect(screen.getByRole("textbox")).toHaveValue("Make me a catch-up brief")
    expect(screen.queryByRole("region", { name: "Home response" })).toBeNull()
    // Nothing was answered, so Home stays centered around the question.
    expect(
      screen.getByRole("region", { name: "Chat with your Home" })
    ).toHaveAttribute("data-home-composer", "centered")
  })

  it("forgets the restored answer on Show everything, so a reload cannot refilter", async () => {
    mocks.restored = {
      result: {
        datasets: [],
        requests: [],
        message: "One conversation to return to.",
        filter: { sourceIds: ["conversation:c1"] },
        panels: [
          {
            id: "result",
            title: "Weekend plans",
            layout: "list",
            sourceIds: ["conversation:c1"],
          },
        ],
      },
      question: "Show my plans",
      interrupted: null,
    }
    mount()
    await waitFor(() =>
      expect(mocks.filter).toHaveBeenLastCalledWith(["conversation:c1"])
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Show everything" })
    )
    // reset() is the hook call that clears the saved session.
    expect(mocks.reset).toHaveBeenCalledOnce()
    expect(mocks.filter).toHaveBeenLastCalledWith(null)
  })

  it("opens the ordinary empty Home when nothing was saved", () => {
    mount()
    expect(screen.getByRole("textbox")).toHaveValue("")
    expect(screen.queryByRole("button", { name: "Back to Home" })).toBeNull()
  })
})

// Ditto speaks first (DITTO-2887): on a fine pointer Home normally takes
// composer focus at launch. While the away-digest open is in flight it waits,
// and when Ditto spoke it leaves the keyboard alone and shows Ditto's turn.
describe("Home when Ditto speaks first", () => {
  const realMatchMedia = window.matchMedia
  const digest = {
    pairId: "away-1",
    text: "Sam is waiting on you in Telegram. Want help replying?",
    createdAt: "2026-11-17T08:00:00Z",
  }
  beforeEach(() => {
    resetAwayDigest()
    sessionStorage.clear()
    window.matchMedia = ((query: string) => ({
      ...realMatchMedia(query),
      matches: query === "(pointer: fine)",
    })) as typeof window.matchMedia
  })
  afterEach(() => {
    window.matchMedia = realMatchMedia
    resetAwayDigest()
  })
  const frames = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    )

  it("focuses the composer at launch when there is nothing to say (control)", async () => {
    mount()
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus())
  })

  it("holds focus while the open is in flight and keeps it off when Ditto speaks", async () => {
    setAwayDigestPending("alice")
    mount()
    await frames()
    expect(screen.getByRole("textbox")).not.toHaveFocus()
    settleAwayDigest("alice", digest)
    await waitFor(() =>
      expect(screen.getByText(digest.text)).toBeInTheDocument()
    )
    await frames()
    expect(screen.getByRole("textbox")).not.toHaveFocus()
    await fireEvent.click(screen.getByRole("button", { name: /Reply in chat/ }))
    expect(mocks.openMain).toHaveBeenCalledOnce()
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() =>
      expect(screen.queryByText(digest.text)).not.toBeInTheDocument()
    )
  })

  it("takes focus once the open settles with nothing new", async () => {
    setAwayDigestPending("alice")
    mount()
    await frames()
    expect(screen.getByRole("textbox")).not.toHaveFocus()
    settleAwayDigest("alice", undefined)
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus())
  })
})
