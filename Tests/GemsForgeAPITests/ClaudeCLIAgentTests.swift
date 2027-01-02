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
        XCTAssertThrowsError(try reader.read(Self.answer("Sent"))) { XCTAssertEqual($0 as? ChatAgentFailure, .notReadOnly) }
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

    private func withProgram(_ script: String, _ body: (String, URL) async throws -> Void) async throws {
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
        try await withProgram(script) { program, folder in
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

    func testSaysYesOnlyToListedLookups() async throws {
        func question(_ tool: String) throws -> String {
            String(decoding: try Self.json([
                "type": "control_request", "request_id": tool,
                "request": ["subtype": "can_use_tool", "tool_name": tool, "tool_use_id": "t", "input": ["query": "beans"]],
            ]), as: UTF8.self)
        }
        let script = """
            read -r QUESTION
            echo '\(try question("mcp__claude_ai_Notion__notion-search"))'; read -r A; echo "$A" > "$HERE/lookup"
            echo '\(try question("mcp__claude_ai_Notion__notion-create-pages"))'; read -r A; echo "$A" > "$HERE/change"
            echo '\(try question("Bash"))'; read -r A; echo "$A" > "$HERE/command"
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Done."}'
            """
        try await withProgram(script) { program, folder in
            _ = try await events(ClaudeCLIAgent(program: { program }), "Hello")
            func answer(_ name: String) throws -> [String: Any] {
                let data = try Data(contentsOf: folder.appendingPathComponent(name))
                let reply = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
                return try XCTUnwrap((reply["response"] as? [String: Any])?["response"] as? [String: Any])
            }
            XCTAssertEqual(try answer("lookup")["behavior"] as? String, "allow")
            XCTAssertEqual(try answer("lookup")["updatedInput"] as? [String: String], ["query": "beans"])
            XCTAssertEqual(try answer("change")["behavior"] as? String, "deny")
            XCTAssertEqual(try answer("command")["behavior"] as? String, "deny")
        }
    }

    func testAsksWhichAppsAreConnected() async throws {
        let status = String(decoding: try Self.status([["name": "claude.ai Notion", "status": "connected"]]), as: UTF8.self)
        let script = """
            read -r QUESTION; read -r ASKED
            case "$ASKED" in *mcp_status*) echo '\(status)';; esac
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello."}'
            """
        try await withProgram(script) { program, _ in
            var agent = ClaudeCLIAgent(program: { program })
            agent.appQuestions = [.milliseconds(20)]
            let events = try await events(agent, "Hello")
            XCTAssertEqual(events, [.apps([ChatApp(name: "Notion", canLook: true)]), .finished("Hello.")])
        }
    }

    func testSaysWhetherItIsReady() async throws {
        let missing = await ClaudeCLIAgent(program: { nil }).state()
        XCTAssertEqual(missing, .missing)
        try await withProgram(#"echo '{"loggedIn": false}'; exit 1"#) { program, _ in
            let state = await ClaudeCLIAgent(program: { program }).state()
            XCTAssertEqual(state, .signedOut)
        }
        try await withProgram("echo '{'; echo '\"loggedIn\": true }'") { program, _ in
            let state = await ClaudeCLIAgent(program: { program }).state()
            XCTAssertEqual(state, .ready)
        }
    }

    func testEndsAProgramThatTakesTooLongOrQuits() async throws {
        try await withProgram("exec sleep 30") { program, _ in
            var agent = ClaudeCLIAgent(program: { program })
            agent.timeLimit = .milliseconds(200)
            do {
                _ = try await events(agent, "Hello")
                XCTFail("It should have been stopped.")
            } catch { XCTAssertEqual(error as? ChatAgentFailure, .tookTooLong) }
        }
        try await withProgram("exit 3") { program, _ in
            do {
                _ = try await events(ClaudeCLIAgent(program: { program }), String(repeating: "long ", count: 40_000))
                XCTFail("It should have failed.")
            } catch { XCTAssertEqual(error as? ChatAgentFailure, .stoppedWorking) }
        }
    }

    func testStopsTheProgramWhenTheAnswerIsNoLongerRead() async throws {
        try await withProgram(#"echo $$ > "$HERE/pid"; exec sleep 30"#) { program, folder in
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

private func events(_ agent: ClaudeCLIAgent, _ prompt: String) async throws -> [ChatAgentEvent] {
    var events: [ChatAgentEvent] = []
    for try await event in agent.answer(prompt) { events.append(event) }
    return events
}
