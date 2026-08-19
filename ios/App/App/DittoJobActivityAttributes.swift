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
    let presentation: String?

    init(
        jobID: String,
        userID: String,
        kgID: String,
        presentation: String? = nil
    ) {
        self.jobID = jobID
        self.userID = userID
        self.kgID = kgID
        self.presentation = presentation
    }
}
#endif
