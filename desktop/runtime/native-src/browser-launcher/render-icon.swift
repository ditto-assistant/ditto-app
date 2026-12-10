import AppKit
import Foundation

// Composites the canonical Ditto desktop icon with a distinct browser globe
// badge so Ditto Browser.app is visually recognizable next to Ditto.app in
// Spotlight, Dock, and Applications (DITTO-3617).

guard CommandLine.arguments.count == 3 else {
  fputs("usage: render-icon.swift <source.png> <output.png>\n", stderr)
  exit(64)
}

let sourceURL = URL(fileURLWithPath: CommandLine.arguments[1])
let outputURL = URL(fileURLWithPath: CommandLine.arguments[2])

guard let baseImage = NSImage(contentsOf: sourceURL) else {
  fputs("Failed to read source icon at \(sourceURL.path)\n", stderr)
  exit(1)
}

let canvasSize = 1024
guard let bitmap = NSBitmapImageRep(
  bitmapDataPlanes: nil,
  pixelsWide: canvasSize,
  pixelsHigh: canvasSize,
  bitsPerSample: 8,
  samplesPerPixel: 4,
  hasAlpha: true,
  isPlanar: false,
  colorSpaceName: .deviceRGB,
  bytesPerRow: 0,
  bitsPerPixel: 0
) else {
  fputs("Failed to allocate bitmap\n", stderr)
  exit(1)
}

bitmap.size = NSSize(width: canvasSize, height: canvasSize)

guard let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
  fputs("Failed to create graphics context\n", stderr)
  exit(1)
}

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = context
context.imageInterpolation = .high

let fullRect = NSRect(x: 0, y: 0, width: canvasSize, height: canvasSize)
baseImage.draw(in: fullRect, from: .zero, operation: .sourceOver, fraction: 1.0)

// Bottom-right browser globe badge (AppKit origin is bottom-left).
let badgeDiameter: CGFloat = 380
let badgeInset: CGFloat = 68
let badgeRect = NSRect(
  x: CGFloat(canvasSize) - badgeDiameter - badgeInset,
  y: badgeInset,
  width: badgeDiameter,
  height: badgeDiameter
)

// Subtle drop shadow + dark navy badge fill + Ditto cyan border & globe lines.
let cg = context.cgContext
cg.saveGState()
cg.setShadow(
  offset: CGSize(width: 0, height: -10),
  blur: 24,
  color: NSColor(calibratedWhite: 0, alpha: 0.35).cgColor
)
let badgePath = NSBezierPath(ovalIn: badgeRect)
NSColor(calibratedRed: 0.055, green: 0.086, blue: 0.165, alpha: 1.0).setFill()
badgePath.fill()
cg.restoreGState()

let ringColor = NSColor(calibratedRed: 0.22, green: 0.85, blue: 0.96, alpha: 1.0)
ringColor.setStroke()
badgePath.lineWidth = 18
badgePath.stroke()

// Globe wireframe inside the badge.
let globeInset: CGFloat = 68
let globeRect = badgeRect.insetBy(dx: globeInset, dy: globeInset)
let globeStroke: CGFloat = 15

let outerGlobe = NSBezierPath(ovalIn: globeRect)
outerGlobe.lineWidth = globeStroke
outerGlobe.stroke()

let meridianRect = globeRect.insetBy(dx: globeRect.width * 0.24, dy: 0)
let meridian = NSBezierPath(ovalIn: meridianRect)
meridian.lineWidth = globeStroke * 0.85
meridian.stroke()

let equator = NSBezierPath()
equator.move(to: NSPoint(x: globeRect.minX, y: globeRect.midY))
equator.line(to: NSPoint(x: globeRect.maxX, y: globeRect.midY))
equator.lineWidth = globeStroke * 0.85
equator.stroke()

let upperLatY = globeRect.minY + globeRect.height * 0.72
let lowerLatY = globeRect.minY + globeRect.height * 0.28
let latSpan = globeRect.width * 0.44
for y in [upperLatY, lowerLatY] {
  let lat = NSBezierPath()
  lat.move(to: NSPoint(x: globeRect.midX - latSpan, y: y))
  lat.line(to: NSPoint(x: globeRect.midX + latSpan, y: y))
  lat.lineWidth = globeStroke * 0.75
  lat.stroke()
}

NSGraphicsContext.restoreGraphicsState()

guard let pngData = bitmap.representation(using: .png, properties: [:]) else {
  fputs("Failed to encode PNG\n", stderr)
  exit(1)
}

do {
  try pngData.write(to: outputURL)
} catch {
  fputs("Failed to write output icon: \(error)\n", stderr)
  exit(1)
}
