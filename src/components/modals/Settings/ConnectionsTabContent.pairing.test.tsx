import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Connector, ConnectorCredentials } from "@/api/connectors"
import { PAIRING_POLL_INTERVAL_MS } from "@/lib/googleMessagesPairing"
import { ConnectForm, type ConnectStep } from "./ConnectionsTabContent"

const googleMessages: Connector = {
  id: "googlemessages",
  name: "Google Messages",
  authKind: "qr",
  authMethods: ["qr", "cookies"],
  logoKey: "googlemessages",
  description: "",
  enabled: true,
  comingSoon: false,
  officialApi: false,
  setupSummary: "",
  setupUrl: "",
}

const COOKIES =
  "SID=a; HSID=b; SSID=c; APISID=d; SAPISID=e; OSID=f; _ga=tracking"

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// Reaches the demoted cookie paste box: switch to Google Account sign-in, then
// open the "can't use Ditto Desktop" disclosure.
function openCookiePaste() {
  fireEvent.click(
    screen.getByRole("button", { name: /use google account sign-in instead/i })
  )
  fireEvent.click(
    screen.getByRole("button", { name: /paste cookies instead/i })
  )
}

type Step = ConnectStep | (() => ConnectStep)

function renderForm(steps: Step[]) {
  const calls: ConnectorCredentials[] = []
  const onConnect = vi.fn(
    async (_provider: string, creds: ConnectorCredentials) => {
      calls.push(creds)
      const next = steps.shift()
      if (!next) throw new Error("unexpected connect call")
      return typeof next === "function" ? next() : next
    }
  )
  const utils = render(() => (
    <ConnectForm
      connector={googleMessages}
      onCancel={() => {}}
      onConnect={onConnect}
    />
  ))
  return { ...utils, calls, onConnect }
}

describe("ConnectForm Google Messages pairing", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("defaults to the QR flow and offers Google Account sign-in as the alternative", () => {
    renderForm([])
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.getByRole("button", { name: /show qr code/i })).toBeEnabled()
    expect(
      screen.getByRole("button", {
        name: /use google account sign-in instead/i,
      })
    ).toBeInTheDocument()
  })

  it("points Google Account sign-in at Ditto Desktop and keeps the paste box behind a disclosure", () => {
    renderForm([])
    fireEvent.click(
      screen.getByRole("button", {
        name: /use google account sign-in instead/i,
      })
    )
    expect(
      screen.getByRole("link", { name: /get ditto desktop/i })
    ).toHaveAttribute("href", expect.stringContaining("ditto-desktop"))
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.getByRole("button", { name: /^connect$/i })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: /use a qr code instead/i })
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: /paste cookies instead/i })
    )
    expect(screen.getByRole("textbox")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /open Messages for web/i })
    ).toHaveAttribute("href", expect.stringContaining("messages.google.com"))
  })

  it("names the missing cookie before anything is sent", () => {
    const { onConnect } = renderForm([])
    openCookiePaste()
    const textarea = screen.getByRole("textbox")
    fireEvent.input(textarea, {
      target: { value: "SID=a; HSID=b; SSID=c; APISID=d; SAPISID=e" },
    })
    expect(screen.getByRole("status")).toHaveTextContent(
      /OSID cookie is missing/
    )
    expect(screen.getByRole("button", { name: /^connect$/i })).toBeDisabled()
    expect(onConnect).not.toHaveBeenCalled()
  })

  it("sends normalized cookies, shows the pairing emoji, and polls until connected", async () => {
    const emoji: ConnectStep = {
      kind: "challenge",
      challenge: { field: "poll", kind: "emoji", prompt: "🐱", state: "enc-1" },
    }
    const { calls, onConnect } = renderForm([
      emoji,
      { ...emoji, challenge: { ...emoji.challenge, state: "enc-2" } },
      { kind: "done" },
    ])

    openCookiePaste()
    fireEvent.input(screen.getByRole("textbox"), { target: { value: COOKIES } })
    expect(screen.getByRole("status")).toHaveTextContent(/cookies found/i)
    fireEvent.click(screen.getByRole("button", { name: /^connect$/i }))
    await flush()

    // The initial request carries only the Google auth cookies as JSON.
    expect(JSON.parse((calls[0] as Record<string, string>).cookies)).toEqual({
      SID: "a",
      HSID: "b",
      SSID: "c",
      APISID: "d",
      SAPISID: "e",
      OSID: "f",
    })
    expect(
      screen.getByRole("img", { name: /pairing emoji: 🐱/i })
    ).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(
      /waiting for your phone/i
    )
    expect(
      screen.getByRole("button", { name: /start over/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /instead/i })).toBeNull()

    // Each poll echoes the newest encrypted state under the challenge field.
    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS)
    expect(calls[1]).toEqual({ poll: "1", _state: "enc-1" })
    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS)
    expect(calls[2]).toEqual({ poll: "1", _state: "enc-2" })

    // "done" stops the loop: no further calls after another interval.
    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS * 2)
    expect(onConnect).toHaveBeenCalledTimes(3)
  })

  it("stops polling when a round fails and lets the user start over", async () => {
    const { onConnect } = renderForm([
      {
        kind: "challenge",
        challenge: { field: "poll", kind: "emoji", prompt: "🐶", state: "enc" },
      },
      { kind: "error" },
    ])
    openCookiePaste()
    fireEvent.input(screen.getByRole("textbox"), { target: { value: COOKIES } })
    fireEvent.click(screen.getByRole("button", { name: /^connect$/i }))
    await flush()
    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS)
    expect(screen.getByRole("status")).toHaveTextContent(/didn't finish/i)
    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS * 2)
    expect(onConnect).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole("button", { name: /start over/i }))
    // Back on the cookie form, with the pasted cookies kept and the QR flow offered.
    expect(screen.getByRole("textbox")).toHaveValue(COOKIES)
    expect(
      screen.getByRole("button", { name: /use a qr code instead/i })
    ).toBeInTheDocument()
  })

  it("shows the QR flow by default and renders the rotating code", async () => {
    const { calls } = renderForm([
      {
        kind: "challenge",
        challenge: {
          field: "poll",
          kind: "qr",
          prompt: "https://support.google.com/messages/?p=web_computer#?c=abc",
          state: "qr-1",
        },
      },
      {
        kind: "challenge",
        challenge: {
          field: "poll",
          kind: "qr",
          prompt: "https://support.google.com/messages/?p=web_computer#?c=def",
          state: "qr-2",
        },
      },
    ])
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(
      screen.getByRole("button", {
        name: /use google account sign-in instead/i,
      })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /show qr code/i }))
    await flush()
    expect(calls[0]).toEqual({ method: "qr", start: "1" })
    const firstSrc = screen
      .getByRole("img", { name: /pairing qr code/i })
      .getAttribute("src")
    expect(firstSrc).toMatch(/^data:image\//)

    await vi.advanceTimersByTimeAsync(PAIRING_POLL_INTERVAL_MS)
    expect(calls[1]).toEqual({ poll: "1", _state: "qr-1" })
    await flush()
    // The rotated payload is redrawn in place.
    expect(
      screen.getByRole("img", { name: /pairing qr code/i }).getAttribute("src")
    ).not.toBe(firstSrc)
  })
})
