import AppKit

// Puts one line of base64 text from stdin on the clipboard, says so, and gives
// back what was there once stdin closes. The launcher pastes in between. Input
// also closes if Ditto quits, so the person's clipboard is never lost with it.
func holdClipboard(picture: Bool) -> Bool {
  guard let line = readLine(), let data = Data(base64Encoded: line), !data.isEmpty,
        let held = picture ? pictureItem(data) : textItem(data) else { return false }
  let board = NSPasteboard.general
  let kept = (board.pasteboardItems ?? []).map { item in
    let copy = NSPasteboardItem()
    for type in item.types {
      if let data = item.data(forType: type) { copy.setData(data, forType: type) }
    }
    return copy
  }
  board.clearContents()
  // Clipboard managers skip what is marked like this.
  held.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
  held.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
  board.writeObjects([held])
  let mine = board.changeCount
  output(["ready": true])
  while readLine() != nil {}
  // Someone copied something else in the meantime: that is theirs to keep.
  if board.changeCount == mine {
    board.clearContents()
    if !kept.isEmpty { board.writeObjects(kept) }
  }
  return true
}

private func textItem(_ data: Data) -> NSPasteboardItem? {
  guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { return nil }
  let item = NSPasteboardItem()
  item.setString(text, forType: .string)
  return item
}

/// Whatever kind it was, apps paste a PNG.
private func pictureItem(_ data: Data) -> NSPasteboardItem? {
  guard let tiff = NSImage(data: data)?.tiffRepresentation,
        let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
  else { return nil }
  let item = NSPasteboardItem()
  item.setData(png, forType: .png)
  return item
}
