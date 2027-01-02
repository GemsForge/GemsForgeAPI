import Foundation

/// The connected-app tools Claude may use from Gem Life without asking (#862). Each one reads and none can send,
/// change or delete. For any other tool of these apps Claude waits for the owner's yes, each time (#864).
/// Tools of other apps are refused.
///
/// To let Claude use another app, add its reading tools here and nothing else.
enum ClaudeLookups {
    struct App: Sendable {
        let name: String
        /// Tools that list or search.
        let find: [String]
        /// Tools that read one item.
        let open: [String]
    }

    static let apps: [App] = [
        App(name: "Notion", find: ["notion-search", "notion-query-data-sources", "notion-get-users", "notion-get-teams", "notion-get-async-task"], open: ["notion-fetch", "notion-get-comments"]),
        App(name: "Gmail", find: ["search_threads", "list_labels"], open: ["get_thread", "get_message"]),
        App(name: "Google Calendar", find: ["list_calendars", "list_events", "search_events", "suggest_time"], open: ["get_event"]),
        App(name: "Google Drive", find: ["search_files", "list_recent_files"], open: ["get_file_metadata", "read_file_content"]),
        App(name: "Google Docs", find: [], open: ["read_doc"]),
        App(name: "Google Sheets", find: [], open: ["get_spreadsheet", "get_values"]),
    ]

    /// What the names of the apps connected in the owner's Claude account start with.
    static let prefix = "mcp__claude_ai_"

    /// Gem Life's own tools (#873). Claude Code passes each call on to the API that started it.
    static let workspaceServer = "gem_life_app"
    static let workspacePrefix = "mcp__\(workspaceServer)__"

    static func server(of app: String) -> String { prefix + app.replacingOccurrences(of: " ", with: "_") }

    /// The names Claude Code gives them, such as `mcp__claude_ai_Google_Calendar__list_events`.
    static let allowedTools: [String] = apps.flatMap { app in
        (app.find + app.open).map { "\(server(of: app.name))__\($0)" }
    }

    /// The app and tool in a connected app's tool name, or nil for one of Claude Code's own tools.
    static func parts(of toolName: String) -> (app: String, tool: String)? {
        guard toolName.hasPrefix("mcp__") else { return nil }
        let rest = toolName.dropFirst(5)
        guard let split = rest.range(of: "__") else { return nil }
        var app = String(rest[..<split.lowerBound])
        if app == workspaceServer { return (ChatWorkspace.app, String(rest[split.upperBound...])) }
        if app.hasPrefix("claude_ai_") { app.removeFirst("claude_ai_".count) }
        return (app.replacingOccurrences(of: "_", with: " "), String(rest[split.upperBound...]))
    }

    static func opens(app: String, tool: String) -> Bool {
        apps.contains { $0.name == app && $0.open.contains(tool) }
    }

    /// What a tool does, such as `Create pages` for `notion-create-pages`.
    static func action(app: String, tool: String) -> String {
        let prefix = app.lowercased() + "-"
        return ChatChangeDetails.words(tool.hasPrefix(prefix) ? String(tool.dropFirst(prefix.count)) : tool)
    }

    static func canLook(in app: String) -> Bool {
        apps.contains { $0.name == app }
    }
}
