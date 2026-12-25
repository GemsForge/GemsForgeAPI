import SwiftUI

/// The menu bar icon, with how many things need the owner.
///
/// Drawn as one image because the menu bar reads VoiceOver's words from its image alone: with the count
/// as text beside it, VoiceOver says only the number.
struct MenuBarLabel: View {
    @ObservedObject var model: MenuBarModel

    var body: some View {
        Image(nsImage: Self.icon(
            badge: model.summary?.badge,
            spokenLabel: model.summary?.spokenLabel ?? "Gem Life"
        ))
    }

    static func icon(badge: String?, spokenLabel: String) -> NSImage {
        let font = NSFont.menuBarFont(ofSize: 0)
        let symbol = NSImage(systemSymbolName: "diamond.fill", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: font.pointSize, weight: .regular)) ?? NSImage()
        let text = NSAttributedString(string: badge ?? "", attributes: [.font: font])
        let gap: CGFloat = badge == nil ? 0 : 4
        let size = NSSize(
            width: ceil(symbol.size.width + gap + text.size().width),
            height: ceil(max(symbol.size.height, text.size().height))
        )
        let icon = NSImage(size: size, flipped: false) { bounds in
            symbol.draw(at: NSPoint(x: 0, y: (bounds.height - symbol.size.height) / 2), from: .zero, operation: .sourceOver, fraction: 1)
            text.draw(at: NSPoint(x: symbol.size.width + gap, y: (bounds.height - text.size().height) / 2))
            return true
        }
        // The menu bar colours it for a light or dark background.
        icon.isTemplate = true
        icon.accessibilityDescription = spokenLabel
        return icon
    }
}

/// What needs the owner, one key number and what's next, with Log and Open dashboard (#677).
struct MenuBarPanel: View {
    @ObservedObject var model: MenuBarModel
    @Environment(\.dismiss) private var dismiss

    /// AM and PM, as on the dashboard's cards, whatever the Mac's own clock shows.
    private static let clock = Date.VerbatimFormatStyle(
        format: "\(hour: .defaultDigits(clock: .twelveHour, hourCycle: .oneBased)):\(minute: .twoDigits) \(dayPeriod: .standard(.abbreviated))",
        locale: Locale(identifier: "en_US"),
        timeZone: .autoupdatingCurrent,
        calendar: .autoupdatingCurrent
    )
    /// The system's secondary grey is too faint for small text on a white panel.
    private static let quiet = Color.primary.opacity(0.75)

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Gem Life")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            content
            actions
        }
        .padding(14)
        .frame(width: 300, alignment: .leading)
        .onAppear { model.refresh() }
    }

    @ViewBuilder private var content: some View {
        switch model.summary?.state {
        case nil, .closed:
            note("Sign in to Gem Life to see your summary.")
        case .some(.none):
            note("Set a page's layout to Dashboard to see it here.")
        case .choose:
            note("Choose the dashboard to show here.")
        case .ready, .failed:
            if let summary = model.summary { numbers(summary) }
        }
    }

    @ViewBuilder private func numbers(_ summary: MenuBarSummary) -> some View {
        if summary.hasNumbers {
            VStack(alignment: .leading, spacing: 6) {
                if let needs = summary.needs { line("Needs you", "hand.raised", needs.text) }
                if let number = summary.number { line("Key number", "gauge.medium", number) }
                if let next = summary.next { line("Next", "calendar", next) }
            }
        } else if summary.state == .ready {
            note("Add a Needs you, Meter or Day timeline card to this dashboard.")
        }
        if summary.state == .failed {
            Label("Couldn't refresh: \(summary.message ?? "no answer.")", systemImage: "exclamationmark.triangle")
                .font(.caption)
                .fixedSize(horizontal: false, vertical: true)
        }
        if summary.hasNumbers, let updatedAt = model.updatedAt {
            Text("Updated \(updatedAt.formatted(Self.clock))")
                .font(.caption)
                .foregroundStyle(Self.quiet)
        }
    }

    private func line(_ name: String, _ icon: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon).frame(width: 16).foregroundStyle(Self.quiet).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(name).font(.caption).foregroundStyle(Self.quiet)
                Text(text).fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func note(_ text: String) -> some View {
        Text(text).foregroundStyle(Self.quiet).fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var actions: some View {
        if let summary = model.summary, summary.dashboards.count > 1 {
            Picker("Dashboard", selection: Binding(
                get: { summary.dashboardID ?? "" },
                set: { model.choose(dashboardID: $0) }
            )) {
                if summary.dashboardID == nil { Text("Choose…").tag("") }
                ForEach(summary.dashboards) { Text($0.title).tag($0.id) }
            }
        }
        HStack {
            if let summary = model.summary, !summary.tables.isEmpty {
                Menu("Log") {
                    ForEach(summary.tables) { table in
                        Button(table.title) {
                            model.log(to: table.id)
                            dismiss()
                        }
                    }
                }
                .fixedSize()
                .accessibilityHint("Adds a record to the table you choose")
            }
            Button(model.summary?.dashboardID == nil ? "Open Gem Life" : "Open dashboard") {
                model.openDashboard()
                dismiss()
            }
        }
    }
}
