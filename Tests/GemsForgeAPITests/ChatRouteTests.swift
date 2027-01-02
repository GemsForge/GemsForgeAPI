import AsyncHTTPClient
import Fluent
import FluentSQLiteDriver
import NIOConcurrencyHelpers
import SQLKit
import Vapor
import VaporTesting
import XCTest
@testable import GemsForgeAPI

/// The Chat page's routes (#862), with an agent that says made-up things.
private struct ScriptedAgent: ChatAgent {
    let id = "claude"
    let name = "Claude"
    let prompts = NIOLockedValueBox<[String]>([])
    let script: @Sendable (String, AsyncThrowingStream<ChatAgentEvent, any Error>.Continuation) -> Void

    func state() async -> ChatAgentState { .ready }

    func answer(_ prompt: String) -> AsyncThrowingStream<ChatAgentEvent, any Error> {
        prompts.withLockedValue { $0.append(prompt) }
        return AsyncThrowingStream { script(prompt, $0) }
    }

    static let page = ChatSource(app: "Notion", title: "Garden plan", url: "https://example.com/garden", opened: true)

    static func answering(_ text: String) -> ScriptedAgent {
        ScriptedAgent { _, stream in
            stream.yield(.apps([ChatApp(name: "Notion", canLook: true)]))
            stream.yield(.words("Let me look."))
            stream.yield(.looking("Notion"))
            stream.yield(.source(page))
            stream.yield(.startedOver)
            stream.yield(.words(text))
            stream.yield(.finished(text))
            stream.finish()
        }
    }
}

final class ChatRouteTests: XCTestCase {
    private struct Context: Sendable {
        let app: Application
        let sql: any SQLDatabase
        let agent: ScriptedAgent
        let a: String
        let b: String

        @discardableResult
        func send(_ method: HTTPMethod, _ path: String, token: String? = nil, body: ChatAskRequest? = nil, expect status: HTTPStatus, line: UInt = #line) async throws -> ByteBuffer {
            let result = NIOLockedValueBox(ByteBuffer())
            try await app.test(method, path, beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? a)
                if let body { try request.content.encode(body) }
            }) { response async throws in
                XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", line: line)
                result.withLockedValue { $0 = response.body }
            }
            return result.withLockedValue { $0 }
        }

        func ask(_ text: String, in id: String? = nil, line: UInt = #line) async throws -> [ChatStreamEvent] {
            let body = try await send(.POST, "chat/ask", body: ChatAskRequest(conversationID: id, text: text), expect: .ok, line: line)
            return try body.string.split(separator: "\n").map { try JSONDecoder().decode(ChatStreamEvent.self, from: Data($0.utf8)) }
        }

        /// Asks in a new conversation and returns its ID.
        func start(_ text: String) async throws -> String {
            let events = try await ask(text)
            return try XCTUnwrap(events.first?.conversation?.conversationID)
        }

        func list(token: String? = nil) async throws -> [ChatConversationResponse] {
            try JSONDecoder().decode([ChatConversationResponse].self, from: await send(.GET, "chat/conversations", token: token, expect: .ok))
        }

        func open(_ id: String) async throws -> ChatConversationDetail {
            try JSONDecoder().decode(ChatConversationDetail.self, from: await send(.GET, "chat/conversations/\(id)", expect: .ok))
        }
    }

    private func withChat(_ agent: ScriptedAgent, _ body: @escaping @Sendable (Context) async throws -> Void) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerChatRoutes(app, agent: agent)
            let a = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-a", hubID: "hub-a")
            let b = try await NotebookTestSupport.seedSession(on: app.db, accountID: "account-b", hubID: "hub-b")
            try await body(Context(app: app, sql: sql, agent: agent, a: a, b: b))
        }
    }

    func testAnswersLineByLineAndSavesTheConversation() async throws {
        try await withChat(.answering("Plant the beans in May.")) { c in
            let events = try await c.ask("  When do I plant beans?  ")
            XCTAssertEqual(events.map(\.type), [.started, .apps, .words, .looking, .source, .startedOver, .words, .saved])
            let id = try XCTUnwrap(events.first?.conversation?.conversationID)
            let saved = try await c.open(id)
            XCTAssertEqual(saved.conversation.title, "When do I plant beans?")
            XCTAssertEqual(saved.messages.map(\.body), ["When do I plant beans?", "Plant the beans in May."])
            XCTAssertEqual(saved.messages.map(\.author), [.owner, .agent])
            XCTAssertEqual(saved.messages.last?.sources, [ScriptedAgent.page])
            XCTAssertEqual(saved.messages.last, events.last?.message)
            XCTAssertFalse(saved.isAnswering)
            let agents = try JSONDecoder().decode([ChatAgentResponse].self, from: await c.send(.GET, "chat/agents", expect: .ok))
            XCTAssertEqual(agents.first?.apps, [ChatApp(name: "Notion", canLook: true)])
        }
    }

    func testAFollowUpCarriesWhatWasSaidAndTheLatestChatIsFirst() async throws {
        try await withChat(.answering("In May.")) { c in
            let first = try await c.start("When do I plant beans?")
            let second = try await c.start("Another topic")
            _ = try await c.ask("And peas?", in: first)
            let prompt = try XCTUnwrap(c.agent.prompts.withLockedValue { $0.last })
            XCTAssertTrue(prompt.contains("Owner: When do I plant beans?\n\nYou: In May."))
            XCTAssertTrue(prompt.hasSuffix("And peas?"))
            XCTAssertFalse(prompt.contains("Another topic"))
            let chats = try await c.list()
            XCTAssertEqual(chats.map(\.conversationID), [first, second])
            XCTAssertTrue(chats.allSatisfy { $0.updatedAt.hasSuffix("Z") }, "Without its time zone the page would read it as local time.")
        }
    }

    func testOnlyTheOperatorGetsInAndDeletingLeavesNothing() async throws {
        try await withChat(.answering("Yes.")) { c in
            let id = try await c.start("Hello")
            for path in ["chat/agents", "chat/conversations", "chat/conversations/\(id)"] { try await c.send(.GET, path, token: c.b, expect: .forbidden) }
            try await c.send(.POST, "chat/ask", token: c.b, body: ChatAskRequest(text: "Hi"), expect: .forbidden)
            try await c.sql.raw(#"INSERT INTO "ChatConversations" VALUES ('other', 'hub-b', 'Theirs', 'claude', '2031', '2031')"#).run()
            try await c.send(.GET, "chat/conversations/other", expect: .notFound)
            try await c.send(.DELETE, "chat/conversations/other", expect: .notFound)
            try await c.send(.POST, "chat/ask", body: ChatAskRequest(conversationID: "other", text: "Hi"), expect: .notFound)
            try await c.send(.POST, "chat/ask", body: ChatAskRequest(text: " \n "), expect: .unprocessableEntity)
            try await c.send(.DELETE, "chat/conversations/\(id)", expect: .noContent)
            let messages = try await WorkspaceTestSupport.count("ChatMessages", on: c.sql)
            XCTAssertEqual(messages, 0)
            let left = try await c.list()
            XCTAssertEqual(left, [])
        }
    }

    func testAFailureIsSaidPlainlyAndAskingAgainReplacesIt() async throws {
        let isSignedOut = NIOLockedValueBox(true)
        let agent = ScriptedAgent { _, stream in
            if isSignedOut.withLockedValue({ $0 }) { return stream.finish(throwing: ChatAgentFailure.signedOut) }
            stream.yield(.finished("Back again."))
            stream.finish()
        }
        try await withChat(agent) { c in
            let events = try await c.ask("Hello")
            let id = try XCTUnwrap(events.first?.conversation?.conversationID)
            XCTAssertEqual(events.last?.message?.outcome, .failed)
            XCTAssertEqual(events.last?.message?.problem, "Claude is signed out on this Mac. Sign in, then ask again.")
            isSignedOut.withLockedValue { $0 = false }
            _ = try await c.ask("Hello", in: id)
            let bodies = try await c.open(id).messages.map(\.body)
            XCTAssertEqual(bodies, ["Hello", "Back again."])
        }
    }

    func testClosingThePageLeavesTheAppRunningAndTheAnswerSaved() async throws {
        let slow = ScriptedAgent { _, stream in
            Task {
                for _ in 0..<30 {
                    stream.yield(.words("word "))
                    try await Task.sleep(for: .milliseconds(20))
                }
                stream.yield(.finished(String(repeating: "word ", count: 30)))
                stream.finish()
            }
        }
        try await withChat(slow) { c in
            // A real connection, because only that can be closed halfway.
            try await c.app.server.start(address: .hostname("127.0.0.1", port: 0))
            let port = try XCTUnwrap(c.app.http.server.shared.localAddress?.port)
            let asking = Task {
                var request = HTTPClientRequest(url: "http://127.0.0.1:\(port)/chat/ask")
                request.method = .POST
                request.headers.add(name: "Authorization", value: "Bearer \(c.a)")
                request.headers.add(name: "Content-Type", value: "application/json")
                request.body = .bytes(ByteBuffer(string: #"{"text":"Hello"}"#))
                let response = try await c.app.http.client.shared.execute(request, timeout: .seconds(10))
                for try await _ in response.body { break }
            }
            try await asking.value
            let list = try await c.list()
            let id = try XCTUnwrap(list.first?.conversationID)
            for _ in 0..<200 where try await c.open(id).messages.count < 2 { try await Task.sleep(for: .milliseconds(20)) }
            let last = try await c.open(id).messages.last
            XCTAssertEqual(last?.author, .agent)
            XCTAssertEqual(last?.outcome, .complete)
            await c.app.server.shutdown()
        }
    }

    func testStoppingKeepsWhatWasWritten() async throws {
        let agent = ScriptedAgent { _, stream in stream.yield(.words("Half an ans")) }
        try await withChat(agent) { c in
            async let asked = c.ask("Hello")
            var id: String?
            for _ in 0..<200 where id == nil {
                try await Task.sleep(for: .milliseconds(20))
                if let found = try await c.list().first?.conversationID, try await c.open(found).isAnswering { id = found }
            }
            let conversation = try XCTUnwrap(id)
            try await c.send(.POST, "chat/ask", body: ChatAskRequest(conversationID: conversation, text: "More"), expect: .conflict)
            // Lets the words arrive before the stop.
            try await Task.sleep(for: .milliseconds(100))
            try await c.send(.POST, "chat/conversations/\(conversation)/stop", expect: .noContent)
            let last = try await asked.last?.message
            XCTAssertEqual(last?.outcome, .stopped)
            XCTAssertEqual(last?.body, "Half an ans")
            let isAnswering = try await c.open(conversation).isAnswering
            XCTAssertFalse(isAnswering)
        }
    }

    func testMigrationRunsTwiceAndKeepsChatsOutOfTheGenericTools() async throws {
        try await withChat(.answering("Yes.")) { c in
            _ = try await c.ask("Hello")
            try await CreateChat().prepare(on: c.app.db)
            let kept = try await c.list().count
            XCTAssertEqual(kept, 1)
            XCTAssertTrue(HubOwnedCustomTablePolicy.protectedTables.isSuperset(of: ["ChatConversations", "ChatMessages"]))
            XCTAssertNil(ClientTokenService.requiredScope(method: .GET, path: "/chat/conversations"))
            try await CreateChat().revert(on: c.app.db)
            try await c.send(.GET, "chat/conversations", expect: .serviceUnavailable)
            try await c.sql.raw(#"CREATE TABLE "ChatMessages" ("Mine" TEXT)"#).run()
            do {
                try await CreateChat().prepare(on: c.app.db)
                XCTFail("The migration should have refused.")
            } catch is CreateChat.Failure {}
        }
    }

    func testTitlesAndHistoryAreCut() {
        XCTAssertEqual(ChatStore.title(for: "One\nTwo"), "One")
        XCTAssertEqual(ChatStore.title(for: String(repeating: "word ", count: 30)), Array(repeating: "word", count: 12).joined(separator: " ") + "…")
        let long = ChatMessageResponse(
            messageID: 1, author: .owner, body: String(repeating: "x", count: ChatStore.maximumHistory + 1), sources: [], outcome: .complete, problem: nil, createdAt: ""
        )
        XCTAssertEqual(ChatStore.prompt("Now", after: [long]), "Now")
    }
}
