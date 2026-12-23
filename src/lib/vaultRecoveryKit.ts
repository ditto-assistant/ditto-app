import tokens from "../../public/assets/brand-kit/themes-hex.json"
import wordmark from "./recoveryWordmark.json"
import {
  loadRecoveryKitAssets,
  recoveryCodeFontSize,
  type RecoveryKitAssets,
  type RecoveryKitDesign,
} from "./recoveryKitDesign"

/** Recovery material stays on-device. Never send it to a QR service or URL. */
export async function recoveryQr(code: string): Promise<string> {
  const { default: QRCode } = await import("qrcode")
  return QRCode.toDataURL(code, {
    errorCorrectionLevel: "H",
    margin: 4,
    width: 640,
    color: { dark: "#000000", light: "#ffffff" },
  })
}

/** Decode the locally generated PNG without invoking fetch or accepting URLs. */
export function recoveryPng(qr: string): Blob {
  const prefix = "data:image/png;base64,"
  if (!qr.startsWith(prefix)) throw new Error("Expected a local recovery PNG")
  const bytes = Uint8Array.from(atob(qr.slice(prefix.length)), (char) =>
    char.charCodeAt(0)
  )
  return new Blob([bytes], { type: "image/png" })
}

export interface RecoveryPdfOptions {
  accountLabel?: string
  design?: RecoveryKitDesign
  /** Set only by the demo script; never inferred from a real secret. */
  demo?: boolean
  /** The CLI and tests supply the identical vendored fonts without HTTP. */
  assets?: RecoveryKitAssets
}

/** The app and demo CLI call this same browser-compatible TypeScript renderer. */
export async function recoveryPdf(
  code: string,
  qr: string,
  options: RecoveryPdfOptions = {}
): Promise<Uint8Array> {
  // Self-contained ESM avoids Vite/Rolldown's legacy tslib interop issue.
  const [{ PDFDocument, StandardFonts, rgb }, { default: fontkit }, assets] =
    await Promise.all([
      import("pdf-lib/dist/pdf-lib.esm.js"),
      import("@pdf-lib/fontkit"),
      options.assets ?? loadRecoveryKitAssets(),
    ])
  const design = options.design ?? "tide"
  const palette = tokens[design].light
  const color = (role: keyof typeof palette) => {
    const hex = palette[role].hex.slice(1)
    return rgb(
      parseInt(hex.slice(0, 2), 16) / 255,
      parseInt(hex.slice(2, 4), 16) / 255,
      parseInt(hex.slice(4, 6), 16) / 255
    )
  }
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const [regular, medium, bold, mono, image] = await Promise.all([
    doc.embedFont(assets.regular, { subset: true }),
    doc.embedFont(assets.medium, { subset: true }),
    doc.embedFont(assets.bold, { subset: true }),
    doc.embedFont(StandardFonts.Courier),
    doc.embedPng(qr),
  ])
  const W = 595.28,
    H = 841.89,
    M = 44,
    CW = W - 2 * M
  const page = doc.addPage([W, H])
  doc.setTitle("Ditto recovery kit")
  doc.setSubject(
    options.demo
      ? `Design demo: ${design}. Synthetic recovery material.`
      : "Private vault recovery kit"
  )
  doc.setCreator("Ditto")
  const ink = color("--ditto-paper-ink"),
    muted = color("--ditto-paper-muted")
  const paper = color("--ditto-paper"),
    ruleColor = color("--ditto-rule")
  const rect = (
    x: number,
    top: number,
    width: number,
    height: number,
    fill = paper
  ) =>
    page.drawRectangle({ x, y: H - top - height, width, height, color: fill })
  const text = (
    value: string,
    x: number,
    top: number,
    size = 11,
    font = regular,
    fill = ink
  ) => page.drawText(value, { x, y: H - top - size, size, font, color: fill })
  const lines = (
    values: string[],
    x: number,
    top: number,
    size = 11,
    leading = 17,
    font = regular,
    fill = ink
  ) =>
    values.forEach((value, i) =>
      text(value, x, top + i * leading, size, font, fill)
    )
  const rule = (top: number, x = M, width = CW) =>
    page.drawLine({
      start: { x, y: H - top },
      end: { x: x + width, y: H - top },
      thickness: 0.65,
      color: ruleColor,
    })
  const mark = (x: number, top: number, width = 98, fill = ink) => {
    for (const outline of wordmark.paths)
      page.drawSvgPath(outline, {
        x,
        y: H - top,
        scale: width / wordmark.width,
        color: fill,
      })
  }
  const qrAt = (x: number, top: number, size: number) =>
    page.drawImage(image, { x, y: H - top - size, width: size, height: size })
  const codeAt = (top: number) => {
    text("Your recovery code", M, top, 11, medium)
    text(code, M, top + 28, recoveryCodeFontSize(code, mono, CW), mono)
    text(
      "Enter the full code exactly as printed, with no spaces.",
      M,
      top + 51,
      10,
      regular,
      muted
    )
  }
  const step = (
    number: string,
    title: string,
    detail: string[],
    top: number,
    x = M,
    detailX = M + 34
  ) => {
    text(number, x, top, 12, medium, muted)
    text(title, detailX, top - 2, 14, medium)
    lines(detail, detailX, top + 23, 11, 17, regular, muted)
  }
  const footer = () => {
    rule(744)
    lines(
      [
        "Anyone with this code or QR can unlock your vault. Keep both private.",
        "Never share this kit or upload it to an online QR scanner.",
        "Ditto cannot show this code again. Keep your passphrase safe too.",
      ],
      M,
      759,
      9,
      14,
      regular,
      muted
    )
    if (options.demo)
      text(
        "Design demo / Sample code only / Not a real vault",
        M,
        815,
        8,
        medium,
        muted
      )
  }
  rect(0, 0, W, H)

  if (design === "tide") {
    rect(0, 0, W, 260, color("--ditto-action"))
    const actionInk = color("--ditto-action-ink")
    mark(M, 38, 98, actionInk)
    text("Vault recovery kit", M, 115, 38, bold, actionInk)
    lines(
      ["Your way back in.", "Keep this kit somewhere only you can access."],
      M,
      181,
      13,
      21,
      regular,
      actionInk
    )
    qrAt(M, 289, 210)
    text("Restore in Ditto", 282, 301, 18, medium)
    lines(
      [
        "Use my recovery code,",
        "then scan this QR or",
        "upload this PDF.",
        "",
        "Or enter the code below",
        "and set a new passphrase.",
      ],
      282,
      338,
      11,
      21,
      regular,
      muted
    )
    rule(527)
    codeAt(550)
    step(
      "01",
      "Save it safely",
      ["Use a password manager, or print and store it securely."],
      657
    )
  } else if (design === "parchment") {
    mark(M, 40)
    text("A way back", M, 120, 48, bold)
    text("to your vault.", M, 177, 48, bold)
    text("Your private recovery kit", M, 251, 14, medium, muted)
    rule(292)
    qrAt(M, 319, 206)
    text("Keep this close.", 282, 333, 18, medium)
    lines(
      [
        "Save in a password manager,",
        "or print and store securely.",
        "",
        "If you forget your passphrase,",
        "open vault recovery in Ditto.",
        "Choose Use my recovery code,",
        "then Scan QR code.",
      ],
      282,
      376,
      11,
      20,
      regular,
      muted
    )
    rule(554)
    codeAt(579)
    lines(
      [
        "The QR and the text hold the same secret.",
        "Scan inside Ditto or type the code to set a new passphrase.",
      ],
      M,
      682,
      11,
      18,
      regular,
      muted
    )
  } else if (design === "carbon") {
    mark(M, 42)
    text("Vault recovery kit", M, 119, 34, bold)
    text("Keep this private. Keep a way back in.", M, 173, 13, regular, muted)
    rule(215)
    qrAt((W - 216) / 2, 239, 216)
    text("Scan inside Ditto to restore your vault", M, 476, 13, medium)
    codeAt(529)
    rule(617)
    step(
      "01",
      "Save this kit",
      ["In a password manager, or printed and stored securely."],
      638
    )
    step(
      "02",
      "Restore in Ditto",
      [
        "Choose Use my recovery code, then Scan QR code.",
        "You can also paste or type the code, then set a new passphrase.",
      ],
      689
    )
  } else {
    rect(0, 0, 12, H, color("--ditto-action"))
    mark(M, 42)
    text("Your vault.", M, 117, 44, bold)
    text("Your way back.", M, 169, 44, bold)
    rule(246)
    qrAt(W - M - 188, 280, 188)
    text("Recovery kit", M, 289, 20, medium)
    lines(
      [
        "One private code.",
        "Two ways to use it.",
        "",
        "Scan the QR inside Ditto",
        "or enter the text below.",
      ],
      M,
      334,
      12,
      22,
      regular,
      muted
    )
    rule(501)
    codeAt(525)
    step(
      "01",
      "Store somewhere safe",
      ["Save to a password manager or keep a secure printed copy."],
      628
    )
    step(
      "02",
      "Use it when you need it",
      [
        "In Ditto, choose Use my recovery code, then Scan QR code.",
        "Set a new passphrase to regain access.",
      ],
      686
    )
  }
  // Keep the account separate from the QR, recovery text and PDF metadata.
  if (options.accountLabel) {
    const label = options.accountLabel
    const size = Math.min(13, (CW - 120) / medium.widthOfTextAtSize(label, 1))
    text(
      label,
      W - M - medium.widthOfTextAtSize(label, size),
      49,
      size,
      medium,
      design === "tide" ? color("--ditto-action-ink") : ink
    )
  }
  footer()
  return doc.save()
}
