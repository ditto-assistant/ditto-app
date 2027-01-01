import { render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { OnboardingProfile } from "@/api/onboardingProfile"
import { rememberOnboardingEmail } from "@/lib/onboardingLocalState"
import { setTestFlags } from "@/test/featureFlags"
import PersistedSetupTranscript from "./PersistedSetupTranscript"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

const profileState = vi.hoisted(() => ({
  profile: undefined as OnboardingProfile | undefined,
  unavailable: false,
  termsAcceptedAt: null as string | null,
  user: { firstName: "", lastName: "" } as {
    firstName?: string
    lastName?: string
  },
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get data() {
      return profileState.user
    },
  }),
}))
vi.mock("@/hooks/useOnboardingProfile", () => ({
  useOnboardingProfile: () => ({
    profile: () => profileState.profile,
    unavailable: () => profileState.unavailable,
  }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({
    get status() {
      return profileState.termsAcceptedAt
        ? { accepted_at: profileState.termsAcceptedAt }
        : undefined
    },
  }),
}))

vi.mock("@/components/shell/ChatStarters", () => ({
  ChatStarters: () => <div data-testid="chat-starters" />,
}))

function makeProfile(steps: OnboardingProfile["steps"]): OnboardingProfile {
  return {
    exists: true,
    role: "",
    roleDetail: "",
    acquisition: {},
    lastTouch: {},
    steps,
    startedAt: new Date().toISOString(),
    completedAt: null,
    dismissedAt: null,
    revision: 1,
    credits: null,
  }
}

describe("PersistedSetupTranscript", () => {
  beforeEach(() => {
    localStorage.clear()
    setTestFlags({ inbox_first_setup: true })
    profileState.profile = undefined
    profileState.unavailable = false
    profileState.termsAcceptedAt = null
  })

  it("renders nothing for accounts that did not go through conversational chat consent", () => {
    profileState.profile = makeProfile({ terms: "completed" })
    render(() => <PersistedSetupTranscript />)
    expect(screen.queryByTestId("persisted-setup-transcript")).toBeNull()
  })

  it("keeps the welcome, consent, and Gmail connection receipt visible in Main", () => {
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      terms: "completed",
      inbox: "completed",
      "inbox-gmail": "completed",
    })
    render(() => <PersistedSetupTranscript />)
    const root = screen.getByTestId("persisted-setup-transcript")
    expect(root).toHaveTextContent("Hey, I'm Ditto.")
    expect(screen.getByTestId("persisted-consent-reply")).toHaveTextContent(
      "I agree"
    )
    expect(root).toHaveTextContent(
      "I can help with your inbox, schedule, and files. You choose what I can access when Google asks."
    )
    expect(root).not.toHaveTextContent(/inbox scan|search, draft, or schedule/i)
    expect(screen.getByTestId("persisted-inbox-connected")).toHaveTextContent(
      "Gmail is connected."
    )
  })

  it("shows Google Calendar or both-connected copy when appropriate", () => {
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      inbox: "completed",
      "inbox-calendar": "completed",
    })
    const first = render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-inbox-connected")).toHaveTextContent(
      "Google Calendar is connected."
    )
    first.unmount()

    profileState.profile = makeProfile({
      "chat-consent": "completed",
      inbox: "completed",
      "inbox-gmail": "completed",
      "inbox-calendar": "completed",
    })
    render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-inbox-connected")).toHaveTextContent(
      "Gmail and Google Calendar are connected."
    )
  })

  it("uses neutral copy when inbox is completed without an app-specific step", () => {
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      inbox: "completed",
    })
    render(() => <PersistedSetupTranscript />)
    const receipt = screen.getByTestId("persisted-inbox-connected")
    expect(receipt).toHaveTextContent("Your account is connected.")
    expect(receipt.textContent).not.toContain("Gmail")
    expect(receipt.textContent).not.toContain("Google Calendar")
  })

  it("hides the unanswered inbox prompt when onboarding is already finished or stale", () => {
    const finishedProfile = makeProfile({ "chat-consent": "completed" })
    finishedProfile.completedAt = new Date().toISOString()
    profileState.profile = finishedProfile
    const first = render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-setup-transcript")).toHaveTextContent(
      "Thanks! Ask me anything to get started."
    )
    expect(
      screen.getByTestId("persisted-setup-transcript").textContent
    ).not.toContain("Can I help with your email or calendar?")
    first.unmount()

    const staleProfile = makeProfile({ "chat-consent": "completed" })
    staleProfile.startedAt = new Date(
      Date.now() - 48 * 60 * 60 * 1000
    ).toISOString()
    profileState.profile = staleProfile
    const second = render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-setup-transcript")).toHaveTextContent(
      "Thanks! Ask me anything to get started."
    )
    expect(
      screen.getByTestId("persisted-setup-transcript").textContent
    ).not.toContain("Can I help with your email or calendar?")
    second.unmount()

    // A recent Terms acceptance keeps a freshly started setup non-stale even if
    // the profile row was created earlier by a landing visit.
    profileState.termsAcceptedAt = new Date().toISOString()
    render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-setup-transcript")).toHaveTextContent(
      "I can help with your inbox, schedule, and files. You choose what I can access when Google asks."
    )
  })

  it("keeps the user's Maybe later reply when email/calendar was declined", () => {
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      inbox: "skipped",
    })
    render(() => <PersistedSetupTranscript />)
    expect(screen.getByTestId("persisted-inbox-declined")).toHaveTextContent(
      "Maybe later"
    )
    expect(screen.queryByTestId("persisted-inbox-connected")).toBeNull()
  })

  it("answers Maybe later, with starters only while the chat is empty (DITTO-5269)", () => {
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      inbox: "skipped",
    })
    const empty = render(() => <PersistedSetupTranscript chatEmpty />)
    expect(
      screen.getByTestId("persisted-inbox-declined-answer")
    ).toHaveTextContent("No problem. Ask me anything to get started.")
    expect(screen.getByTestId("chat-starters")).toBeInTheDocument()
    empty.unmount()

    render(() => <PersistedSetupTranscript chatEmpty={false} />)
    expect(
      screen.getByTestId("persisted-inbox-declined-answer")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("chat-starters")).toBeNull()
  })

  it("keeps the persisted name exchange when the name step was completed", () => {
    const queryClient = new QueryClient()
    profileState.user = { firstName: "Peyton", lastName: "Spencer" }
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      name: "completed",
      inbox: "skipped",
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <PersistedSetupTranscript />
      </QueryClientProvider>
    ))
    expect(screen.getByTestId("persisted-setup-transcript")).toHaveTextContent(
      "Before we jump in, what should I call you?"
    )
    expect(screen.getByTestId("persisted-name-reply")).toHaveTextContent(
      "Peyton Spencer"
    )
  })

  it("keeps the persisted email exchange when the email step was completed", () => {
    const queryClient = new QueryClient()
    rememberOnboardingEmail("u1", "tao@example.com")
    profileState.profile = makeProfile({
      "chat-consent": "completed",
      email: "completed",
      inbox: "skipped",
    })
    render(() => (
      <QueryClientProvider client={queryClient}>
        <PersistedSetupTranscript />
      </QueryClientProvider>
    ))
    expect(screen.getByTestId("persisted-setup-transcript")).toHaveTextContent(
      "Want to add an email for backup or notifications? Totally optional."
    )
    expect(screen.getByTestId("persisted-email-reply")).toHaveTextContent(
      "tao@example.com"
    )
    expect(screen.getByTestId("persisted-email-sent")).toHaveTextContent(
      "I sent a verification link to tao@example.com."
    )
  })
})
