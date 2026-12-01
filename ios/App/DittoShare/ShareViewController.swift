import Intents
import UIKit
import UniformTypeIdentifiers

/// Share Extension for "Share to Ditto" (DITTO-3110).
///
/// The extension has no UI of its own. It copies what was shared into the App
/// Group container as `DittoShares/<id>/` with a `manifest.json` written last,
/// then opens Ditto at `ai.omniaura.ditto://share?id=<id>`. The app's
/// DittoShareTarget plugin reads the manifest, and the web layer asks which
/// agent should receive it unless the person already picked an agent from the
/// share sheet's suggestions (an INSendMessageIntent carrying the agent id).
///
/// If Ditto cannot be opened from here the share still waits in the container,
/// and the app picks it up the next time it becomes active.
final class ShareViewController: UIViewController {
    private static let maxFiles = 20
    private static let maxFileBytes: Int64 = 100 * 1024 * 1024

    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { await receive() }
    }

    private func receive() async {
        guard
            let group = Bundle.main.object(forInfoDictionaryKey: "DittoAppGroup") as? String,
            !group.isEmpty,
            let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else {
            finish(error: "Ditto's shared container is unavailable")
            return
        }

        let id = UUID().uuidString.lowercased()
        let directory = container.appendingPathComponent("DittoShares", isDirectory: true)
            .appendingPathComponent(id, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            finish(error: "Could not prepare the share")
            return
        }

        var title: String?
        var texts: [String] = []
        var files: [[String: Any]] = []
        var skipped = 0

        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        for item in items {
            if title == nil, let itemTitle = item.attributedTitle?.string, !itemTitle.isEmpty {
                title = itemTitle
            }
            if let content = item.attributedContentText?.string, !content.isEmpty {
                texts.append(content)
            }
            for provider in item.attachments ?? [] {
                if files.count >= Self.maxFiles {
                    skipped += 1
                    continue
                }
                switch await Self.load(provider, into: directory) {
                case .text(let text):
                    if !texts.contains(text) { texts.append(text) }
                case .file(let file):
                    files.append(file)
                case .skipped:
                    skipped += 1
                case .none:
                    break
                }
            }
        }

        if files.isEmpty && texts.isEmpty && title == nil {
            try? FileManager.default.removeItem(at: directory)
            finish(error: "There was nothing Ditto could read in this share")
            return
        }

        var manifest: [String: Any] = [
            "id": id,
            "receivedAt": Int(Date().timeIntervalSince1970 * 1000),
            "files": files,
        ]
        if let title { manifest["title"] = title }
        if !texts.isEmpty { manifest["text"] = texts.joined(separator: "\n") }
        if skipped > 0 { manifest["skippedFiles"] = skipped }
        if let intent = extensionContext?.intent as? INSendMessageIntent,
           let agentId = intent.conversationIdentifier, !agentId.isEmpty {
            manifest["targetAgentId"] = agentId
        }

        do {
            let data = try JSONSerialization.data(withJSONObject: manifest)
            // Written last and atomically: the app only ever sees whole shares.
            try data.write(to: directory.appendingPathComponent("manifest.json"), options: .atomic)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            finish(error: "Could not save the share")
            return
        }

        if let url = URL(string: "ai.omniaura.ditto://share?id=\(id)") {
            await MainActor.run { _ = openContainingApp(url) }
        }
        finish(error: nil)
    }

    private enum Loaded {
        case text(String)
        case file([String: Any])
        case skipped
        case none
    }

    private static func load(_ provider: NSItemProvider, into directory: URL) async -> Loaded {
        // Web pages and links arrive as URLs; keep them as text so the agent
        // sees the link the person shared.
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            if let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
               !url.isFileURL {
                return .text(url.absoluteString)
            }
        }

        let fileTypes: [UTType] = [.image, .audio, .pdf, .movie, .commaSeparatedText, .data]
        if let type = fileTypes.first(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }),
           !(type == .data && provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier)) {
            if let file = await copyFile(from: provider, type: type, into: directory) {
                return .file(file)
            }
            // Some apps (screenshots, Photos edits) only hand over a UIImage.
            if type == .image,
               let image = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier) as? UIImage,
               let png = image.pngData() {
                return write(png, name: "\(provider.suggestedName ?? "image").png", mimeType: "image/png", into: directory)
            }
            return .skipped
        }

        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
           !text.isEmpty {
            return .text(text)
        }
        return .none
    }

    private static func copyFile(from provider: NSItemProvider, type: UTType, into directory: URL) async -> [String: Any]? {
        let suggestedName = provider.suggestedName
        return await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { source, _ in
                // The source is deleted when this handler returns: copy now.
                guard let source else {
                    continuation.resume(returning: nil)
                    return
                }
                let size = (try? source.resourceValues(forKeys: [.fileSizeKey]).fileSize).map(Int64.init) ?? 0
                guard size <= maxFileBytes else {
                    continuation.resume(returning: nil)
                    return
                }
                let actualType = UTType(filenameExtension: source.pathExtension) ?? type
                let name = safeName(suggestedName ?? source.deletingPathExtension().lastPathComponent,
                                    extension: source.pathExtension.isEmpty
                                        ? (actualType.preferredFilenameExtension ?? "")
                                        : source.pathExtension)
                let target = uniqueURL(directory.appendingPathComponent(name))
                do {
                    try FileManager.default.copyItem(at: source, to: target)
                    continuation.resume(returning: [
                        "name": target.lastPathComponent,
                        "mimeType": actualType.preferredMIMEType ?? "application/octet-stream",
                        "size": size,
                    ])
                } catch {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    private static func write(_ data: Data, name: String, mimeType: String, into directory: URL) -> Loaded {
        let target = uniqueURL(directory.appendingPathComponent(safeName(name, extension: "")))
        do {
            try data.write(to: target, options: .atomic)
            return .file(["name": target.lastPathComponent, "mimeType": mimeType, "size": data.count])
        } catch {
            return .skipped
        }
    }

    static func safeName(_ raw: String, extension ext: String) -> String {
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters)
        var name = raw.components(separatedBy: forbidden).joined(separator: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        while name.hasPrefix(".") { name.removeFirst() }
        if name.isEmpty { name = "shared" }
        if name.count > 120 { name = String(name.suffix(120)) }
        if !ext.isEmpty && !name.lowercased().hasSuffix(".\(ext.lowercased())") { name += ".\(ext)" }
        return name
    }

    private static func uniqueURL(_ url: URL) -> URL {
        var candidate = url
        let base = url.deletingPathExtension().lastPathComponent
        let ext = url.pathExtension
        var index = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            let name = ext.isEmpty ? "\(base) (\(index))" : "\(base) (\(index)).\(ext)"
            candidate = url.deletingLastPathComponent().appendingPathComponent(name)
            index += 1
        }
        return candidate
    }

    /// Share extensions have no public API to open their app. Walk the
    /// responder chain to the host's UIApplication and call
    /// `open(_:options:completionHandler:)` through the runtime, because
    /// extension targets must build with APPLICATION_EXTENSION_API_ONLY and the
    /// method is marked unavailable there. The share is already saved, so if
    /// this stops working the app still finds it the next time it is opened.
    @discardableResult
    private func openContainingApp(_ url: URL) -> Bool {
        typealias OpenURL = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if current is UIApplication, current.responds(to: selector) {
                let open = unsafeBitCast(current.method(for: selector), to: OpenURL.self)
                open(current, selector, url as NSURL, NSDictionary(), nil)
                return true
            }
            responder = current.next
        }
        return false
    }

    private func finish(error: String?) {
        DispatchQueue.main.async {
            if let error {
                self.extensionContext?.cancelRequest(withError: NSError(
                    domain: "ai.heyditto.assistant.DittoShare",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: error]
                ))
            } else {
                self.extensionContext?.completeRequest(returningItems: nil)
            }
        }
    }
}
