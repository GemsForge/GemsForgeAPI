import Fluent
import Foundation
import XCTest
@testable import GemsForgeAPI

/// Claude Code is replaced by a small script, so nothing here signs in or leaves the computer (#862).
final class ClaudeCLIAgentTests: XCTestCase {
    private static func json(_ value: [String: Any]) throws -> Data { try JSONSerialization.data(withJSONObject: value) }

    private static func started(tools: [String] = ["ToolSearch", "mcp__claude_ai_Notion__notion-search"], mode: String = "default") throws -> Data {
        try json([
            "type": "system", "subtype": "init", "tools": tools, "permissionMode": mode,
            "mcp_servers": [
                ["name": "claude.ai Gmail", "status": "connected"], ["name": "claude.ai Google Drive", "status": "pending"],
                ["name": "claude.ai Canva", "status": "needs-auth"], ["name": "plugin:shop:shopify", "status": "connected"],
            ],
        ])
    }

    private static func call(_ tool: String) throws -> Data {
        try json(["type": "assistant", "message": ["content": [["type": "tool_use", "id": "t1", "name": tool, "input": [:]]]]])
    }

    private static func answer(_ text: String, isError: Bool = false) throws -> Data {
        try json(["type": "user", "message": ["content": [
            ["type": "tool_result", "tool_use_id": "t1", "is_error": isError, "content": [["type": "text", "text": text]]],
        ]]])
    }

    private static func delta(_ text: String) throws -> Data {
        try json(["type": "stream_event", "event": ["type": "content_block_delta", "delta": ["type": "text_delta", "text": text]]])
    }

    // MARK: Reading the stream

    func testReadsAppsLookupsSourcesAndWords() throws {
        var reader = ClaudeStreamReader()
        XCTAssertEqual(try reader.read(Self.started()), [.apps([ChatApp(name: "Gmail", canLook: true), ChatApp(name: "Google Drive", canLook: true), ChatApp(name: "Notion", canLook: true)])])
        XCTAssertEqual(try reader.read(Self.delta("Looking.")), [.words("Looking.")])
        XCTAssertEqual(try reader.read(Self.call("mcp__claude_ai_Notion__notion-search")), [.looking("Notion")])
        let found = #"{"results":[{"id":"1","title":"Garden plan","url":"https://example.com/1"},{"title":"Unsafe","url":"javascript:alert(1)"}]}"#
        XCTAssertEqual(try reader.read(Self.answer(found)), [
            .source(ChatSource(app: "Notion", title: "Garden plan", url: "https://example.com/1", opened: false)),
            .source(ChatSource(app: "Notion", title: "Unsafe", url: nil, opened: false)),
        ])
        XCTAssertEqual(try reader.read(Self.json(["type": "stream_event", "event": ["type": "message_start"]])), [.startedOver])
        XCTAssertEqual(try reader.read(Self.json(["type": "result", "subtype": "success", "is_error": false, "result": "In May."])), [.finished("In May.")])
        XCTAssertEqual(try reader.read(Data("not json".utf8)), [])
    }

    private static func status(_ servers: [[String: Any]]) throws -> Data {
        try json(["type": "control_response", "response": ["subtype": "success", "request_id": "apps-0", "response": ["mcpServers": servers]]])
    }

    /// The real program starts without the account's apps and has them a few seconds later.
    func testListsAppsThatArriveAfterTheStart() throws {
        var reader = ClaudeStreamReader()
        let start = try Self.json([
            "type": "system", "subtype": "init", "tools": ["ToolSearch"], "permissionMode": "default",
            "mcp_servers": [["name": "plugin:shop:shopify", "status": "connected"]],
        ])
        XCTAssertEqual(try reader.read(start), [])
        XCTAssertEqual(try reader.read(Self.status([["name": "plugin:shop:shopify", "status": "connected"]])), [])
        let gmail: [String: Any] = ["name": "claude.ai Gmail", "status": "pending"]
        XCTAssertEqual(try reader.read(Self.status([gmail])), [.apps([ChatApp(name: "Gmail", canLook: true)])])
        XCTAssertEqual(try reader.read(Self.status([gmail])), [])
        XCTAssertEqual(try reader.read(Self.status([gmail, ["name": "claude.ai Canva", "status": "connected"]])), [
            .apps([ChatApp(name: "Canva", canLook: false), ChatApp(name: "Gmail", canLook: true)]),
        ])
    }

    func testSaysThereAreNoAppsOnlyAtTheEnd() throws {
        var reader = ClaudeStreamReader()
        XCTAssertEqual(try reader.read(Self.status([])), [])
        let end = try Self.json(["type": "result", "subtype": "success", "is_error": false, "result": "Hello."])
        XCTAssertEqual(try reader.read(end), [.apps([]), .finished("Hello.")])
    }

    func testARefusedLookupIsNotASourceAndAnUnlistedOneThatWorkedEndsTheAnswer() throws {
        var reader = ClaudeStreamReader()
        XCTAssertEqual(try reader.read(Self.call("mcp__claude_ai_Gmail__send_message")), [])
        XCTAssertEqual(try reader.read(Self.answer("Not allowed", isError: true)), [])
        XCTAssertThrowsError(try reader.read(Self.answer("Sent"))) { XCTAssertEqual($0 as? ChatAgentFailure, .overstepped) }
    }

    func testEndsWhenItDidNotStartReadOnly() throws {
        var reader = ClaudeStreamReader()
        XCTAssertThrowsError(try reader.read(Self.started(tools: ["ToolSearch", "Bash"])))
        XCTAssertThrowsError(try reader.read(Self.started(mode: "bypassPermissions")))
    }

    func testTheListHoldsOnlyToolsThatRead() {
        XCTAssertTrue(ClaudeLookups.allowedTools.contains("mcp__claude_ai_Google_Calendar__list_events"))
        let acting = ["create", "update", "delete", "send", "reply", "forward", "draft", "trash", "move", "share", "append", "insert", "label_", "respond"]
        for tool in ClaudeLookups.apps.flatMap({ $0.find + $0.open }) {
            XCTAssertFalse(acting.contains { tool.contains($0) }, tool)
        }
    }

    func testSaysWhyItFailed() {
        XCTAssertEqual(ClaudeStreamReader.failure(code: "authentication_failed", text: ""), .signedOut)
        XCTAssertEqual(ClaudeStreamReader.failure(code: nil, text: "Not logged in · Please run /login"), .signedOut)
        XCTAssertEqual(ClaudeStreamReader.failure(code: "rate_limit", text: ""), .limit)
        XCTAssertEqual(ClaudeStreamReader.failure(code: nil, text: "You've hit your session limit"), .limit)
        XCTAssertEqual(ClaudeStreamReader.failure(code: nil, text: "Overloaded"), .stoppedWorking)
    }

    // MARK: Running the program

    private static func withProgram(_ script: String, _ body: (String, URL) async throws -> Void) async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeAPI-Chat-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let program = folder.appendingPathComponent("claude")
        try Data("#!/bin/sh\nHERE=$(dirname \"$0\")\n\(script)\n".utf8).write(to: program)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: program.path)
        try await body(program.path, folder)
    }

    func testHandsOverTheQuestionReadOnlyAndKeepsSecretsBack() async throws {
        setenv("LOCAL_AUTH_PASSWORD", "made-up", 1)
        setenv("ANTHROPIC_API_KEY", "made-up", 1)
        defer {
            unsetenv("LOCAL_AUTH_PASSWORD")
            unsetenv("ANTHROPIC_API_KEY")
        }
        let line = String(decoding: try Self.started(), as: UTF8.self)
        let script = """
            head -n 1 > "$HERE/question"; printf '%s\\n' "$@" > "$HERE/arguments"; env > "$HERE/environment"
            echo '\(line)'
            echo '{"type":"result","subtype":"success","is_error":false,"result":"In May."}'
            """
        try await Self.withProgram(script) { program, folder in
            let events = try await events(ClaudeCLIAgent(program: { program }), "When do I plant \"beans\"?")
            XCTAssertEqual(events.last, .finished("In May."))
            func read(_ name: String) throws -> String { try String(contentsOf: folder.appendingPathComponent(name), encoding: .utf8) }
            XCTAssertTrue(try read("question").contains(#""content":"When do I plant \"beans\"?""#))
            let arguments = try read("arguments")
            for needed in ["--no-session-persistence", "--permission-mode\ndefault", "--permission-prompt-tool\nstdio", "--tools\nToolSearch", #""disableAllHooks":true"#, #""ask":["mcp__*""#] {
                XCTAssertTrue(arguments.contains(needed), needed)
            }
            XCTAssertFalse(arguments.contains("beans"))
            let environment = try read("environment")
            XCTAssertFalse(environment.contains("made-up"))
            XCTAssertTrue(environment.contains("HOME="))
        }
    }

    func testFilesGoInsideTheQuestion() async throws {
        let script = """
            head -n 1 > "$HERE/question"
            echo '\(String(decoding: try Self.started(), as: UTF8.self))'
            echo '{"type":"result","subtype":"success","is_error":false,"result":"A bean."}'
            """
        let prompt = ChatPrompt("What is this?", files: [
            .init(name: "bean.png", type: "image/png", data: Data("png".utf8), isNew: true),
            .init(name: "plan.pdf", type: "application/pdf", data: Data("pdf".utf8), isNew: false),
        ])
        try await Self.withProgram(script) { program, folder in
            _ = try await events(ClaudeCLIAgent(program: { program }), prompt)
            let line = try JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("question"))) as? [String: Any]
            let content = try XCTUnwrap((line?["message"] as? [String: Any])?["content"] as? [[String: Any]])
            XCTAssertEqual(content.map { $0["type"] as? String }, ["text", "image", "text", "document", "text"])
            XCTAssertEqual(content.compactMap { $0["text"] as? String }, [
                "Attached to this question: bean.png", "Attached earlier in this conversation: plan.pdf", "What is this?",
            ])
            XCTAssertEqual(content[1]["source"] as? [String: String], ["type": "base64", "media_type": "image/png", "data": "cG5n"])
            XCTAssertEqual(content[3]["source"] as? [String: String], ["type": "base64", "media_type": "application/pdf", "data": "cGRm"])
        }
    }

    private static func question(_ tool: String, _ input: [String: Any], call: String = "t1") throws -> Data {
        try json([
            "type": "control_request", "request_id": "r-\(tool)",
            "request": ["subtype": "can_use_tool", "tool_name": tool, "tool_use_id": call, "input": input],
        ])
    }

    func testAsksTheOwnerOnlyAboutChangesInAppsItMayUse() throws {
        let reader = ClaudeStreamReader()
        let lookup = try XCTUnwrap(reader.permission(Self.question("mcp__claude_ai_Notion__notion-search", ["query": "beans"])))
        XCTAssertTrue(lookup.isAllowed)
        XCTAssertNil(lookup.change)
        let event = try XCTUnwrap(reader.permission(Self.question("mcp__claude_ai_Google_Calendar__create_event", [
            "summary": "Sow beans", "startTime": "2031-05-12T09:00:00", "allDay": false, "description": "By the fence\nBring water",
            "attendees": [["email": "sam@example.com"]], "overrideReminders": [Any](),
        ])))
        XCTAssertFalse(event.isAllowed)
        XCTAssertEqual(event.change?.action, "Create event")
        XCTAssertEqual(event.change?.details, [
            .init(label: "Summary", value: "Sow beans"), .init(label: "Start time", value: "2031-05-12T09:00:00"), .init(label: "All day", value: "No"),
            .init(label: "Attendees › Email", value: "sam@example.com"), .init(label: "Override reminders", value: "None"),
            .init(label: "Description", value: "By the fence\nBring water"),
        ])
        // No yes can be given to these, so the owner isn't asked.
        for tool in ["Bash", "mcp__shop__refund", "mcp__claude_ai_Canva__create-design"] {
            let refused = try XCTUnwrap(reader.permission(Self.question(tool, [:])))
            XCTAssertNil(refused.change, tool)
            XCTAssertFalse(refused.isAllowed, tool)
        }
        XCTAssertNil(try reader.permission(Self.question("mcp__claude_ai_Gmail__send_message", ["draftId": "r-1"]))?.change)
        XCTAssertNotNil(try reader.permission(Self.question("mcp__claude_ai_Gmail__send_message", ["to": ["sam@example.com"]]))?.change)
    }

    func testNamesAnItemThatOnlyHasAnID() throws {
        var reader = ClaudeStreamReader()
        _ = try reader.read(Self.call("mcp__claude_ai_Notion__notion-search"))
        _ = try reader.read(Self.answer(#"{"results":[{"title":"Garden plan","url":"https://www.notion.so/Garden-plan-1234567890abcdef1234567890abcdef?v=1"}]}"#))
        let page = "12345678-90ab-cdef-1234-567890abcdef"
        let asked = try XCTUnwrap(reader.permission(Self.question("mcp__claude_ai_Notion__notion-update-page", ["page_id": page, "command": "insert_content"], call: "t2")))
        XCTAssertEqual(asked.change?.details, [.init(label: "Command", value: "insert_content"), .init(label: "Page ID", value: "Garden plan (\(page))")])
        XCTAssertEqual(asked.change?.summary, "Update page: Garden plan")
    }

    func testPassesOnTheOwnersAnswerAndWaitsWithoutRunningOutOfTime() async throws {
        let tool = "mcp__claude_ai_Notion__notion-create-pages"
        func line(_ data: Data) -> String { String(decoding: data, as: UTF8.self) }
        let input: [String: Any] = ["pages": [["properties": ["title": "Bean diary"]]]]
        let script = """
            read -r QUESTION
            echo '\(line(try Self.call(tool)))'
            echo '\(line(try Self.question(tool, input)))'
            # As in the real program, other questions may come in before the answer.
            while read -r A; do case "$A" in *mcp_status*) ;; *) break;; esac; done; echo "$A" > "$HERE/answer"
            case "$A" in *'"allow"'*) echo '\(line(try Self.answer(#"{"pages":[{"title":"Bean diary","url":"https://www.notion.so/b"}]}"#)))';;
            *) echo '\(line(try Self.answer("no", isError: true)))';; esac
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Ready."}'
            """
        for isAllowed in [true, false] {
            try await Self.withProgram(script) { program, folder in
                var agent = ClaudeCLIAgent(program: { program })
                agent.timeLimit = .seconds(2)
                agent.appQuestions = [.milliseconds(300)]
                let found = try await events(agent, "Hello") { change in
                    XCTAssertEqual(change.details, [.init(label: "Pages › Properties › Title", value: "Bean diary")])
                    if isAllowed { try? await Task.sleep(for: .seconds(2.5)) }
                    return isAllowed
                }
                XCTAssertEqual(found, [
                    .source(ChatSource(
                        app: "Notion", title: "Create pages: Bean diary", url: isAllowed ? "https://www.notion.so/b" : nil, opened: false,
                        change: isAllowed ? .done : .refused
                    )),
                    .finished("Ready."),
                ])
                let reply = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("answer"))) as? [String: Any])
                let answer = try XCTUnwrap((reply["response"] as? [String: Any])?["response"] as? [String: Any])
                XCTAssertEqual(answer["behavior"] as? String, isAllowed ? "allow" : "deny")
                if isAllowed { XCTAssertEqual(answer["updatedInput"] as? NSDictionary, input as NSDictionary) }
            }
        }
    }

    /// Claude Code passes calls of Gem Life's own tools back to Gem Life, which asks the owner before it gives records (#873).
    func testAnswersForItsOwnTablesAndAsksBeforeRecords() async throws {
        func line(_ value: [String: Any]) throws -> String { String(decoding: try Self.json(value), as: UTF8.self) }
        func message(_ id: Int, _ method: String, _ parameters: [String: Any] = [:]) throws -> String {
            try line(["type": "control_request", "request_id": "m\(id)", "request": [
                "subtype": "mcp_message", "server_name": "gem_life_app", "message": ["jsonrpc": "2.0", "id": id, "method": method, "params": parameters],
            ]])
        }
        let tool = "mcp__gem_life_app__read_records"
        let input = ["table": "SeedBox"]
        // Reads on until the answer to the question with this name.
        let script = """
            read -r QUESTION; printf '%s\\n' "$@" > "$HERE/arguments"
            wait_for() { while read -r A; do case "$A" in *'"'"$1"'"'*) echo "$A" >> "$HERE/answers"; break;; esac; done; }
            echo '\(try message(1, "initialize", ["protocolVersion": "2025-11-25"]))'; wait_for m1
            echo '\(try message(2, "tools/list"))'; wait_for m2
            echo '\(String(decoding: try Self.started(tools: ["ToolSearch", tool]), as: UTF8.self))'
            echo '\(String(decoding: try Self.call(tool), as: UTF8.self))'
            echo '\(String(decoding: try Self.question(tool, input), as: UTF8.self))'; wait_for 'r-\(tool)'
            echo '\(try message(3, "tools/call", ["name": "read_records", "arguments": input]))'; wait_for m3
            case "$A" in *'"isError":false'*) echo '\(String(decoding: try Self.answer(#"{"title":"Seed Box","records":[{"title":"Bean"}]}"#), as: UTF8.self))';;
            *) echo '\(String(decoding: try Self.answer("no", isError: true), as: UTF8.self))';; esac
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Ready."}'
            """
        try await ChatWorkspaceTests.withTables { app, _ in
            for isAllowed in [true, false] {
                try await Self.withProgram(script) { program, folder in
                    let agent = ClaudeCLIAgent(program: { program })
                    let found = try await events(agent, "Audit my tables", workspace: ChatWorkspace(database: app.db, hubID: "hub-a")) { change in
                        XCTAssertEqual(change.summary, "Read records: Seed Box")
                        return isAllowed
                    }
                    XCTAssertEqual(found.first, .apps([
                        ChatApp(name: "Gem Life", canLook: true), ChatApp(name: "Gmail", canLook: true), ChatApp(name: "Google Drive", canLook: true),
                    ]))
                    XCTAssertEqual(Array(found.dropFirst()), [
                        .looking("Gem Life"),
                        .source(isAllowed
                            ? ChatSource(app: "Gem Life", title: "Seed Box: records", url: nil, opened: true)
                            : ChatSource(app: "Gem Life", title: "Read records: Seed Box", url: nil, opened: false, change: .refused)),
                        .finished("Ready."),
                    ])
                    let answers = try String(contentsOf: folder.appendingPathComponent("answers"), encoding: .utf8)
                    for tool in ChatWorkspace.tools { XCTAssertTrue(answers.contains(#""name":"\#(tool.name)""#), tool.name) }
                    // Without a yes it gives nothing, also when Claude Code calls the tool anyway.
                    XCTAssertEqual(answers.contains("Pea"), isAllowed)
                    let arguments = try String(contentsOf: folder.appendingPathComponent("arguments"), encoding: .utf8)
                    XCTAssertTrue(arguments.contains(#"{"gem_life_app":{"type":"sdk""#))
                }
            }
        }
    }

    /// A page Claude reads is a source with a link, and a page it adds waits for the owner's yes (#869).
    func testReadsAPageAndAddsOneOnlyAfterAYes() async throws {
        @Sendable func line(_ data: Data) -> String { String(decoding: data, as: UTF8.self) }
        @Sendable func calling(_ id: String, _ tool: String) throws -> Data {
            try Self.json(["type": "assistant", "message": ["content": [["type": "tool_use", "id": id, "name": "mcp__gem_life_app__\(tool)", "input": [:]]]]])
        }
        @Sendable func message(_ id: Int, _ tool: String, _ input: [String: Any]) throws -> Data {
            try Self.json(["type": "control_request", "request_id": "m\(id)", "request": [
                "subtype": "mcp_message", "server_name": "gem_life_app",
                "message": ["jsonrpc": "2.0", "id": id, "method": "tools/call", "params": ["name": tool, "arguments": input]],
            ]])
        }
        @Sendable func result(_ id: String, _ text: String, isError: Bool = false) throws -> Data {
            try Self.json(["type": "user", "message": ["content": [["type": "tool_result", "tool_use_id": id, "is_error": isError, "content": [["type": "text", "text": text]]]]]])
        }
        try await ChatWorkspacePagesTests.withGarden { garden in
            let page = ["page_id": garden.pageID]
            let diary = ["title": "Bean diary", "markdown": "Week one", "space_id": garden.spaceID]
            let script = """
                read -r QUESTION
                wait_for() { while read -r A; do case "$A" in *'"'"$1"'"'*) echo "$A" >> "$HERE/answers"; break;; esac; done; }
                echo '\(line(try calling("t1", "read_page")))'
                echo '\(line(try Self.question("mcp__gem_life_app__read_page", page)))'; wait_for r-mcp__gem_life_app__read_page
                echo '\(line(try message(1, "read_page", page)))'; wait_for m1
                echo '\(line(try result("t1", "{\"title\":\"Planting plan\",\"pageID\":\"\(garden.pageID)\"}")))'
                echo '\(line(try calling("t2", "create_page")))'
                echo '\(line(try Self.question("mcp__gem_life_app__create_page", diary, call: "t2")))'; wait_for r-mcp__gem_life_app__create_page
                echo '\(line(try message(2, "create_page", diary)))'; wait_for m2
                case "$A" in *'"isError":false'*) echo '\(line(try result("t2", "{\"title\":\"Bean diary\",\"pageID\":\"made-1\"}")))';;
                *) echo '\(line(try result("t2", "no", isError: true)))';; esac
                echo '{"type":"result","subtype":"success","is_error":false,"result":"Ready."}'
                """
            for isAllowed in [false, true] {
                try await Self.withProgram(script) { program, folder in
                    let workspace = ChatWorkspace(database: garden.app.db, hubID: "hub-a")
                    let found = try await events(ClaudeCLIAgent(program: { program }), "Start a diary", workspace: workspace) { change in
                        XCTAssertEqual(change.details.map(\.value), ["Bean diary", "Garden", "Week one"])
                        return isAllowed
                    }
                    XCTAssertEqual(found.filter { if case .source = $0 { true } else { false } }, [
                        .source(ChatSource(app: "Gem Life", title: "Planting plan", url: "/p/\(garden.pageID)", opened: true)),
                        .source(ChatSource(
                            app: "Gem Life", title: "Create page: Bean diary", url: isAllowed ? "/p/made-1" : nil, opened: false, change: isAllowed ? .done : .refused
                        )),
                    ])
                    let answers = try String(contentsOf: folder.appendingPathComponent("answers"), encoding: .utf8)
                    XCTAssertTrue(answers.contains("Beans by **the fence**"))
                    // Claude Code calls the tool here also after a no. Nothing is added then.
                    let made = try await Page.query(on: garden.app.db).filter(\.$title == "Bean diary").count()
                    XCTAssertEqual(made, isAllowed ? 1 : 0)
                }
            }
        }
    }

    func testAsksWhichAppsAreConnected() async throws {
        let status = String(decoding: try Self.status([["name": "claude.ai Notion", "status": "connected"]]), as: UTF8.self)
        let script = """
            read -r QUESTION; read -r ASKED
            case "$ASKED" in *mcp_status*) echo '\(status)';; esac
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello."}'
            """
        try await Self.withProgram(script) { program, _ in
            var agent = ClaudeCLIAgent(program: { program })
            agent.appQuestions = [.milliseconds(20)]
            let events = try await events(agent, "Hello")
            XCTAssertEqual(events, [.apps([ChatApp(name: "Notion", canLook: true)]), .finished("Hello.")])
        }
    }

    func testSaysWhetherItIsReady() async throws {
        let missing = await ClaudeCLIAgent(program: { nil }).state()
        XCTAssertEqual(missing, .missing)
        try await Self.withProgram(#"echo '{"loggedIn": false}'; exit 1"#) { program, _ in
            let state = await ClaudeCLIAgent(program: { program }).state()
            XCTAssertEqual(state, .signedOut)
        }
        try await Self.withProgram("echo '{'; echo '\"loggedIn\": true }'") { program, _ in
            let state = await ClaudeCLIAgent(program: { program }).state()
            XCTAssertEqual(state, .ready)
        }
    }

    func testEndsAProgramThatTakesTooLongOrQuits() async throws {
        try await Self.withProgram("exec sleep 30") { program, _ in
            var agent = ClaudeCLIAgent(program: { program })
            agent.timeLimit = .milliseconds(200)
            do {
                _ = try await events(agent, "Hello")
                XCTFail("It should have been stopped.")
            } catch { XCTAssertEqual(error as? ChatAgentFailure, .tookTooLong) }
        }
        try await Self.withProgram("exit 3") { program, _ in
            do {
                _ = try await events(ClaudeCLIAgent(program: { program }), ChatPrompt(String(repeating: "long ", count: 40_000)))
                XCTFail("It should have failed.")
            } catch { XCTAssertEqual(error as? ChatAgentFailure, .stoppedWorking) }
        }
    }

    func testStopsTheProgramWhenTheAnswerIsNoLongerRead() async throws {
        try await Self.withProgram(#"echo $$ > "$HERE/pid"; exec sleep 30"#) { program, folder in
            let reading = Task { try await events(ClaudeCLIAgent(program: { program }), "Hello") }
            let pidFile = folder.appendingPathComponent("pid")
            var pid: pid_t?
            for _ in 0..<200 where pid == nil {
                try await Task.sleep(for: .milliseconds(20))
                pid = (try? String(contentsOf: pidFile, encoding: .utf8)).flatMap { pid_t($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
            }
            let started = try XCTUnwrap(pid)
            reading.cancel()
            _ = try? await reading.value
            for _ in 0..<200 where kill(started, 0) == 0 { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertNotEqual(kill(started, 0), 0)
        }
    }

    func testFindsTheProgram() {
        XCTAssertEqual(ClaudeCLIAgent.installed(environment: ["HOME": "/home/x"], isProgram: { $0 == "/home/x/.local/bin/claude" }), "/home/x/.local/bin/claude")
        XCTAssertNil(ClaudeCLIAgent.installed(environment: ["HOME": "/home/x", "GEM_LIFE_CLAUDE_PATH": "/gone"], isProgram: { $0 != "/gone" }))
    }
}

private func events(
    _ agent: ClaudeCLIAgent, _ prompt: ChatPrompt, workspace: ChatWorkspace? = nil, mayChange: @escaping @Sendable (ChatChange) async -> Bool = { _ in false }
) async throws -> [ChatAgentEvent] {
    var events: [ChatAgentEvent] = []
    for try await event in agent.answer(prompt, workspace: workspace, mayChange: mayChange) { events.append(event) }
    return events
}
