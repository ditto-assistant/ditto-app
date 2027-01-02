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
    /// The task's title when the app started the activity. Attributes stay
    /// fixed for the activity's life, and a redacted remote update
    /// (backend#2833) sends the placeholder "Ditto task" as its title, so the
    /// widget shows this one instead. Optional: a push-to-start payload
    /// carries no title.
    let title: String?
}
#endif
