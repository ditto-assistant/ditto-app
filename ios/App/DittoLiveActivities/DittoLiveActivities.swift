import ActivityKit
import SwiftUI
import WidgetKit

@main
struct DittoLiveActivitiesBundle: WidgetBundle {
    var body: some Widget {
        DittoJobLiveActivity()
    }
}

struct DittoJobLiveActivity: Widget {
    private let islandBackground = Color(
        red: 0.115,
        green: 0.116,
        blue: 0.125
    )

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DittoJobActivityAttributes.self) { context in
            HStack(spacing: 12) {
                Image(systemName: symbol(for: context.state.status))
                    .font(.system(size: 18, weight: .semibold))
                    .frame(width: 28, height: 28)
                VStack(alignment: .leading, spacing: 3) {
                    Text(displayTitle(context.state, context.attributes))
                        .font(.headline)
                        .lineLimit(1)
                    Text(context.state.detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .activityBackgroundTint(islandBackground)
            .activitySystemActionForegroundColor(.white)
            .widgetURL(jobURL(context.attributes))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: symbol(for: context.state.status))
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(.white)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(statusLabel(context.state.status))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(displayTitle(context.state, context.attributes))
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                        Text(context.state.detail)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Image(systemName: symbol(for: context.state.status))
                    .foregroundStyle(.white)
            } compactTrailing: {
                Text(statusLabel(context.state.status))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.white)
            } minimal: {
                Image(systemName: symbol(for: context.state.status))
                    .foregroundStyle(.white)
            }
            .widgetURL(jobURL(context.attributes))
            .keylineTint(.white.opacity(0.7))
        }
    }

    /// The placeholder a remote update sends in place of the task's title once
    /// pushes are redacted (backend#2833), and the app's own fallback for an
    /// untitled task.
    private static let placeholderTitle = "Ditto task"

    /// A redacted update would otherwise overwrite the real title on the Lock
    /// Screen and in the Dynamic Island. The push cannot carry it, so fall back
    /// to the title the app put in the attributes when it started the activity.
    private func displayTitle(
        _ state: DittoJobActivityAttributes.ContentState,
        _ attributes: DittoJobActivityAttributes
    ) -> String {
        guard
            state.title == Self.placeholderTitle,
            let title = attributes.title, !title.isEmpty
        else {
            return state.title
        }
        return title
    }

    private func symbol(for status: String) -> String {
        switch status {
        case "completed":
            return "checkmark"
        case "failed":
            return "exclamationmark"
        case "awaiting_approval":
            return "hand.raised.fill"
        case "cancelled":
            return "xmark"
        default:
            return "sparkles"
        }
    }

    private func statusLabel(_ status: String) -> String {
        switch status {
        case "awaiting_approval":
            return "Review"
        case "pending":
            return "Starting"
        case "running":
            return "Working"
        case "completed":
            return "Done"
        case "failed":
            return "Failed"
        case "cancelled":
            return "Stopped"
        default:
            return "Live"
        }
    }

    private func jobURL(_ attributes: DittoJobActivityAttributes) -> URL? {
        var components = URLComponents(
            string: "https://assistant.heyditto.ai/agents"
        )
        components?.queryItems = [
            URLQueryItem(name: "job", value: attributes.jobID),
            URLQueryItem(name: "kg", value: attributes.kgID),
        ]
        return components?.url
    }
}
