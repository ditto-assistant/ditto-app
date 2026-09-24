import Foundation

#if canImport(ActivityKit)
import ActivityKit

@available(iOS 16.1, *)
struct DittoJobActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let status: String
        let title: String
        let detail: String
    }

    let jobID: String
    let userID: String
    let kgID: String
    // Local starts keep the display title when remote updates are redacted.
    // Push-to-start activities omit it, so older and remote attributes decode.
    let title: String?
}
#endif
