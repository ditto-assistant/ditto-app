import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { clearCrew, crewPlan, pendingCrew, signupCrew } from "@/lib/crewPlan"
import { forgetLanding, readLanding, rememberLanding } from "@/lib/landingNote"
import { onLivePromptRequest } from "@/lib/livePromptEvents"
import CrewSetup from "./CrewSetup"

const state = vi.hoisted(() => ({ uid: "u1", held: false, ai: true, kg: "" }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: state.uid }) }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    isLoading: () => false,
    hasAccepted: () => state.ai,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.kg,
}))
vi.mock("./conversationalOnboardingState", () => ({
  useChatHeldForConsent: () => () => state.held,
}))
const intent = "crew-v3-sales-slack"
let stop: (() => void) | undefined
beforeEach(() => {
  Object.assign(state, { uid: "u1", held: false, ai: true, kg: "" })
  rememberLanding("u1", { intent, utm_campaign: "dec26_crew" })
  forgetLanding("u1")
})
afterEach(() => {
  forgetLanding("u1")
  stop?.()
  clearCrew("u1")
})
it("only accepts the nine named presets", () => {
  for (const team of ["sales", "billing", "support"])
    for (const app of ["slack", "email", "notes"]) {
      const id = "crew-v3-" + team + "-" + app
      expect(signupCrew("/onboarding?intent=" + id)?.intent).toBe(id)
    }
  expect(crewPlan("crew-v3-sales-slack-send")).toBeNull()
  expect(
    signupCrew("/onboarding?intent=" + intent + "&intent=other")
  ).toBeNull()
  expect(signupCrew("/settings?intent=" + intent)).toBeNull()
})
it.each([{ uid: "other" }, { held: true }, { ai: false }, { kg: "company" }])(
  "hides setup outside the consented owner %o",
  (value) => {
    Object.assign(state, value)
    render(() => <CrewSetup uid="u1" />)
    expect(screen.queryByTestId("crew-setup")).toBeNull()
  }
)
it("keeps the team on attribution cleanup and sends only the approved suggestion once", async () => {
  const handler = vi.fn(async () => ({ status: "queued" as const }))
  stop = onLivePromptRequest(handler)
  render(() => <CrewSetup uid="u1" />)
  expect(screen.getByText("Research + Sales")).toBeInTheDocument()
  expect(handler).not.toHaveBeenCalled()
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  await waitFor(() => expect(pendingCrew("u1")).toBeNull())
  expect(handler).toHaveBeenCalledOnce()
  expect(handler).toHaveBeenCalledWith(
    expect.objectContaining({
      text: crewPlan(intent)?.request,
      source: "suggestion",
    }),
    expect.anything()
  )
})
it("retains a failed attempt and allows dismissal", async () => {
  render(() => <CrewSetup uid="u1" />)
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  expect(await screen.findByRole("alert")).toBeInTheDocument()
  expect(pendingCrew("u1")?.source).toBe("Slack messages")
  await fireEvent.click(screen.getByText("Not now"))
  expect(pendingCrew("u1")).toBeNull()
})

it("keeps the first campaign plan on a second arrival", () => {
  rememberLanding("u1", { utm_campaign: "first", intent })
  rememberLanding("u1", {
    utm_campaign: "another",
    intent: "crew-v3-billing-email",
  })
  expect(pendingCrew("u1")?.intent).toBe(intent)
})
it("locks an accepted request across a remount until the receipt", async () => {
  let finish!: () => void
  const wait = new Promise<void>((resolve) => {
    finish = resolve
  })
  stop = onLivePromptRequest(async (_, control) => {
    control.accept()
    await wait
    return { status: "started" }
  })
  const first = render(() => <CrewSetup uid="u1" />)
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  first.unmount()
  render(() => <CrewSetup uid="u1" />)
  expect(
    screen.getByRole("button", { name: "Ask Ditto to set up my team" })
  ).toBeDisabled()
  finish()
  await waitFor(() => expect(pendingCrew("u1")).toBeNull())
})

it("stages a first plan even if the first campaign was unrelated", () => {
  clearCrew("u1")
  rememberLanding("u1", { utm_campaign: "earlier" })
  rememberLanding("u1", { utm_campaign: "later", intent })
  expect(readLanding("u1")?.utm_campaign).toBe("earlier")
  expect(pendingCrew("u1")?.intent).toBe(intent)
})
it("does not invite a duplicate send if the composer rejects after taking it", async () => {
  stop = onLivePromptRequest(async (_, control) => {
    control.accept()
    throw new Error("uncertain receipt")
  })
  render(() => <CrewSetup uid="u1" />)
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  await waitFor(() => expect(pendingCrew("u1")).toBeNull())
  expect(screen.queryByRole("alert")).toBeNull()
})

it("keeps a claimed plan when the account guard blocks submission", async () => {
  stop = onLivePromptRequest(async (_, control) => {
    control.accept()
    return { status: "blocked", reason: "The account is still switching." }
  })
  render(() => <CrewSetup uid="u1" />)
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  expect(await screen.findByRole("alert")).toBeInTheDocument()
  expect(pendingCrew("u1")?.intent).toBe(intent)
  expect(screen.getByText("Ask Ditto to set up my team")).toBeEnabled()
})

it("keeps the Crew plan without saving campaign data under GPC", () => {
  vi.stubGlobal("navigator", { globalPrivacyControl: true })
  try {
    forgetLanding("u1")
    rememberLanding("u1", { intent, utm_campaign: "dec26_crew" })
    expect(readLanding("u1")).toEqual({ intent })
    expect(localStorage.getItem("ditto.landingNote.v1.u1")).not.toContain(
      "dec26_crew"
    )
  } finally {
    vi.unstubAllGlobals()
  }
})

it("preserves a world plan through attribution cleanup and only submits on approval", async () => {
  clearCrew("u1")
  const plan = "crew-v4-four-sales-0-gsm-weekly-p0123"
  rememberLanding("u1", { intent: plan, utm_campaign: "dec26_crew" })
  forgetLanding("u1")
  const handler = vi.fn(async () => ({ status: "queued" as const }))
  stop = onLivePromptRequest(handler)
  render(() => <CrewSetup uid="u1" />)
  expect(pendingCrew("u1")?.team).toBe("Ditto + Research + Sales + Follow-up")
  expect(pendingCrew("u1")?.request).toContain(
    "violet wide avatar for Follow-up"
  )
  expect(pendingCrew("u1")?.source).toBe("Gmail, Slack, Google Messages")
  expect(handler).not.toHaveBeenCalled()
  await fireEvent.click(screen.getByText("Ask Ditto to set up my team"))
  await waitFor(() => expect(pendingCrew("u1")).toBeNull())
  expect(handler).toHaveBeenCalledOnce()
  expect(handler).toHaveBeenCalledWith(
    expect.objectContaining({
      text: expect.stringContaining("every monday morning"),
    }),
    expect.anything()
  )
})
it("refuses invented instructions, unknown modes and noncanonical selections", () => {
  for (const tail of [
    "constructor-0-g-once",
    "daily-0-g-send",
    "sales-0-gg-daily",
    "code-0-sg-daily",
    "support-3-c-once",
    "billing-2-m-weekly-send",
  ]) {
    expect(crewPlan("crew-v4-four-" + tail)).toBeNull()
  }
  expect(crewPlan("crew-v4-four-billing-1-c-once")?.request).toContain(
    "Verify payment"
  )
})

it("carries each selected Pixel appearance in order and rejects unsupported styles", () => {
  const id = "crew-v4-four-sales-0-gsm-weekly-p14"
  expect(crewPlan(id)?.request).toContain("sky drop avatar for Research")
  expect(crewPlan(id)?.request).toContain("signal tall avatar for Sales")
  for (const suffix of ["1", "66", "000", "12-x"])
    expect(crewPlan(id.slice(0, -2) + suffix)).toBeNull()
})
