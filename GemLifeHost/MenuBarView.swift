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

    /// Not tied to the main actor, because AppKit may draw the image from another thread.
    nonisolated static func icon(badge: String?, spokenLabel: String) -> NSImage {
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

extension MenuBarSummary.Tone {
    /// The dashboard's own status colours (`--dash-bad`, `--dash-watch` and `--dash-ok` in
    /// `dashboard-cards.css`). White reads at 4.5:1 or more on each, on a light or dark panel.
    var fill: Color? {
        switch self {
        case .bad: Color(.sRGB, red: 0xA3 / 255, green: 0x3B / 255, blue: 0x4A / 255)
        case .watch: Color(.sRGB, red: 0x8A / 255, green: 0x65 / 255, blue: 0x26 / 255)
        case .ok: Color(.sRGB, red: 0x49 / 255, green: 0x6D / 255, blue: 0x25 / 255)
        case .neutral: nil
        }
    }
}

/// Finds the panel's window, so it can shrink with its content. macOS makes the window taller for a longer
/// dashboard but leaves it that tall for a shorter one, with empty bands above and below.
private struct PanelWindow: NSViewRepresentable {
    @MainActor final class Reference {
        weak var view: NSView?

        /// Keeps the top edge under the menu bar.
        func fit(height: CGFloat) {
            // After the layout pass that reported the height, so macOS has made its own change first.
            Task {
                guard let window = view?.window, height > 0, window.frame.height > height else { return }
                var frame = window.frame
                frame.origin.y = frame.maxY - height
                frame.size.height = height
                window.setFrame(frame, display: true)
            }
        }
    }

    let reference: Reference

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        reference.view = view
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {}
}

/// What needs the owner, one key number and what's next, with Log and Open dashboard (#677).
struct MenuBarPanel: View {
    @ObservedObject var model: MenuBarModel
    @Environment(\.dismiss) private var dismiss
    @State private var window = PanelWindow.Reference()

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
            header
            content
            actions
        }
        .padding(14)
        .frame(width: 300, alignment: .leading)
        .background(PanelWindow(reference: window))
        .onGeometryChange(for: CGFloat.self, of: \.size.height) { window.fit(height: $0) }
        .onAppear { model.refresh() }
    }

    /// Names the dashboard, so its numbers can't be taken for another one's. With several, the name is
    /// the picker that changes it.
    private var header: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Gem Life").font(.caption).foregroundStyle(Self.quiet).accessibilityAddTraits(.isHeader)
            if let summary = model.summary, summary.dashboards.count > 1 {
                Picker("Dashboard", selection: Binding(
                    get: { summary.dashboardID ?? "" },
                    set: { model.choose(dashboardID: $0) }
                )) {
                    if summary.dashboardID == nil { Text("Choose…").tag("") }
                    ForEach(summary.dashboards) { Text($0.title).tag($0.id) }
                }
                .labelsHidden()
            } else if let title = model.summary?.dashboardTitle {
                Text(title).font(.headline).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.summary?.state {
        case nil where model.isReading:
            note("Reading your dashboard…")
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
            VStack(alignment: .leading, spacing: 8) {
                if let needs = summary.needs { line("Needs you", "hand.raised.fill", needs.text, summary.status?.needs) }
                if let number = summary.number { line("Key number", "gauge.medium", number, summary.status?.number) }
                if let next = summary.next { line("Next", "calendar", next, summary.status?.next) }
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

    /// The status word stands beside its colour, so nothing is lost without the colour.
    private func line(_ name: String, _ icon: String, _ text: String, _ status: MenuBarSummary.Status?) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(status?.tone.fill == nil ? Color.primary : .white)
                .frame(width: 28, height: 28)
                .background(status?.tone.fill ?? Color.primary.opacity(0.1), in: RoundedRectangle(cornerRadius: 7))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(name)
                    if let status { Text("· \(status.word)").fontWeight(.semibold).foregroundStyle(Color.primary) }
                }
                .font(.caption)
                .foregroundStyle(Self.quiet)
                Text(text).fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func note(_ text: String) -> some View {
        Text(text).foregroundStyle(Self.quiet).fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var actions: some View {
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
