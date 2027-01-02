import Foundation

/// Turns the lines Claude Code prints with `--output-format stream-json` into what the Chat page shows (#862).
struct ClaudeStreamReader {
    /// Tools of Claude Code's own that act. None may be there: Gem Life starts it with `--tools ToolSearch`.
    private static let actingTools: Set<String> = [
        "Bash", "PowerShell", "Edit", "MultiEdit", "Write", "NotebookEdit", "WebFetch", "Task", "Agent",
    ]
    private static let maximumSources = 30
    private static let maximumPerLookup = 6

    private var calls: [String: (app: String, tool: String, name: String)] = [:]
    private var problem: String?
    private var saidWords = false
    private var sources: [ChatSource] = []
    /// Names of the items seen so far, so a change that only has an ID can say what it is about.
    private var names: [String: String] = [:]
    /// Changes the owner was asked about, by the call that makes them.
    private var changes: [String: (change: ChatChange, isAllowed: Bool)] = [:]
    private var appNames: Set<String> = []
    private var wasToldApps = false
    /// True when Gem Life offered its own tools (#873).
    private let hasWorkspace: Bool

    init(hasWorkspace: Bool = false) { self.hasWorkspace = hasWorkspace }

    private var ownApps: [ChatApp] { hasWorkspace ? [ChatApp(name: ChatWorkspace.app, canLook: true)] : [] }

    /// Whether a tool may run without a question about a change.
    private func isLookup(_ name: String) -> Bool {
        ClaudeLookups.allowedTools.contains(name) || hasWorkspace && name.hasPrefix(ClaudeLookups.workspacePrefix)
    }

    mutating func read(_ line: Data) throws -> [ChatAgentEvent] {
        guard let event = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let type = event["type"] as? String
        else { return [] }
        switch type {
        case "system": return event["subtype"] as? String == "init" ? try started(event) : []
        case "stream_event": return words(event["event"] as? [String: Any] ?? [:])
        case "assistant":
            problem = event["error"] as? String ?? problem
            return called(event)
        case "user": return try answered(event)
        case "control_response": return told(event)
        case "result":
            let end = ChatAgentEvent.finished(try finished(event))
            // Only now is it sure that the account has no apps, and not that they were still on their way.
            return wasToldApps && appNames.isEmpty ? [.apps(ownApps), end] : [end]
        default: return []
        }
    }

    /// Checks that it really started with no tools of its own and with asking on, before it can use anything.
    private mutating func started(_ event: [String: Any]) throws -> [ChatAgentEvent] {
        let tools = event["tools"] as? [String] ?? []
        guard ["default", "manual"].contains(event["permissionMode"] as? String), Self.actingTools.isDisjoint(with: tools) else {
            throw ChatAgentFailure.overstepped
        }
        // The account's own apps often arrive after this line, so `ClaudeCLIAgent` also asks for them.
        return found(tools.filter { $0.hasPrefix(ClaudeLookups.prefix) }.compactMap { ClaudeLookups.parts(of: $0)?.app }
            + Self.accountApps(event["mcp_servers"]))
    }

    /// The answer to `mcp_status`: every server as it is now.
    private mutating func told(_ event: [String: Any]) -> [ChatAgentEvent] {
        guard let servers = ((event["response"] as? [String: Any])?["response"] as? [String: Any])?["mcpServers"] else { return [] }
        wasToldApps = true
        return found(Self.accountApps(servers))
    }

    /// The apps of the owner's Claude account. Servers that plugins bring can't be used here, so they aren't listed.
    private static func accountApps(_ servers: Any?) -> [String] {
        (servers as? [[String: Any]] ?? []).compactMap { server in
            // A pending one is still connecting, and is there by the time it is needed.
            guard let name = server["name"] as? String, name.hasPrefix("claude.ai "),
                  ["connected", "pending"].contains(server["status"] as? String)
            else { return nil }
            return String(name.dropFirst("claude.ai ".count))
        }
    }

    private mutating func found(_ names: [String]) -> [ChatAgentEvent] {
        guard !appNames.isSuperset(of: names) else { return [] }
        appNames.formUnion(names)
        return [.apps(ownApps + appNames.sorted().map { ChatApp(name: $0, canLook: ClaudeLookups.canLook(in: $0)) })]
    }

    private mutating func words(_ event: [String: Any]) -> [ChatAgentEvent] {
        switch event["type"] as? String {
        case "message_start" where saidWords:
            saidWords = false
            return [.startedOver]
        case "content_block_delta":
            guard let delta = event["delta"] as? [String: Any], delta["type"] as? String == "text_delta",
                  let text = delta["text"] as? String, !text.isEmpty
            else { return [] }
            saidWords = true
            return [.words(text)]
        default: return []
        }
    }

    private static func content(_ event: [String: Any]) -> [[String: Any]] {
        (event["message"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
    }

    private mutating func called(_ event: [String: Any]) -> [ChatAgentEvent] {
        var events: [ChatAgentEvent] = []
        for block in Self.content(event) where block["type"] as? String == "tool_use" {
            guard let id = block["id"] as? String, let name = block["name"] as? String,
                  let (app, tool) = ClaudeLookups.parts(of: name)
            else { continue }
            calls[id] = (app, tool, name)
            if isLookup(name) { events.append(.looking(app)) }
        }
        return events
    }

    private mutating func answered(_ event: [String: Any]) throws -> [ChatAgentEvent] {
        var events: [ChatAgentEvent] = []
        for block in Self.content(event) where block["type"] as? String == "tool_result" {
            guard let id = block["tool_use_id"] as? String, let call = calls[id] else { continue }
            let isError = block["is_error"] as? Bool == true
            // Records the owner let it read are a source like any other.
            if let (change, isAllowed) = changes.removeValue(forKey: id), !(change.isLookup && isAllowed) {
                guard isAllowed || isError else { throw ChatAgentFailure.overstepped }
                let url = isError ? nil : call.name.hasPrefix(ClaudeLookups.workspacePrefix) ? Self.page(in: block["content"])?.address
                    : ClaudeSources.items(in: block["content"]).first?.url
                remember(block["content"])
                events.append(.source(ChatSource(
                    app: change.app, title: change.summary, url: url, opened: false,
                    change: !isAllowed ? .refused : isError ? .failed : .done
                )))
                continue
            }
            guard !isError else { continue }
            // Claude Code should have asked first. If it ever doesn't, the answer ends here.
            guard isLookup(call.name) else { throw ChatAgentFailure.overstepped }
            if call.name.hasPrefix(ClaudeLookups.workspacePrefix) {
                let source = Self.workspaceSource(call.tool, block["content"])
                // No limit here, so every table whose records were read is listed.
                if !sources.contains(source) {
                    sources.append(source)
                    events.append(.source(source))
                }
                continue
            }
            remember(block["content"])
            let opened = ClaudeLookups.opens(app: call.app, tool: call.tool)
            var found = ClaudeSources.items(in: block["content"]).prefix(opened ? 1 : Self.maximumPerLookup).map {
                ChatSource(app: call.app, title: $0.title, url: $0.url, opened: opened)
            }
            if found.isEmpty { found = [ChatSource(app: call.app, title: nil, url: nil, opened: opened)] }
            for source in found where sources.count < Self.maximumSources && !sources.contains(source) {
                sources.append(source)
                events.append(.source(source))
            }
        }
        return events
    }

    /// The page in an answer of Gem Life's own tools (#869), with its address inside the app.
    private static func page(in content: Any?) -> (title: String, address: String)? {
        for text in ClaudeSources.texts(in: content) {
            guard let answer = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
                  let title = answer["title"] as? String, let id = answer["pageID"] as? String, ChatWorkspace.isID(id)
            else { continue }
            return (title, ChatWorkspace.pageAddress + id)
        }
        return nil
    }

    /// Says whether the records were read or only the structure, and links to a page that was read.
    private static func workspaceSource(_ tool: String, _ content: Any?) -> ChatSource {
        let title = ClaudeSources.items(in: content).first?.title
        switch tool {
        case ChatWorkspace.listSpaces: return ChatSource(app: ChatWorkspace.app, title: "List of spaces", url: nil, opened: false)
        case ChatWorkspace.findPages: return ChatSource(app: ChatWorkspace.app, title: "List of pages", url: nil, opened: false)
        case ChatWorkspace.readPage:
            let page = page(in: content)
            return ChatSource(app: ChatWorkspace.app, title: page?.title ?? "Page", url: page?.address, opened: true)
        case ChatWorkspace.describeTable: return ChatSource(app: ChatWorkspace.app, title: "\(title ?? "Table"): fields and counts", url: nil, opened: false)
        case ChatWorkspace.readRecords: return ChatSource(app: ChatWorkspace.app, title: "\(title ?? "Table"): records", url: nil, opened: true)
        default: return ChatSource(app: ChatWorkspace.app, title: "List of tables", url: nil, opened: false)
        }
    }

    // MARK: Asking first

    /// A question from Claude Code: may it use this tool?
    struct Permission {
        let requestID: String
        let input: Any
        let callID: String
        /// What to ask the owner, or nil when `isAllowed` already says it.
        let change: ChatChange?
        let isAllowed: Bool
        /// A call of one of Gem Life's own tools. `ChatWorkspace` says if the owner must be asked.
        var workspaceCall: WorkspaceCall? = nil
        var refusal = "Gem Life doesn't allow this tool. Say what the owner can do instead."
    }

    /// One of Gem Life's own tools, and what it is given.
    struct WorkspaceCall {
        let tool: String
        let input: WorkspaceJSON
    }

    /// A message for the tool server that Gem Life itself is (#873).
    struct WorkspaceMessage {
        let requestID: String
        let method: String
        /// Nil when no answer is expected.
        let id: Any?
        let parameters: [String: Any]

        /// Set for a `tools/call`.
        var call: WorkspaceCall? {
            guard method == "tools/call", let tool = parameters["name"] as? String else { return nil }
            return WorkspaceCall(tool: tool, input: ClaudeStreamReader.values(parameters["arguments"] as? [String: Any] ?? [:]) ?? .null)
        }
    }

    private static func values(_ input: [String: Any]) -> WorkspaceJSON? {
        guard let data = try? JSONSerialization.data(withJSONObject: input) else { return nil }
        return try? JSONDecoder().decode(WorkspaceJSON.self, from: data)
    }

    /// The message on this line, or nil when it is something else.
    func workspaceMessage(_ line: Data) -> WorkspaceMessage? {
        guard hasWorkspace, let event = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
              event["type"] as? String == "control_request", let requestID = event["request_id"] as? String,
              let request = event["request"] as? [String: Any], request["subtype"] as? String == "mcp_message",
              request["server_name"] as? String == ClaudeLookups.workspaceServer, let message = request["message"] as? [String: Any]
        else { return nil }
        return WorkspaceMessage(
            requestID: requestID, method: message["method"] as? String ?? "", id: message["id"], parameters: message["params"] as? [String: Any] ?? [:]
        )
    }

    /// The question on this line, or nil when it is something else.
    func permission(_ line: Data) -> Permission? {
        guard let event = try? JSONSerialization.jsonObject(with: line) as? [String: Any], event["type"] as? String == "control_request",
              let requestID = event["request_id"] as? String
        else { return nil }
        let request = event["request"] as? [String: Any] ?? [:]
        let input = request["input"] as? [String: Any] ?? [:]
        if hasWorkspace, request["subtype"] as? String == "can_use_tool", let name = request["tool_name"] as? String,
           name.hasPrefix(ClaudeLookups.workspacePrefix), let callID = request["tool_use_id"] as? String, let values = Self.values(input) {
            return Permission(
                requestID: requestID, input: input, callID: callID, change: nil, isAllowed: true,
                workspaceCall: WorkspaceCall(tool: String(name.dropFirst(ClaudeLookups.workspacePrefix.count)), input: values)
            )
        }
        guard request["subtype"] as? String == "can_use_tool", let name = request["tool_name"] as? String,
              let callID = request["tool_use_id"] as? String, name.hasPrefix(ClaudeLookups.prefix),
              let (app, tool) = ClaudeLookups.parts(of: name), ClaudeLookups.canLook(in: app),
              let values = Self.values(input)
        else { return Permission(requestID: requestID, input: input, callID: "", change: nil, isAllowed: false) }
        if ClaudeLookups.allowedTools.contains(name) {
            return Permission(requestID: requestID, input: input, callID: callID, change: nil, isAllowed: true)
        }
        // A draft's ID says nothing about what would go out.
        if app == "Gmail", tool.contains("send"), input["draftId"] != nil {
            return Permission(
                requestID: requestID, input: input, callID: callID, change: nil, isAllowed: false,
                refusal: "The owner can't see what is in a draft. Ask again with the recipients, subject and whole text instead of the draft's ID."
            )
        }
        let action = ClaudeLookups.action(app: app, tool: tool)
        let subject = ChatChangeDetails.subject(of: values, names: names).map { ": \($0.prefix(140))" } ?? ""
        let change = ChatChange(
            id: requestID, app: app, action: action, summary: action + subject, details: ChatChangeDetails.list(values, names: names)
        )
        return Permission(requestID: requestID, input: input, callID: callID, change: change, isAllowed: false)
    }

    /// Keeps the owner's answer until the app has replied.
    mutating func answered(_ permission: Permission, _ change: ChatChange, isAllowed: Bool) {
        changes[permission.callID] = (change, isAllowed)
    }

    private mutating func remember(_ content: Any?) {
        names.merge(ClaudeSources.names(in: content)) { _, new in new }
    }

    private func finished(_ event: [String: Any]) throws -> String {
        let text = event["result"] as? String ?? ""
        let failed = event["is_error"] as? Bool == true || event["subtype"] as? String != "success"
        guard failed else { return text }
        throw Self.failure(code: problem, text: text)
    }

    static func failure(code: String?, text: String) -> ChatAgentFailure {
        let text = text.lowercased()
        switch code {
        case "authentication_failed", "oauth_org_not_allowed": return .signedOut
        case "rate_limit", "billing_error": return .limit
        default:
            if text.contains("/login") || text.contains("not logged in") { return .signedOut }
            if text.contains("limit reached") || text.contains("hit your") && text.contains("limit") { return .limit }
            return .stoppedWorking
        }
    }
}

/// The names and addresses in what a connected app sent back.
enum ClaudeSources {
    private static let titleKeys = ["title", "subject", "summary", "name"]
    private static let urlKeys = ["url", "webViewLink", "viewUrl", "htmlLink", "displayUrl"]
    private static let maximumTitle = 140

    static func texts(in content: Any?) -> [String] {
        (content as? String).map { [$0] } ?? (content as? [[String: Any]] ?? []).compactMap { $0["text"] as? String }
    }

    static func items(in content: Any?) -> [(title: String, url: String?)] {
        var found: [(title: String, url: String?)] = []
        for text in texts(in: content) {
            guard let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) else { continue }
            collect(json, depth: 0, into: &found)
        }
        return found
    }

    /// Names by `ChatChangeDetails.itemKey`, from everything that has both a name and an ID or address.
    static func names(in content: Any?) -> [String: String] {
        var found: [String: String] = [:]
        func collect(_ value: Any, _ depth: Int) {
            guard depth < 8, found.count < 1_000 else { return }
            if let list = value as? [Any] { return list.forEach { collect($0, depth + 1) } }
            guard let object = value as? [String: Any] else { return }
            if let title = titleKeys.lazy.compactMap({ object[$0] as? String }).first(where: { !$0.isEmpty }) {
                for key in ["id", "threadId", "messageId"] + urlKeys {
                    if let item = (object[key] as? String).flatMap(ChatChangeDetails.itemKey) { found[item] = String(title.prefix(maximumTitle)) }
                }
            }
            object.values.forEach { collect($0, depth + 1) }
        }
        for text in texts(in: content) {
            if let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) { collect(json, 0) }
        }
        return found
    }

    private static func collect(_ value: Any, depth: Int, into found: inout [(title: String, url: String?)]) {
        guard depth < 6, found.count < 50 else { return }
        if let list = value as? [Any] {
            for item in list { collect(item, depth: depth + 1, into: &found) }
        } else if let object = value as? [String: Any] {
            let title = titleKeys.lazy.compactMap { object[$0] as? String }
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
            let url = urlKeys.lazy.compactMap { object[$0] as? String }.first { $0.hasPrefix("https://") && URL(string: $0) != nil }
            // A bare name could be a person or a label. It counts only with an address, or as an email's or event's own title.
            if let title, url != nil || object["subject"] != nil || object["title"] != nil {
                let item = (title: String(title.prefix(maximumTitle)), url: url)
                if !found.contains(where: { $0.title == item.title && $0.url == item.url }) { found.append(item) }
                return
            }
            for key in object.keys.sorted() { collect(object[key] as Any, depth: depth + 1, into: &found) }
        }
    }
}
