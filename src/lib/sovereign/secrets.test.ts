import "@/test/nodeWebCrypto"
import { describe, expect, it, vi } from "vitest"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { generateRecoveryCode } from "./crypto"
import { openFactSession } from "./facts"
import { createIntroduction, pairDevice } from "./pair"
import { openSecretSession } from "./secrets"
import {
  enrollSovereignVault,
  restoreFromRecovery,
  revokeDeviceAndRotate,
} from "./vault"

async function fixture() {
  const uid = "one-vault"
  const relay = createMemoryRelay(uid)
  const ctx = {
    uid,
    transport: relay.transport,
    platform: "desktop" as const,
    store: createMemoryDeviceStore(),
    current: () => true,
  }
  const passphrase = "synthetic test passphrase 123"
  const code = generateRecoveryCode()
  const kgId = "user_memories_" + uid
  await enrollSovereignVault({ ...ctx, kgId, recoveryCode: code, passphrase })
  const browser = {
    ...ctx,
    platform: "web" as const,
    store: createMemoryDeviceStore(),
  }
  return {
    ctx,
    browser,
    relay,
    kgId,
    request: { kind: "passphrase" as const, passphrase },
    code,
  }
}
describe("one vault", () => {
  it("resumes an interrupted join with the pinned device and small clock skew", async () => {
    const { ctx, browser, request } = await fixture()
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 10000)
    try {
      const invite = await createIntroduction(ctx)
      clock.mockReturnValue(now)
      const offline = {
        ...browser,
        transport: {
          ...browser.transport,
          appendRoster: async () => {
            throw new Error("offline")
          },
        },
      }
      await expect(
        pairDevice(offline, invite, request.passphrase)
      ).rejects.toThrow("offline")
      const pending = (await browser.store.loadState(ctx.uid)).pendingJoin
      expect(pending).toBeTruthy()
      expect(
        (await pairDevice(browser, invite, request.passphrase)).deviceId
      ).toBe(pending)
      expect(
        (await browser.store.loadState(ctx.uid)).pendingJoin
      ).toBeUndefined()
      await expect(
        pairDevice(browser, await createIntroduction(ctx), request.passphrase)
      ).rejects.toThrow()
    } finally {
      clock.mockRestore()
    }
  })
  it("syncs opaque items across paired devices, isolates facts, supports recovery and revocation", async () => {
    const { ctx, browser, relay, request, code, kgId } = await fixture()
    const vault = await openSecretSession(ctx, request)
    const id = await vault.save("Synthetic login", "synthetic sensitive value")
    const facts = await openFactSession(ctx, request)
    expect(facts.initial.facts).toEqual([])
    const invite = await createIntroduction(ctx)
    const { deviceId } = await pairDevice(browser, invite, request.passphrase)
    const peer = await openSecretSession(browser, request)
    expect(await peer.list()).toEqual([{ id, name: "Synthetic login" }])
    expect(await peer.reveal(id)).toBe("synthetic sensitive value")
    await peer.save("Renamed", "changed synthetic value", id)
    expect(await vault.reveal(id)).toBe("changed synthetic value")
    const other = { ...browser, store: createMemoryDeviceStore() }
    await expect(
      pairDevice(other, invite, request.passphrase)
    ).rejects.toThrow()
    await restoreFromRecovery({ ...other, code, kgIds: [kgId] })
    const recovered = await openSecretSession(other, { kind: "recovery", code })
    expect(await recovered.reveal(id)).toBe("changed synthetic value")
    for (const secret of [
      request.passphrase,
      code,
      "Synthetic login",
      "synthetic sensitive value",
      "changed synthetic value",
      invite,
    ]) {
      expect(relay.state.wire.join("")).not.toContain(secret)
      expect(
        JSON.stringify(await browser.store.readMemories(ctx.uid))
      ).not.toContain(secret)
    }
    await revokeDeviceAndRotate({ ...ctx, targetDeviceId: deviceId })
    await expect(peer.reveal(id)).rejects.toMatchObject({
      code: "device_revoked",
    })
    await vault.remove(id)
    expect(await recovered.list()).toEqual([])
    vault.close()
    await expect(vault.list()).rejects.toThrow()
  })
  it("rejects a wrong password, a switched account and a stale or modified invitation", async () => {
    const { ctx, browser, request } = await fixture()
    const invitation = await createIntroduction(ctx)
    const fake = invitation.slice(0, -6) + "AAAAAA"
    await expect(
      pairDevice(browser, fake, request.passphrase)
    ).rejects.toThrow()
    await expect(
      pairDevice(browser, invitation, "not the password")
    ).rejects.toThrow()
    await expect(
      pairDevice(
        { ...browser, current: () => false },
        invitation,
        request.passphrase
      )
    ).rejects.toThrow()
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 121000)
    try {
      await expect(
        pairDevice(browser, invitation, request.passphrase)
      ).rejects.toThrow()
    } finally {
      clock.mockRestore()
    }
    expect(await browser.store.loadDevice(ctx.uid)).toBeNull()
  })
})

it("keeps migration identity encrypted and makes sequential retries safe", async () => {
  const { ctx, request, relay } = await fixture()
  const session = await openSecretSession(ctx, request)
  const source = JSON.stringify(["scope-private", "OLD_KEY"])
  const save = () => session.save("OLD_KEY", "fresh value", undefined, source)
  const id = await save()
  expect(await save()).toBe(id)
  await session.save("new label", "replacement", id)
  await expect(save()).rejects.toThrow("Already saved")
  expect(await session.list()).toEqual([{ name: "new label", id, source }])
  expect(await session.reveal(id)).toBe("replacement")
  for (const text of [
    "scope-private",
    "OLD_KEY",
    "fresh value",
    request.passphrase,
  ])
    expect(relay.state.wire.join("")).not.toContain(text)
})
