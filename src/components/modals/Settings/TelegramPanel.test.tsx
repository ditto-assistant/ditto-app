import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import TelegramPanel from "./TelegramPanel"

const request = vi.hoisted(() => vi.fn())
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useRecentProjects: () => ({
    isSuccess: true,
    isRefetchError: false,
    data: [],
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "fixture" }) }),
}))
vi.mock("./secrets/WalletUnlockPrompt", () => ({ default: () => null }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: request }))
vi.mock("./secrets/SecretFormDialog", () => ({ default: () => null }))
vi.mock("./secrets/VaultSetupCard", () => ({ default: () => null }))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    data: {
      agents: ["a", "b"].map((id) => ({
        id,
        kind: "chat",
        status: "active",
        mainThreadId: id,
        kgId: "space",
      })),
    },
  }),
}))
vi.mock("@/hooks/useSecrets", () => ({
  useSecretsKeyring: () => ({ isSuccess: true, data: { configured: true } }),
  useSecretsList: () => ({
    isSuccess: true,
    data: {
      secrets: ["AlphaBot", "BetaBot"].map((name, i) => ({
        name,
        scope: "same",
        provider: "telegram_bot",
        providerAccount: { label: name, id: String(i + 1) },
      })),
    },
  }),
}))
afterEach(cleanup)
it("isolates pairing state, status and agent targets when switching bots", async () => {
  request.mockImplementation(async (_url, _schema, { body }) => ({
    name: body.secret,
    agent: body.botID === "1" ? "a" : "b",
    kg: "space",
    groups: false,
    paired: body.botID === "2",
    state: body.botID === "2" ? "ready" : "waiting",
    payload: body.action === "pair" ? "a".repeat(26) : "",
  }))
  render(() => <TelegramPanel agent="a" kg="space" />)
  flush()
  const select = screen.getByLabelText(/Verified bot/) as HTMLSelectElement
  const choose = async (index: number) => {
    fireEvent.change(select, {
      target: { value: select.options[index]!.value },
    })
    flush()
    await waitFor(() => {
      flush()
      expect(
        screen.getByText(index === 1 ? /@AlphaBot/ : /@BetaBot/)
      ).toBeInTheDocument()
    })
  }
  await choose(1)
  fireEvent.click(screen.getByText("Create private pairing link"))
  await waitFor(() => {
    flush()
    expect(screen.getByText("Pair in Telegram")).toBeInTheDocument()
  })
  const code = screen.getByLabelText("Private pairing code")
  fireEvent.input(code, { target: { value: "fixture" } })
  await choose(2)
  expect(screen.queryByText("Pair in Telegram")).toBeNull()
  expect(screen.queryByLabelText("Private pairing code")).toBeNull()
  expect(request.mock.calls.at(-1)?.[2].body).toEqual({
    action: "status",
    scope: "same",
    secret: "BetaBot",
    botID: "2",
  })
  await choose(1)
  expect(screen.getByLabelText("Private pairing code")).toHaveValue("")
})

it("opens old chat cards directly with masked credentials and no selected bot", () => {
  render(() => <TelegramPanel agent="old" kg="space" />)
  flush()
  expect(screen.getByLabelText("Bot token")).toHaveAttribute("type", "password")
  expect(screen.getByLabelText("Vault passphrase")).toHaveAttribute(
    "type",
    "password"
  )
  expect(screen.getByLabelText(/Verified bot/)).toHaveValue("")
  expect((screen.getByLabelText("Project") as HTMLInputElement).value).toMatch(
    /^telegram-/
  )
  expect(screen.getByLabelText("Name")).toHaveValue("TELEGRAM_BOT")
})
it("clears credentials when the active agent or Space changes", () => {
  const [agent, setAgent] = createSignal("one")
  const [space, setSpace] = createSignal("first")
  render(() => <TelegramPanel agent={agent()} kg={space()} />)
  flush()
  for (const change of [() => setAgent("two"), () => setSpace("second")]) {
    const token = screen.getByLabelText("Bot token") as HTMLInputElement
    const pass = screen.getByLabelText("Vault passphrase") as HTMLInputElement
    token.value = "fixture"
    pass.value = "fixture"
    change()
    flush()
    expect(token.value).toBe("")
    expect(pass.value).toBe("")
    expect(screen.getByLabelText("Bot token")).toHaveValue("")
  }
})
