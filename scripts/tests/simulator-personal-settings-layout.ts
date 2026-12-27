import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "playwright"
import { selectMobileSettingsSection } from "./simulator-agent-chats"

/** Rendered geometry and reachability, independent of stylesheet declarations. */
export async function runPersonalSettingsLayout(page: Page, viewport: string) {
  if (viewport === "tablet") return { skipped: "covered at 1024 and 390px" }
  const original = page.viewportSize()!
  const measurements: Record<string, unknown>[] = []
  try {
    for (const width of viewport === "desktop"
      ? [1440, 1024]
      : [640, 390, 320]) {
      await page.setViewportSize({ width, height: original.height })
      await page.evaluate(() =>
        window.__dittoSimulator!.openSettingsTab("general")
      )
      // Account is a page of its own; the rest are tabs of the General page.
      for (const [tab, label, section] of [
        ["general", "Account", null],
        ["preferences", "General", "Appearance"],
        ["voice", "General", "Voice & audio"],
        ["keyboard", "General", "Keyboard"],
      ] as const) {
        if (width >= 1024) {
          await page
            .locator(".studio-settings-nav")
            .getByRole("tab", { name: label, exact: true })
            .click()
        } else {
          await selectMobileSettingsSection(page, label)
        }
        if (section) {
          await page.getByRole("tab", { name: section, exact: true }).click()
        }
        const scroller = page.locator(
          tab === "general"
            ? ".account-scroll"
            : `.settings-surface-scroll[data-settings-tab="${tab}"]`
        )
        await scroller.waitFor({ state: "visible" })
        await page.evaluate(() => document.fonts.ready)
        await scroller.evaluate((node) => {
          node.scrollTop = 0
        })
        await page.waitForTimeout(250)
        const metrics = await scroller.evaluate((node, tab) => {
          const surface = node.closest<HTMLElement>(".studio-settings-content")!
          const painted = surface.getBoundingClientRect()
          const inset =
            parseFloat(getComputedStyle(surface, "::before").left) || 0
          const root =
            tab === "general" ? node : node.querySelector(".settings-route")!
          const avatar = root.querySelector(".profile-avatar")
          const visible = (element: Element) =>
            element.checkVisibility() &&
            element.getBoundingClientRect().width > 1 &&
            element.getBoundingClientRect().height > 1
          const blocks = [...root.children].filter(visible)
          const left = Math.min(
            ...blocks.map((el) => el.getBoundingClientRect().left)
          )
          const right = Math.max(
            ...blocks.map((el) => el.getBoundingClientRect().right)
          )
          const font = (selector: string) => {
            const layout = surface.closest(".studio-settings-layout")!
            const scope = selector.includes("[data-header-page-title]")
              ? document
              : layout
            const el = [...scope.querySelectorAll(selector)].find(visible)
            if (!el) return null
            const style = getComputedStyle(el)
            return {
              text: el.textContent?.trim(),
              size: parseFloat(style.fontSize),
              line: parseFloat(style.lineHeight),
              weight: Number(style.fontWeight),
              family: style.fontFamily,
              synthesis: style.fontSynthesis,
            }
          }
          const controls = [
            ...root.querySelectorAll<HTMLElement>(
              "button, input:not([type=hidden]), select, textarea, summary, a[href]"
            ),
          ].filter(visible)
          const escapedControls = controls
            .filter((el) => {
              const box = el.getBoundingClientRect()
              let owner = el.parentElement
              while (owner && owner !== root) {
                // Theme cards intentionally scroll horizontally at 320px.
                if (
                  /auto|scroll/.test(getComputedStyle(owner).overflowX) &&
                  owner.scrollWidth > owner.clientWidth &&
                  owner.clientWidth >= box.width
                )
                  break
                owner = owner.parentElement
              }
              return (
                ((!owner || owner === root) &&
                  (box.left < left - 1 || box.right > right + 1)) ||
                (el.matches("button:not([role=switch]), summary") &&
                  el.scrollWidth > el.clientWidth + 1)
              )
            })
            .map(
              (el) => el.getAttribute("aria-label") || el.textContent?.trim()
            )
          const text = [
            ...root.querySelectorAll<HTMLElement>(
              ".interface-setting-copy p, .settings-row-description, .settings-shortcut-item p"
            ),
          ].filter(visible)
          const clippedCopy = text
            .filter((el) => {
              const range = document.createRange()
              range.selectNodeContents(el)
              const box = el.getBoundingClientRect()
              return [...range.getClientRects()].some(
                (rect) =>
                  rect.left < box.left - 1 ||
                  rect.right > box.right + 1 ||
                  rect.bottom > box.bottom + 1
              )
            })
            .map((el) => el.textContent?.trim())
          const probe = document.createElement("span")
          probe.style.cssText =
            "position:absolute;visibility:hidden;color:var(--app-ink);background:var(--app-surface)"
          surface.append(probe)
          const canonical = {
            ink: getComputedStyle(probe).color,
            surface: getComputedStyle(probe).backgroundColor,
          }
          probe.remove()
          const titleSelector =
            innerWidth < 1024
              ? ".settings-mobile-section.is-page-title .settings-section-trigger > span"
              : // Desktop: the section switcher in the top bar names the page.
                ".shell-header [data-header-page-title] .settings-header-trigger > span"
          return {
            width: innerWidth,
            tab,
            avatarGutter:
              tab === "general" && avatar
                ? avatar.getBoundingClientRect().left - painted.left
                : null,
            contentWidth: right - left,
            leftGutter: left - painted.left - inset,
            rightGutter: painted.right - right,
            overflow: {
              document: document.documentElement.scrollWidth - innerWidth,
              surface: surface.scrollWidth - surface.clientWidth,
              content: node.scrollWidth - node.clientWidth,
            },
            title: font(titleSelector),
            section: font(
              ".profile-section-heading h2, .interface-settings-group-title, .settings-group-heading h3"
            ),
            controls: controls.length,
            escapedControls,
            clippedCopy,
            colors: {
              ink: getComputedStyle(surface).color,
              surface: getComputedStyle(surface, "::before").backgroundColor,
              canonical,
            },
          }
        }, tab)
        const fail = (reason: string): never => {
          throw new Error(
            `${section ?? label} at ${width}px: ${reason}; ${JSON.stringify(metrics)}`
          )
        }
        const gutter = width >= 1024 ? 32 : 20
        if (
          !metrics.controls ||
          metrics.contentWidth <= 0 ||
          metrics.contentWidth > 761 ||
          metrics.leftGutter < gutter - 1 ||
          metrics.rightGutter < gutter - 1
        )
          fail("content rail or gutters are outside the layout contract")
        if (
          tab === "general" &&
          width < 1024 &&
          (metrics.avatarGutter ?? 0) < gutter - 1
        )
          fail("profile avatar sits too close to the settings edge")
        if (
          Object.values(metrics.overflow).some((value) => value > 1) ||
          metrics.escapedControls.length ||
          metrics.clippedCopy.length
        )
          fail("horizontal overflow or clipped controls/copy")
        // Both layouts name the active section with its navigation label.
        if (metrics.title?.text !== label)
          fail("settings title does not match the active section")
        const expectedTitle = width >= 1024 ? [14, 21, 600] : [28, 36, 800]
        for (const [role, expected] of [
          ["title", expectedTitle],
          ["section", [22, 28, 600]],
        ] as const) {
          const font = metrics[role]
          if (
            !font ||
            [font.size, font.line, font.weight].some(
              (value, index) => Math.abs(value - expected[index]) > 0.5
            ) ||
            !font.family.includes("Ditto Brand Local") ||
            font.synthesis !== "none"
          )
            fail(`${role} typography differs from the supplied font roles`)
        }
        if (
          metrics.colors.ink !== metrics.colors.canonical.ink ||
          metrics.colors.surface !== metrics.colors.canonical.surface
        )
          fail(
            "settings colors differ from the existing surface and ink tokens"
          )
        const last = scroller
          .locator(
            "button:not(:disabled), select:not(:disabled), textarea:not(:disabled), input:not([type=hidden]):not(:disabled)"
          )
          .filter({ visible: true })
          .last()
        await last.scrollIntoViewIfNeeded()
        await last.focus()
        const reach = await last.evaluate((el) => {
          const box = el.getBoundingClientRect()
          const scroll = el.closest<HTMLElement>(
            ".account-scroll, .settings-surface-scroll"
          )!
          const frame = scroll.getBoundingClientRect()
          const hit = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2
          )
          return {
            label: el.getAttribute("aria-label") || el.textContent?.trim(),
            focused: document.activeElement === el,
            reachable: el === hit || el.contains(hit),
            inside:
              box.top >= Math.max(0, frame.top) - 1 &&
              box.bottom <= Math.min(innerHeight, frame.bottom) + 1,
            height: box.height,
            scrollTop: scroll.scrollTop,
            maxScroll: scroll.scrollHeight - scroll.clientHeight,
          }
        })
        if (
          !reach.focused ||
          !reach.reachable ||
          !reach.inside ||
          reach.height < 43
        )
          fail(
            `last control is not usable after scrolling: ${JSON.stringify(reach)}`
          )
        measurements.push({ ...metrics, lastControl: reach })
      }
    }
  } catch (error) {
    await page.screenshot({
      path: join(tmpdir(), `ditto-personal-settings-${viewport}-failure.png`),
    })
    throw error
  } finally {
    await page.setViewportSize(original)
  }
  return { measurements }
}
