import Capacitor
import Intents
import UIKit

/// Receives shares saved by the DittoShare extension (DITTO-3110).
///
/// The extension writes `DittoShares/<id>/manifest.json` plus the shared files
/// into the App Group container and opens `ai.omniaura.ditto://share?id=<id>`.
/// This plugin turns each manifest into a pending share for the web layer,
/// which takes it with `takePendingShares`, reads the files through the
/// WebView's file bridge and then calls `discardShare`.
///
/// `setShareContacts` donates each agent as an INSendMessageIntent so the share
/// sheet suggests agents like Messages suggests people.
@objc(DittoShareTargetPlugin)
public class DittoShareTargetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoShareTargetPlugin"
    public let jsName = "DittoShareTarget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "takePendingShares", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "discardShare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setShareContacts", returnType: CAPPluginReturnPromise),
    ]

    static let donationGroup = "ditto-agent-share-contacts"
    private static let staleShareInterval: TimeInterval = 24 * 60 * 60

    /// Shares already handed to the web layer in this process.
    private var delivered = Set<String>()
    private let queue = DispatchQueue(label: "ai.heyditto.assistant.share-target")

    private var sharesRoot: URL? {
        guard
            let group = Bundle.main.object(forInfoDictionaryKey: "DittoAppGroup") as? String,
            !group.isEmpty
        else { return nil }
        return FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("DittoShares", isDirectory: true)
    }

    override public func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleOpenURL(_:)), name: .capacitorOpenURL, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        queue.async { [weak self] in self?.pruneStaleShares() }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func handleOpenURL(_ notification: Notification) {
        guard
            let object = notification.object as? [String: Any],
            let url = object["url"] as? URL,
            url.scheme == "ai.omniaura.ditto",
            url.host == "share"
        else { return }
        announceWaitingShares()
    }

    @objc private func appDidBecomeActive() {
        // Covers a share whose open-app hop failed: it is still on disk.
        announceWaitingShares()
    }

    private func announceWaitingShares() {
        queue.async { [weak self] in
            guard let self else { return }
            let ids = self.waitingManifests().map(\.id).filter { !self.delivered.contains($0) }
            guard let first = ids.first else { return }
            DispatchQueue.main.async {
                self.notifyListeners("shareReceived", data: ["id": first], retainUntilConsumed: true)
            }
        }
    }

    private func waitingManifests() -> [(id: String, directory: URL, manifest: [String: Any])] {
        guard
            let root = sharesRoot,
            let entries = try? FileManager.default.contentsOfDirectory(
                at: root, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles])
        else { return [] }
        return entries.compactMap { directory in
            let manifestURL = directory.appendingPathComponent("manifest.json")
            guard
                let data = try? Data(contentsOf: manifestURL),
                let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                let id = manifest["id"] as? String,
                id == directory.lastPathComponent
            else { return nil }
            return (id, directory, manifest)
        }
        .sorted { ($0.manifest["receivedAt"] as? Double ?? 0) < ($1.manifest["receivedAt"] as? Double ?? 0) }
    }

    @objc func takePendingShares(_ call: CAPPluginCall) {
        queue.async { [weak self] in
            guard let self else { return }
            var shares: [[String: Any]] = []
            for (id, directory, manifest) in self.waitingManifests() where !self.delivered.contains(id) {
                var share = manifest
                let files = (manifest["files"] as? [[String: Any]] ?? []).compactMap { file -> [String: Any]? in
                    guard let name = file["name"] as? String, !name.contains("/") else { return nil }
                    var resolved = file
                    resolved["path"] = directory.appendingPathComponent(name).path
                    return resolved
                }
                share["files"] = files
                shares.append(share)
                self.delivered.insert(id)
            }
            call.resolve(["shares": shares])
        }
    }

    @objc func discardShare(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), UUID(uuidString: id) != nil, let root = sharesRoot else {
            call.reject("A share id is required")
            return
        }
        queue.async {
            try? FileManager.default.removeItem(at: root.appendingPathComponent(id.lowercased(), isDirectory: true))
            call.resolve()
        }
    }

    /// Replaces the donated agents. Donations are what the share sheet ranks
    /// its suggestions from, so agents that are gone are deleted first.
    @objc func setShareContacts(_ call: CAPPluginCall) {
        let contacts = (call.getArray("contacts") as? [[String: Any]] ?? []).compactMap {
            contact -> (id: String, name: String, icon: Data?)? in
            guard
                let id = contact["id"] as? String, !id.isEmpty,
                let name = (contact["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty
            else { return nil }
            return (id, name, Self.decodeDataURL(contact["icon"] as? String))
        }

        INInteraction.delete(with: Self.donationGroup) { _ in
            // Donate least-relevant first: the share sheet favours recent donations.
            let group = DispatchGroup()
            let counter = DispatchQueue(label: "ai.heyditto.assistant.share-contacts")
            var donated = 0
            for contact in contacts.prefix(8).reversed() {
                let image = contact.icon.map { INImage(imageData: $0) }
                let recipient = INPerson(
                    personHandle: INPersonHandle(value: contact.id, type: .unknown),
                    nameComponents: nil,
                    displayName: contact.name,
                    image: image,
                    contactIdentifier: nil,
                    customIdentifier: contact.id)
                let intent = INSendMessageIntent(
                    recipients: [recipient],
                    outgoingMessageType: .outgoingMessageText,
                    content: nil,
                    speakableGroupName: INSpeakableString(spokenPhrase: contact.name),
                    conversationIdentifier: contact.id,
                    serviceName: nil,
                    sender: nil,
                    attachments: nil)
                if let image { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
                let interaction = INInteraction(intent: intent, response: nil)
                interaction.direction = .outgoing
                interaction.groupIdentifier = Self.donationGroup
                group.enter()
                interaction.donate { error in
                    if error == nil { counter.sync { donated += 1 } }
                    group.leave()
                }
            }
            group.notify(queue: .main) {
                call.resolve(["published": counter.sync { donated }])
            }
        }
    }

    private static func decodeDataURL(_ value: String?) -> Data? {
        guard let value, value.hasPrefix("data:image/"), let comma = value.firstIndex(of: ",") else { return nil }
        return Data(base64Encoded: String(value[value.index(after: comma)...]))
    }

    private func pruneStaleShares() {
        guard
            let root = sharesRoot,
            let entries = try? FileManager.default.contentsOfDirectory(
                at: root, includingPropertiesForKeys: [.creationDateKey], options: [.skipsHiddenFiles])
        else { return }
        let cutoff = Date().addingTimeInterval(-Self.staleShareInterval)
        for entry in entries {
            let created = (try? entry.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
            if created < cutoff { try? FileManager.default.removeItem(at: entry) }
        }
    }
}
