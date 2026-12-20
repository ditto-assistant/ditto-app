import "@/test/nodeWebCrypto"
import { expect, it, vi } from "vitest"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { generateRecoveryCode } from "./crypto"
import { enrollSovereignVault, restoreFromRecovery } from "./vault"
import {
  ApprovalRequired,
  checkPairedDesktop,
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
  await host.settings({ head, peers: [] })
  await expect(send()).rejects.toThrow()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(load).not.toHaveBeenCalled()
})
