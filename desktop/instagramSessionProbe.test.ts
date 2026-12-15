// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"

import {
  buildClickDialogButtonExpression,
  buildFillLocationExpression,
  buildProfileReadBackExpression,
  CHECK_SHARE_OUTCOME_EXPRESSION,
  ENSURE_POST_MODAL_EXPRESSION,
  FOCUS_CAPTION_EXPRESSION,
  OPEN_CREATE_TRIGGER_EXPRESSION,
  PROBE_SESSION_EXPRESSION,
} from "./instagramCdpDriver"

function runPageExpression<T = unknown>(expression: string): T {
  // oxlint-disable-next-line no-eval -- indirect eval runs the CDP page expression in global scope
  return (0, eval)(expression) as T
}

function probe(body: string): {
  signedIn: boolean
  username: string
  displayName: string
} {
  document.body.innerHTML = body
  return runPageExpression<{
    signedIn: boolean
    username: string
    displayName: string
  }>(PROBE_SESSION_EXPRESSION)
}

const NEW_POST = '<svg aria-label="New post"></svg>'
const STORY = `<main><a href="/someone.else/"><img alt="someone.else's profile picture"></a></main>`

describe("Instagram session probe", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    window.history.replaceState(null, "", "/")
  })

  it("reads the handle from the wide sidebar", () => {
    const result = probe(
      `<nav><a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture">Profile</a></nav>${NEW_POST}`
    )
    expect(result).toMatchObject({ signedIn: true, username: "heyditto.ai" })
  })

  it("reads the handle from the narrow layout's fixed bottom tab bar", () => {
    const result = probe(
      `${STORY}<div style="position: fixed; bottom: 0"><div>${NEW_POST}<a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture"></a></div></div>`
    )
    expect(result).toMatchObject({ signedIn: true, username: "heyditto.ai" })
  })

  it("never takes a handle from scrolling feed or story avatars", () => {
    const result = probe(`${STORY}${NEW_POST}`)
    expect(result).toMatchObject({ signedIn: true, username: "" })
  })

  it("ignores a fixed link whose avatar alt names a different handle", () => {
    const result = probe(
      `<div style="position: fixed"><a href="/heyditto.ai/"><img alt="someone.else's profile picture"></a></div>${NEW_POST}`
    )
    expect(result.username).toBe("")
  })

  it("accepts Instagram's curly apostrophe in the avatar alt", () => {
    const result = probe(
      `<div style="position: fixed"><a href="/heyditto.ai/"><img alt="heyditto.ai\u2019s profile picture"></a></div>${NEW_POST}`
    )
    expect(result.username).toBe("heyditto.ai")
  })

  it("only trusts the fallback on the home page, never on DM or profile pages", () => {
    window.history.replaceState(null, "", "/direct/t/1234567890/")
    const result = probe(
      `<main><div style="position: sticky; top: 0"><a href="/someone.else/"><img alt="someone.else's profile picture"></a></div></main><div style="position: fixed; bottom: 0"><a href="/heyditto.ai/"><img alt="heyditto.ai's profile picture"></a></div>${NEW_POST}`
    )
    expect(result).toMatchObject({ signedIn: true, username: "" })
  })

  it("detects signed-in session and handle across Spanish, Japanese, and German DOMs with zero English text", () => {
    const plusSquareSvg =
      '<svg aria-label="Crear" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="5"></rect><line x1="12" y1="7" x2="12" y2="17"></line><line x1="7" y1="12" x2="17" y2="12"></line></svg>'

    // Spanish wide sidebar
    expect(
      probe(
        `<nav><a href="#">${plusSquareSvg}<span>Crear</span></a><a href="/heyditto.ai/"><img alt="Foto del perfil de heyditto.ai"><span>Perfil</span></a></nav>`
      )
    ).toMatchObject({ signedIn: true, username: "heyditto.ai" })

    // Japanese narrow fixed bottom bar
    expect(
      probe(
        `<div style="position: fixed; bottom: 0"><a href="/heyditto.ai/"><img alt="heyditto.aiのプロフィール写真"></a></div>`
      )
    ).toMatchObject({ signedIn: true, username: "heyditto.ai" })

    // German wide sidebar
    expect(
      probe(
        `<nav><a href="/heyditto.ai/"><img alt="Profilbild von heyditto.ai"><span>Profil</span></a></nav>`
      )
    ).toMatchObject({ signedIn: true, username: "heyditto.ai" })

    // Non-English fixed bar still rejects a mismatched handle in alt text
    expect(
      probe(
        `<div style="position: fixed; bottom: 0"><a href="/heyditto.ai/"><img alt="Foto del perfil de other.user"></a></div>`
      ).username
    ).toBe("")
  })

  it("detects CAPTCHA and challenge pages as human-takeover issues and classifies login pages before CAPTCHA", () => {
    const captchaProbe = runPageExpression<Record<string, unknown>>(
      PROBE_SESSION_EXPRESSION
    )
    expect(captchaProbe.signedIn).toBe(false)

    // Login path with embedded CAPTCHA markup classifies as login_required first
    window.history.replaceState(null, "", "/accounts/login/")
    document.body.innerHTML =
      '<input type="password" /><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>'
    const loginRes = runPageExpression<Record<string, unknown>>(
      PROBE_SESSION_EXPRESSION
    )
    expect(loginRes).toMatchObject({
      signedIn: false,
      onLoginOrChallenge: true,
      issueCode: "login_required",
    })

    // Non-login page with CAPTCHA iframe classifies as captcha_required
    window.history.replaceState(null, "", "/")
    document.body.innerHTML =
      '<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>'
    const res = runPageExpression<Record<string, unknown>>(
      PROBE_SESSION_EXPRESSION
    )
    expect(res).toMatchObject({
      signedIn: false,
      onLoginOrChallenge: true,
      issueCode: "captcha_required",
    })
  })
})

describe("Instagram locale-independent composer expressions (F5)", () => {
  afterEach(() => {
    document.body.innerHTML = ""
    window.history.replaceState(null, "", "/")
  })

  it("clicks Create trigger, submenu item, Next, caption focus, Share, and detects completion in Spanish, Japanese, and German", () => {
    const locales = [
      {
        create: "Crear",
        post: "Publicación",
        next: "Siguiente",
        share: "Compartir",
        headingCrop: "Recortar",
        headingCaption: "Crear nueva publicación",
        captionPlaceholder: "Escribe un pie de foto...",
        sharedHeading: "Se ha compartido tu publicación",
      },
      {
        create: "作成",
        post: "投稿",
        next: "次へ",
        share: "シェア",
        headingCrop: "切り抜き",
        headingCaption: "新規投稿を作成",
        captionPlaceholder: "キャプションを入力...",
        sharedHeading: "投稿がシェアされました",
      },
      {
        create: "Erstellen",
        post: "Beitrag",
        next: "Weiter",
        share: "Teilen",
        headingCrop: "Zuschneiden",
        headingCaption: "Neuen Beitrag erstellen",
        captionPlaceholder: "Bildunterschrift schreiben...",
        sharedHeading: "Dein Beitrag wurde geteilt",
      },
    ]

    for (const loc of locales) {
      let createClicked = false
      document.body.innerHTML = `
        <nav>
          <a href="/explore/"><svg><circle cx="12" cy="12" r="10"></circle></svg></a>
          <a id="create-btn" href="#"><svg aria-label="${loc.create}"><rect x="2" y="2" width="20" height="20"></rect><line x1="12" y1="6" x2="12" y2="18"></line><line x1="6" y1="12" x2="18" y2="12"></line></svg><span>${loc.create}</span></a>
        </nav>
      `
      document.getElementById("create-btn")!.addEventListener("click", () => {
        createClicked = true
      })
      expect(runPageExpression(OPEN_CREATE_TRIGGER_EXPRESSION)).toBe("clicked")
      expect(createClicked).toBe(true)

      // Create submenu with zero English text
      let submenuClicked = false
      document.body.innerHTML = `
        <div role="menu">
          <div id="post-item" role="menuitem"><span>${loc.post}</span></div>
          <div role="menuitem"><span>Live</span></div>
        </div>
      `
      document.getElementById("post-item")!.addEventListener("click", () => {
        submenuClicked = true
      })
      expect(runPageExpression(ENSURE_POST_MODAL_EXPRESSION)).toBe(
        "clicked_post_submenu"
      )
      expect(submenuClicked).toBe(true)

      // Crop step: Next clicks trailing header button; Share refuses (wrong_state)
      let nextClicked = false
      document.body.innerHTML = `
        <div role="dialog">
          <div>
            <button aria-label="Volver"><svg><path d="M15 18l-6-6 6-6"></path></svg></button>
            <h1>${loc.headingCrop}</h1>
            <div id="next-btn" role="button">${loc.next}</div>
          </div>
          <div><img src="blob:preview" /></div>
        </div>
      `
      document.getElementById("next-btn")!.addEventListener("click", () => {
        nextClicked = true
      })
      expect(runPageExpression(buildClickDialogButtonExpression("Share"))).toBe(
        "wrong_state"
      )
      expect(runPageExpression(buildClickDialogButtonExpression("Next"))).toBe(
        "clicked"
      )
      expect(nextClicked).toBe(true)

      // Caption step: Next refuses (already_at_caption), focus finds textbox, Share clicks trailing button
      let shareClicked = false
      document.body.innerHTML = `
        <div role="dialog">
          <div>
            <button aria-label="Volver"><svg><path d="M15 18l-6-6 6-6"></path></svg></button>
            <h1>${loc.headingCaption}</h1>
            <div id="share-btn" role="button">${loc.share}</div>
          </div>
          <div>
            <div role="textbox" contenteditable="true" aria-label="${loc.captionPlaceholder}"></div>
          </div>
        </div>
      `
      document.getElementById("share-btn")!.addEventListener("click", () => {
        shareClicked = true
      })
      expect(runPageExpression(buildClickDialogButtonExpression("Next"))).toBe(
        "already_at_caption"
      )
      expect(shareClicked).toBe(false)
      expect(runPageExpression(FOCUS_CAPTION_EXPRESSION)).toBe("focused")
      expect(runPageExpression(buildClickDialogButtonExpression("Share"))).toBe(
        "clicked"
      )
      expect(shareClicked).toBe(true)

      // Completion dialog without English text (checkmark visual + optional link)
      document.body.innerHTML = `
        <div role="dialog">
          <h1>${loc.sharedHeading}</h1>
          <img src="https://static.cdninstagram.com/rsrc.php/s/ig_web_creation_assets/checkmark.gif" />
          <a href="/p/LocPost123/">${loc.sharedHeading}</a>
        </div>
      `
      expect(runPageExpression(CHECK_SHARE_OUTCOME_EXPRESSION)).toMatchObject({
        status: "shared",
        postUrl: expect.stringContaining("/p/LocPost123/"),
      })
    }
  })

  it("evaluates error signals before post links, leaves unmarked text inputs untouched for location, and rejects stale read-back URLs", () => {
    // Error dialog containing a /p/ link must return error, never shared
    document.body.innerHTML = `
      <div role="dialog">
        <div role="alert">Your post could not be shared.</div>
        <a href="/p/OldPost123/">Previous post</a>
      </div>
    `
    expect(runPageExpression(CHECK_SHARE_OUTCOME_EXPRESSION)).toMatchObject({
      status: "error",
      postUrl: "",
    })

    // Success confirmation announced via role="alert" must still classify as shared
    document.body.innerHTML = `
      <div role="dialog">
        <div role="alert">Your post has been shared.</div>
        <a href="/p/AlertSuccess1/">View post</a>
      </div>
    `
    expect(runPageExpression(CHECK_SHARE_OUTCOME_EXPRESSION)).toMatchObject({
      status: "shared",
      postUrl: expect.stringContaining("/p/AlertSuccess1/"),
    })

    // Generic unmarked alt-text input must not be overwritten as location
    document.body.innerHTML = `
      <div role="dialog">
        <input id="alt-field" type="text" placeholder="Write alt text..." />
      </div>
    `
    expect(runPageExpression(buildFillLocationExpression("Austin, TX"))).toBe(
      "not_found"
    )
    expect(
      (document.getElementById("alt-field") as HTMLInputElement).value
    ).toBe("")

    // Profile read-back rejects pre-existing post with reused snippet and accepts newly appearing post
    document.body.innerHTML = `
      <main>
        <a href="/p/OlderDup/"><img alt="Lanzamiento de Ditto Browser en Español" /></a>
      </main>
    `
    const existingCanonical = `${window.location.origin}/p/OlderDup/`
    const stale = runPageExpression<{ verified: boolean; postUrl: string }>(
      buildProfileReadBackExpression("Lanzamiento de Ditto Browser", [
        existingCanonical,
      ])
    )
    expect(stale.verified).toBe(false)
    expect(stale.postUrl).toBe("")

    document.body.innerHTML = `
      <main>
        <a href="/p/Newest99/"><img alt="Lanzamiento de Ditto Browser en Español" /></a>
        <a href="/p/OlderDup/"><img alt="Lanzamiento de Ditto Browser en Español" /></a>
      </main>
    `
    const fresh = runPageExpression<{ verified: boolean; postUrl: string }>(
      buildProfileReadBackExpression("Lanzamiento de Ditto Browser", [
        existingCanonical,
      ])
    )
    expect(fresh.verified).toBe(true)
    expect(fresh.postUrl).toContain("/p/Newest99/")
  })
})
