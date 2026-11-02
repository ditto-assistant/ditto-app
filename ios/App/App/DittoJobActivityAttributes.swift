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
}
#endif
