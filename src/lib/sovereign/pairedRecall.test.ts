import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import { expect, it, vi } from "vitest"
import { createMemoryDeviceStore, createMemoryRelay } from "@/test/memoryRelay"
import { AuthRequiredError, DittoHTTPError } from "@/types/errors"
import { generateRecoveryCode } from "@heyditto/sovereign-memory/crypto"
import {
  enrollSovereignVault,
  restoreFromRecovery,
} from "@heyditto/sovereign-memory/vault"
import {
  ApprovalRequired,
  checkPairedDesktop,
  DesktopPaused,
  desktopRelay,
  pairedDevices,
  pairedSession,
} from "./pairedRecall"
const api = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: api }))
it("requires a grant, authenticates both directions and rejects replay without a phone vault unlock", async () => {
  const uid = "qa-paired",
    kgId = "user_memories_" + uid,
    code = generateRecoveryCode()
  const { transport } = createMemoryRelay(uid)
  const mac = {
    uid,
    platform: "desktop" as const,
    store: createMemoryDeviceStore(),
    current: () => true,
    transport,
  }
  await enrollSovereignVault({ ...mac, kgId, recoveryCode: code })
  const phone = {
    ...mac,
    platform: "web" as const,
    store: createMemoryDeviceStore(),
  }
  await restoreFromRecovery({ ...phone, code, kgIds: [kgId] })
  const load = vi
    .spyOn(phone.store, "loadState")
    .mockRejectedValue(new Error("locked"))
  const { device, peers } = await pairedDevices(phone)
  const ask = vi.fn<Parameters<typeof desktopRelay>[1]>(
    async (q, thread, approved, current, reply) => {
      expect(current()).toBe(true)
      expect(thread).toBe("agent-a")
      expect(q).toBe("private question")
      if (!approved) throw new ApprovalRequired("Austin TX")
      expect(approved).toBe("Austin TX")
      reply("private answer")
    }
  )
  const host = desktopRelay(mac, ask)
  const { head } = await host.settings()
  const signal = new AbortController().signal
  const mobile = pairedSession(phone, peers[0]!, signal)
  type Packet = Parameters<typeof host.handle>[0]
  let incoming: Packet | undefined, outgoing: Packet | undefined
  api.mockImplementation(
    async (_, __, { body }: { body: { action: string; packet: Packet } }) => {
      expect(JSON.stringify(body)).not.toMatch(
        /private question|private answer|Austin TX/
      )
      if (body.action === "reply") {
        outgoing = body.packet
        return { packet: null }
      }
      incoming = body.packet
      await host.handle(incoming, signal)
      return { packet: outgoing }
    }
  )
  const send = () => mobile.ask("private question", "agent-a")
  await expect(send()).rejects.toThrow()
  expect(ask).not.toHaveBeenCalled()
  await host.settings({ head, peers: [device] })
  await expect(
    host.handle({ ...incoming!, signature: "" }, signal)
  ).rejects.toThrow()
  await expect(
    host.handle({ ...incoming!, expires: 0 }, signal)
  ).rejects.toThrow()
  expect(ask).not.toHaveBeenCalled()
  await checkPairedDesktop(phone, peers[0]!, signal)
  expect(ask).not.toHaveBeenCalled()
  await expect(send()).rejects.toMatchObject({ query: "Austin TX" })
  expect(
    await mobile.ask("private question", "agent-a", "Austin TX")
  ).toMatchObject([{ answer: "private answer" }])
  await expect(host.handle(incoming!, signal)).rejects.toThrow()
  api.mockResolvedValueOnce({ packet: outgoing })
  await expect(send()).rejects.toThrow()
  // A desktop that cannot answer is a different problem from an unreachable
  // or untrusted one, and the phone says so.
  ask.mockRejectedValueOnce(new Error("Locked"))
  await expect(send()).rejects.toBeInstanceOf(DesktopPaused)
  await host.settings({ head, peers: [] })
  const refused = await send().catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(Error)
  expect(refused).not.toBeInstanceOf(DesktopPaused)
  expect(ask).toHaveBeenCalledTimes(3)
  expect(load).not.toHaveBeenCalled()
})
it("stops listening when only the owner can fix it, and retries the rest", async () => {
  vi.useFakeTimers()
  try {
    const ctx = { uid: "qa-listen", current: () => true }
    const host = desktopRelay(
      ctx as unknown as Parameters<typeof desktopRelay>[0],
      vi.fn()
    )
    const signal = new AbortController().signal
    for (const error of [
      new AuthRequiredError(),
      new DittoHTTPError(402, "Payment required"),
    ]) {
      api.mockReset()
      api.mockRejectedValueOnce(new Error("offline"))
      api.mockRejectedValueOnce(new DittoHTTPError(503, "Unavailable"))
      api.mockRejectedValue(error)
      const stopped = expect(host.listen("desktop", signal)).rejects.toBe(error)
      await vi.advanceTimersByTimeAsync(5000)
      await stopped
      await vi.advanceTimersByTimeAsync(60000)
      expect(api).toHaveBeenCalledTimes(3)
    }
  } finally {
    vi.useRealTimers()
  }
})
