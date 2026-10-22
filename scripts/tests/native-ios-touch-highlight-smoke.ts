#!/usr/bin/env bun
/** Regression for iOS-style sticky hover after a cancelled touch/drag. */
import { strict as assert } from "node:assert"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright"

const css = await readFile(
  new URL("../../src/components/v2/V2ChatContactsSidebar.css", import.meta.url),
  "utf8"
)
const browser = await chromium.launch({ headless: true })
try {
  for (const hasTouch of [true, false]) {
    const page = await browser.newPage({ hasTouch })
    await page.setContent(`
      <style>:root { --v2-control-hover: rgb(200, 190, 170); --v2-raised: rgb(200, 190, 170); }</style>
      <button id="current" class="v2-chat-contact-row is-active" aria-current="page">Main Ditto</button>
      <button id="other" class="v2-chat-contact-row">Instruction keeper</button>
      <div class="v2-chat-contact-group__list"><div class="v2-chat-conversation-row">
        <button id="thread" class="v2-chat-conversation-button">Another chat</button>
      </div></div>
      <button id="new" class="v2-chat-contact-group__new">New chat</button>
      <div class="v2-chat-contact-detail is-embedded">
        <div class="v2-chat-contact-profile__actions">
          <button id="profile-action">Profile action</button>
        </div>
      </div>
    `)
    await page.addStyleTag({ content: css })
    const protocol = await page.context().newCDPSession(page)
    await protocol.send("DOM.enable")
    await protocol.send("CSS.enable")
    const { root } = await protocol.send("DOM.getDocument")
    assert.equal(
      await page.evaluate(() => matchMedia("(hover: hover)").matches),
      !hasTouch
    )
    const background = (id: string) =>
      page
        .locator(`#${id}`)
        .evaluate((node) => getComputedStyle(node).backgroundColor)
    for (const id of ["other", "thread", "new", "profile-action"]) {
      // Force the browser's pseudo-state so the regression does not depend on
      // a desktop runner synthesizing iOS's long-press/drag behavior. Keep
      // :hover set after ending :active, as the device does after release.
      const { nodeId } = await protocol.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: `#${id}`,
      })
      await protocol.send("CSS.forcePseudoState", {
        nodeId,
        forcedPseudoClasses: ["hover", "active"],
      })
      assert.notEqual(
        await background(id),
        "rgba(0, 0, 0, 0)",
        `${id}: pressed feedback`
      )
      await protocol.send("CSS.forcePseudoState", {
        nodeId,
        forcedPseudoClasses: ["hover"],
      })
      assert.equal(
        await background(id),
        hasTouch ? "rgba(0, 0, 0, 0)" : "rgb(200, 190, 170)",
        `${id}: release must clear touch feedback but preserve desktop hover`
      )
      assert.equal(
        await background("current"),
        "rgb(200, 190, 170)",
        "Active Ditto stays highlighted"
      )
      await protocol.send("CSS.forcePseudoState", {
        nodeId,
        forcedPseudoClasses: [],
      })
    }
    // Keyboard navigation retains meaningful focus feedback on touch devices.
    await page.mouse.move(0, 0)
    await page.locator("#other").focus()
    await page.keyboard.press("Tab")
    assert(
      await page
        .locator("#thread")
        .evaluate((node) => node.matches(":focus-visible"))
    )
    assert.equal(await background("thread"), "rgb(200, 190, 170)")
    await page.close()
    console.log(
      `PASS Chromium ${hasTouch ? "touch" : "mouse"}: press/release with sticky hover, active row, keyboard focus`
    )
  }
} finally {
  await browser.close()
}
