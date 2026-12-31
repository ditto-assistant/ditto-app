import { describe, expect, it } from "vitest"
import {
  extractExternalImageHost,
  isFirstPartyAutoLoadImageSrc,
} from "./trustedImageUrl"

describe("trustedImageUrl (P2-5)", () => {
  it("auto-loads first-party Ditto hosts, relative URLs, blob, and raster data URIs", () => {
    for (const url of [
      "/assets/logo.png",
      "./pic.webp",
      "../pic.webp",
      "/a//b.png",
      "images/pic.png",
      "images/https://a.example/pic.png",
      "/a/..//b.example/pic.png",
      "https://cdn.heyditto.ai/pic.png",
      "https://assets.heyditto.ai/apps/gmail.png",
      "https://heyditto.ai/og/link-cards.png",
      "https://firebasestorage.googleapis.com/v0/b/ditto-app-dev.appspot.com/o/img.png",
      "blob:https://app.heyditto.ai/abc",
      "data:image/png;base64,iVBORw0KGgo=",
    ]) {
      expect(isFirstPartyAutoLoadImageSrc(url), url).toBe(true)
    }
  })

  it("defers third-party remote hosts and rejects svg/javascript schemes", () => {
    for (const url of [
      "https://attacker.example/pixel.png?secret=123",
      "https://heyditto.ai.attacker.example/pic.png",
      "https://storage.googleapis.com/attacker-bucket/leak.png",
      "https://firebasestorage.googleapis.com/v0/b/evil-project/o/leak.png",
      "http://cdn.heyditto.ai/pic.png",
      "https://cdn.heyditto.ai:8443/pic.png",
      "https://user@cdn.heyditto.ai/pic.png",
      "https://api.heyditto.ai/v1/files/123",
      "https://other.heyditto.ai/pic.png",
      "https://omniaura.ai/img.png",
      "https://firebasestorage.googleapis.com/v0/b/ditto-app-other/o/img.png",
      "https://firebasestorage.googleapis.com/v0/b/ditto-app-dev.appspot.com.other/o/img.png",
      "https://firebasestorage.googleapis.com/v0/b/ditto-app-dev.appspot.com/../ditto-app-other/o/img.png",
      "//attacker.example/pic.png",
      "//relative.invalid/pic.png",
      "//a.invalid/pic.png",
      "//b.invalid/pic.png",
      "https:attacker.example/pic.png",
      "http:attacker.example/pic.png",
      "\u0001https:attacker.example/pic.png",
      "https:/attacker.example/pic.png",
      "ht\ttps:attacker.example/pic.png",
      "ditto://artifact/abc",
      "/\\attacker.example/pic.png",
      "\\\\attacker.example/pic.png",
      "\\/attacker.example/pic.png",
      "/\t/attacker.example/pic.png",
      "/\n\\attacker.example/pic.png",
      "/\r/attacker.example/pic.png",
      "\t//attacker.example/pic.png",
      "///attacker.example/pic.png",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "javascript:alert(1)",
    ]) {
      expect(isFirstPartyAutoLoadImageSrc(url), url).toBe(false)
    }
  })

  it("extracts hostname for click-to-load labels", () => {
    expect(extractExternalImageHost("https://img.example.com/a/b.png")).toBe(
      "img.example.com"
    )
    expect(extractExternalImageHost("//img.example.com/b.png")).toBe(
      "img.example.com"
    )
    expect(extractExternalImageHost("https:img.example.com/b.png")).toBe(
      "img.example.com"
    )
    expect(extractExternalImageHost("not-a-url")).toBe("external host")
  })
})
