import "@heyditto/sovereign-memory/testing/nodeWebCrypto"
import * as dittoAPI from "@/lib/fetchDittoAPI"
import * as api from "@/api/sovereignMemory"
import * as bytes from "@heyditto/sovereign-memory/bytes"
import { OlderPassphraseError } from "./legacyImport"
import { ProposedActionSchema } from "@/api/automations"
import { recallLocally } from "./deviceRecall"
import { describe, expect, it, vi } from "vitest"
import { createMemoryDeviceStore, createMemoryRelay } from "@/test/memoryRelay"
import { generateRecoveryCode } from "@heyditto/sovereign-memory/crypto"
import { openFactSession } from "./facts"
import { createIntroduction, pairDevice } from "@heyditto/sovereign-memory/pair"
import { openSecretSession } from "./secrets"
import {
  enrollSovereignVault,
  restoreFromRecovery,
  revokeDeviceAndRotate,
} from "@heyditto/sovereign-memory/vault"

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
    await expect(
      vault.save(
        "Stale",
        "replacement",
        id,
        undefined,
        "synthetic sensitive value"
      )
    ).rejects.toThrow("Item changed")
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

it("imports an owner-bound encrypted item locally and preserves replacements on retry", async () => {
  const { ctx, request } = await fixture()
  const { argon2idAsync } = await import("@noble/hashes/argon2")
  const { aesGcmSeal, hpkeSeal } =
    await import("@heyditto/sovereign-memory/crypto")
  const random = bytes.randomBytes
  const { utf8, toHex, toB64 } = bytes
  const password = "synthetic older password"
  const value = "synthetic imported content"
  const salt = random(16),
    dek = random(32),
    params = { m: 8192, t: 1, p: 1 }
  const kek = new Uint8Array(
    await argon2idAsync(utf8(password), salt, { ...params, dkLen: 32 })
  )
  const seal = async (key: typeof dek, body: typeof dek, aad: string) => {
    const box = await aesGcmSeal(key, body, utf8(aad))
    return toHex(box.nonce) + toHex(box.ciphertext)
  }
  const data = {
    salt: toB64(salt),
    params,
    wrap: await seal(kek, dek, ""),
    items: [
      { scope: "", name: "BAD", tier: "standard", value: "dsv1.01" },
      {
        scope: "s".repeat(120),
        name: "long-name",
        tier: "standard",
        value: "dsv1.02",
      },
      {
        scope: "",
        name: "DEMO",
        tier: "sealed",
        value:
          "dsv1." + (await seal(dek, utf8(value), "dsv1\0\0DEMO\0sealed\0")),
      },
    ],
  }
  const device = (await ctx.store.loadDevice(ctx.uid))!
  const mock = vi
    .spyOn(api, "requestLegacyImport")
    .mockImplementation(async (id, ts) => {
      const box = await hpkeSeal(
        device.kem.publicKey,
        utf8(["ditto/legacy-import/v1", ctx.uid, id, ts].join("\0")),
        utf8(""),
        utf8(JSON.stringify(data))
      )
      return { enc: toB64(box.enc), ciphertext: toB64(box.ciphertext) }
    })
  try {
    const vault = await openSecretSession(ctx, request)
    await expect(vault.importOlder("wrong")).rejects.toThrow()
    expect(await vault.list()).toEqual([])
    const originalWrap = data.wrap
    data.wrap = "z".repeat(120)
    await expect(vault.importOlder(password)).rejects.not.toBeInstanceOf(
      OlderPassphraseError
    )
    data.wrap = originalWrap
    const pending = await vault.save(
      "DEMO",
      value,
      undefined,
      'pending:["","DEMO"]'
    )
    expect(await vault.importOlder(password)).toBe(2)
    expect(await vault.list()).toHaveLength(1)
    expect((await vault.list())[0].id).toBe(pending)
    const [first] = await vault.list()
    expect(await vault.reveal(first.id)).toBe(value)
    await vault.save("Updated", "replacement", first.id)
    await vault.importOlder(password)
    expect(await vault.list()).toHaveLength(1)
    expect(await vault.reveal(first.id)).toBe("replacement")
    const wire = JSON.stringify(mock.mock.calls)
    for (const text of [value, password, request.passphrase])
      expect(wire).not.toContain(text)
  } finally {
    mock.mockRestore()
  }
})

it("keeps recall results on the device and requires a successful receipt", async () => {
  const { ctx, request } = await fixture()
  await (
    await openFactSession(ctx, request)
  ).save({ topic: "home", entity: "", value: "Synthetic house" })
  const action = ProposedActionSchema.parse({
    createdAt: new Date().toISOString(),
    id: "a",
    runId: "r",
    automationId: "test",
    userId: ctx.uid,
    status: "pending",
    summary: "Waiting for a trusted device · search_memories",
    toolName: "search_memories",
    args: { queries: ["house"] },
  })
  const mock = vi
    .spyOn(api, "recordDeviceRecall")
    .mockRejectedValueOnce(new Error("cancelled"))
    .mockResolvedValue({ status: "completed" })
  // Not switched to on-device recall, so only saved facts are searched here.
  const mode = vi
    .spyOn(dittoAPI, "fetchDittoAPIOrThrow")
    .mockResolvedValue({ enabled: false })
  try {
    await expect(
      recallLocally(ctx, { ...action, userId: "other" }, request)
    ).rejects.toThrow()
    await expect(
      recallLocally(
        ctx,
        { ...action, args: { queries: ["house"], extra: true } },
        request
      )
    ).rejects.toThrow()
    expect(mock).not.toHaveBeenCalled()
    await expect(recallLocally(ctx, action, request)).rejects.toThrow(
      "cancelled"
    )
    expect(await recallLocally(ctx, action, request)).toEqual([
      "Synthetic house",
    ])
    const wire = JSON.stringify(mock.mock.calls)
    for (const text of ["house", request.passphrase])
      expect(wire).not.toContain(text)
  } finally {
    mock.mockRestore()
    mode.mockRestore()
  }
})
