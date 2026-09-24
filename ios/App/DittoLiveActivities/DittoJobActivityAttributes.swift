import ActivityKit
import Foundation

struct DittoJobActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let status: String
        let title: String
        let detail: String
    }

    let jobID: String
    let userID: String
    let kgID: String
    let title: String?
}
