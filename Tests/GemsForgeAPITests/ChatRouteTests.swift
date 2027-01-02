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
    let files = NIOLockedValueBox<[[ChatPrompt.File]]>([])
    /// Asked about before the script runs (#864).
    var change: ChatChange? = nil
    let script: @Sendable (String, AsyncThrowingStream<ChatAgentEvent, any Error>.Continuation) -> Void
    /// The source after the owner's answer, when it isn't about a change (#873).
    var outcome: (@Sendable (Bool) -> ChatSource)? = nil

    func state() async -> ChatAgentState { .ready }

    func answer(_ asked: ChatPrompt, workspace: ChatWorkspace?, mayChange: @escaping @Sendable (ChatChange) async -> Bool) -> AsyncThrowingStream<ChatAgentEvent, any Error> {
        let prompt = asked.text
        prompts.withLockedValue { $0.append(prompt) }
        files.withLockedValue { $0.append(asked.files) }
        return AsyncThrowingStream { stream in
            guard let change else { return script(prompt, stream) }
            let work = Task {
                let isAllowed = await mayChange(change)
                stream.yield(.source(outcome?(isAllowed) ?? ChatSource(
                    app: change.app, title: change.summary, url: nil, opened: false, change: isAllowed ? .done : .refused
                )))
                script(prompt, stream)
            }
            stream.onTermination = { _ in work.cancel() }
        }
    }

    static let diary = ChatChange(id: "c1", app: "Notion", action: "Create pages", summary: "Create pages: Bean diary", details: [.init(label: "Title", value: "Bean diary")])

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

        /// Waits until a change is asked about, and returns its conversation.
        func waiting() async throws -> ChatConversationDetail? {
            for _ in 0..<200 {
                if let id = try await list().first?.conversationID, case let detail = try await open(id), detail.waiting != nil { return detail }
                try await Task.sleep(for: .milliseconds(20))
            }
            return nil
        }

        func decide(_ isAllowed: Bool, _ path: String, token: String? = nil, expect status: HTTPStatus, line: UInt = #line) async throws {
            try await app.test(.POST, path, beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? a)
                try request.content.encode(ChatChangeAnswer(isAllowed: isAllowed))
            }) { response async in XCTAssertEqual(response.status, status, response.body.string, line: line) }
        }

        @discardableResult
        func send(_ method: HTTPMethod, _ path: String, token: String? = nil, body: ChatAskRequest? = nil, expect status: HTTPStatus, line: UInt = #line) async throws -> ByteBuffer {
            let result = NIOLockedValueBox(ByteBuffer())
            try await app.test(method, path, beforeRequest: { request in
                request.headers.bearerAuthorization = .init(token: token ?? a)
                if let body { try request.content.encode(body, as: body.files == nil ? .json : .formData) }
            }) { response async throws in
                XCTAssertEqual(response.status, status, "\(method) \(path): \(response.body.string)", line: line)
                result.withLockedValue { $0 = response.body }
            }
            return result.withLockedValue { $0 }
        }

        func ask(_ text: String, in id: String? = nil, skill: String? = nil, files: [File]? = nil, line: UInt = #line) async throws -> [ChatStreamEvent] {
            let question = ChatAskRequest(conversationID: id, text: text, skill: skill, files: files)
            let body = try await send(.POST, "chat/ask", body: question, expect: .ok, line: line)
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

    private func withChat(
        _ agent: ScriptedAgent, skills: URL = URL(fileURLWithPath: "/nowhere"),
        assets: LocalImageUploadConfiguration = .init(directory: nil, maxBytes: 1024), _ body: @escaping @Sendable (Context) async throws -> Void
    ) async throws {
        try await WorkspaceTestSupport.withProfileDatabase { app, sql in
            app.middleware.use(SessionAuthenticationMiddleware(operatorAccountID: "account-a"))
            registerChatRoutes(app, agent: agent, skills: ChatSkills(folders: [skills]), assets: assets)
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

    func testRecordsThatWereReadAreNotListedAsAChange() async throws {
        let reading = ChatChange(id: "c1", app: "Gem Life", action: "Read records", summary: "Read records: Seed Box", details: [], isLookup: true)
        let records = ChatSource(app: "Gem Life", title: "Seed Box: records", url: nil, opened: true)
        for isAllowed in [true, false] {
            try await withChat(ScriptedAgent(change: reading, script: { _, stream in
                stream.yield(.finished("Ready."))
                stream.finish()
            }, outcome: { $0 ? records : ChatSource(app: "Gem Life", title: reading.summary, url: nil, opened: false, change: .refused) })) { c in
                async let asked = c.ask("Audit my tables")
                let detail = try await c.waiting()
                let waiting = try XCTUnwrap(detail)
                XCTAssertEqual(waiting.waiting?.isLookup, true)
                try await c.decide(isAllowed, "chat/conversations/\(waiting.conversation.conversationID)/changes/c1", expect: .noContent)
                let events = try await asked
                XCTAssertEqual(events.last?.message?.sources.map(\.change), [isAllowed ? nil : .refused])
            }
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

    private func answering(_ change: ChatChange = ScriptedAgent.diary) -> ScriptedAgent {
        ScriptedAgent(change: change) { _, stream in
            stream.yield(.finished("All set."))
            stream.finish()
        }
    }

    func testAChangeWaitsForTheOwnerAndIsAnsweredOnce() async throws {
        for isAllowed in [true, false] {
            try await withChat(answering()) { c in
                async let asked = c.ask("Start a bean diary")
                let found = try await c.waiting()
                let detail = try XCTUnwrap(found)
                XCTAssertEqual(detail.waiting, ScriptedAgent.diary)
                XCTAssertTrue(detail.isAnswering)
                XCTAssertEqual(detail.messages.count, 1)
                let path = "chat/conversations/\(detail.conversation.conversationID)/changes/c1"
                try await c.decide(true, path, token: c.b, expect: .forbidden)
                try await c.sql.raw(#"INSERT INTO "ChatConversations" VALUES ('mine', 'hub-a', 'Other', 'claude', '2031', '2031')"#).run()
                try await c.decide(true, "chat/conversations/mine/changes/c1", expect: .conflict)
                try await c.decide(isAllowed, path, expect: .noContent)
                try await c.decide(!isAllowed, path, expect: .conflict)
                let events = try await asked
                XCTAssertEqual(events.map(\.type), [.started, .asking, .answered, .source, .saved])
                XCTAssertEqual(events.last?.message?.sources.map(\.change), [isAllowed ? .done : .refused])
                _ = try await c.list()
            }
        }
    }

    func testNoAnswerOrAStopIsANo() async throws {
        let runner = ChatRunner(agent: answering(), waitingTime: .milliseconds(50))
        try await withChat(answering()) { c in
            let store = ChatStore(database: c.app.db, hubID: "hub-a")
            var last: ChatMessageResponse?
            for await event in try await runner.ask("Start a diary", in: nil, store: store, saveIn: store, logger: c.app.logger) {
                last = event.message ?? last
            }
            XCTAssertEqual(last?.sources.first?.change, .refused)

            async let asked = c.ask("Start another")
            let found = try await c.waiting()
            let id = try XCTUnwrap(found).conversation.conversationID
            try await c.send(.POST, "chat/conversations/\(id)/stop", expect: .noContent)
            let stopped = try await asked.last?.message
            XCTAssertEqual(stopped?.outcome, .stopped)
            XCTAssertEqual(stopped?.sources.map(\.change), [.refused])
        }
    }

    func testAStopAfterAYesSaysItMayHaveBeenMade() async throws {
        struct Slow: ChatAgent {
            let id = "claude"
            let name = "Claude"
            func state() async -> ChatAgentState { .ready }
            func answer(_: ChatPrompt, workspace: ChatWorkspace?, mayChange: @escaping @Sendable (ChatChange) async -> Bool) -> AsyncThrowingStream<ChatAgentEvent, any Error> {
                AsyncThrowingStream { _ in Task { _ = await mayChange(ScriptedAgent.diary) } }
            }
        }
        try await withChat(answering()) { c in
            let store = ChatStore(database: c.app.db, hubID: "hub-a")
            let runner = ChatRunner(agent: Slow())
            var last: ChatMessageResponse?
            for await event in try await runner.ask("Start a diary", in: nil, store: store, saveIn: store, logger: c.app.logger) {
                let id = try await c.list().first?.conversationID ?? ""
                if event.type == .asking { await runner.answer("c1", in: id, isAllowed: true) }
                if event.type == .answered { Task { await runner.stop(id) } }
                last = event.message ?? last
            }
            XCTAssertEqual(last?.outcome, .stopped)
            XCTAssertEqual(last?.sources, [ChatSource(app: "Notion", title: "Create pages: Bean diary", url: nil, opened: false, change: .unknown)])
        }
    }

    func testAFailedAnswerThatChangedSomethingIsKeptAndToldToTheAgent() async throws {
        let agent = ScriptedAgent { _, stream in
            stream.yield(.source(ChatSource(app: "Notion", title: "Create pages: Diary", url: nil, opened: false, change: .done)))
            stream.finish(throwing: ChatAgentFailure.limit)
        }
        try await withChat(agent) { c in
            let id = try await c.start("Start a diary")
            _ = try await c.ask("Start a diary", in: id)
            let count = try await c.open(id).messages.count
            XCTAssertEqual(count, 4)
            let prompt = try XCTUnwrap(c.agent.prompts.withLockedValue { $0.last })
            XCTAssertTrue(prompt.contains("- Done: Notion, Create pages: Diary"), prompt)
        }
    }

    func testUsesAChosenSkill() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("GemsForgeAPI-Skills-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        func write(_ path: String, _ text: String) throws {
            let file = folder.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: file)
        }
        try write("garden/SKILL.md", "---\nname: garden\ndescription: >\n  Plans the\n  garden.\nversion: 1\n---\nAlways name the month.")
        try write("garden/references/soil.md", "Use compost.")
        try write("garden/scripts/run.sh", "echo no")
        try write("garden/.hidden.md", "Hidden")
        try write("long/SKILL.md", String(repeating: "x", count: ChatSkills.maximumLength + 1))
        try write("no-skill/README.md", "Nothing")
        try await withChat(.answering("In May."), skills: folder) { c in
            let list = try JSONDecoder().decode([ChatSkillResponse].self, from: await c.send(.GET, "chat/skills", expect: .ok))
            XCTAssertEqual(list, [.init(name: "garden", description: "Plans the garden."), .init(name: "long", description: "")])
            try await c.send(.GET, "chat/skills", token: c.b, expect: .forbidden)
            let events = try await c.ask("When?", skill: "garden")
            XCTAssertEqual(events.last?.message?.sources.first, ChatSource(app: "Skill", title: "garden", url: nil, opened: true))
            let prompt = try XCTUnwrap(c.agent.prompts.withLockedValue { $0.last })
            XCTAssertTrue(prompt.contains("Always name the month.") && prompt.contains("Use compost.") && prompt.hasSuffix("When?"), prompt)
            XCTAssertFalse(prompt.contains("echo no") || prompt.contains("Hidden") || prompt.contains("description:"), prompt)
            let saved = try await c.open(try XCTUnwrap(events.first?.conversation?.conversationID))
            XCTAssertEqual(saved.messages.first?.body, "When?")
            for name in ["long", "../garden", "gone"] {
                try await c.send(.POST, "chat/ask", body: ChatAskRequest(text: "Hi", skill: name), expect: .unprocessableEntity)
            }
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

    // MARK: Attachments (#894)

    private static let picture = File(data: ByteBuffer(bytes: [0x89, 0x50, 0x4E, 0x47, 1, 2, 3]), filename: "my bean.PNG")
    private static let plan = File(data: ByteBuffer(string: "%PDF-1.4 made up"), filename: "folder/plan.txt")

    /// Chats with a folder for files. `count` is how many files are in it.
    private func withFiles(
        _ agent: ScriptedAgent, _ body: @escaping @Sendable (Context, _ count: @escaping @Sendable () -> Int) async throws -> Void
    ) async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("chat-files-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        try await withChat(agent, assets: .init(directory: folder.path, maxBytes: 1024)) { c in
            try await body(c) { (try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("uploads").path).count) ?? 0 }
        }
    }

    func testAttachedFilesAreSavedSentAndDeletedWithTheChat() async throws {
        try await withFiles(.answering("A bean.")) { c, count in
            let events = try await c.ask("", files: [Self.picture, Self.plan])
            let id = try XCTUnwrap(events.first?.conversation?.conversationID)
            XCTAssertEqual(events.last?.type, .saved)
            let saved = try await c.open(id)
            XCTAssertEqual(saved.conversation.title, "my bean.png")
            // The type comes from what is in the file, and the name follows it.
            XCTAssertEqual(saved.messages.first?.files.map(\.name), ["my bean.png", "plan.txt.pdf"])
            XCTAssertEqual(saved.messages.first?.files.map(\.type), ["image/png", "application/pdf"])
            XCTAssertEqual(saved.messages.last?.files, [])
            XCTAssertEqual(count(), 2)
            _ = try await c.ask("And now?", in: id)
            let sent = c.agent.files.withLockedValue { $0 }
            XCTAssertEqual(sent.map { $0.map(\.name) }, [["my bean.png", "plan.txt.pdf"], ["my bean.png", "plan.txt.pdf"]])
            XCTAssertEqual(sent.map { $0.map(\.isNew) }, [[true, true], [false, false]])
            XCTAssertEqual(sent[0][1].data, Data("%PDF-1.4 made up".utf8))
            XCTAssertTrue(c.agent.prompts.withLockedValue { $0[1] }.contains("[Attached: my bean.png, plan.txt.pdf]"))
            try await c.send(.DELETE, "chat/conversations/\(id)", token: c.b, expect: .forbidden)
            XCTAssertEqual(count(), 2)
            try await c.send(.DELETE, "chat/conversations/\(id)", expect: .noContent)
            XCTAssertEqual(count(), 0)
            let left = try await FileMetadata.query(on: c.app.db).count()
            XCTAssertEqual(left, 0)
        }
    }

    func testARefusedFileSavesNothing() async throws {
        try await withFiles(.answering("No.")) { c, count in
            func refuse(_ files: [File], _ status: HTTPStatus) async throws {
                try await c.send(.POST, "chat/ask", body: ChatAskRequest(conversationID: nil, text: "Look", files: files), expect: status)
            }
            try await refuse([Self.picture, File(data: "<html>", filename: "bean.png")], .unsupportedMediaType)
            try await refuse([File(data: ByteBuffer(string: "%PDF-" + String(repeating: "x", count: 1024)), filename: "big.pdf")], .payloadTooLarge)
            try await refuse(Array(repeating: Self.picture, count: 6), .unprocessableEntity)
            let chats = try await c.list()
            XCTAssertEqual(chats.count, 0)
            XCTAssertEqual(count(), 0)
        }
        try await withChat(.answering("No.")) { c in
            try await c.send(.POST, "chat/ask", body: ChatAskRequest(conversationID: nil, text: "Look", files: [Self.picture]), expect: .serviceUnavailable)
        }
    }

    func testAskingAgainKeepsTheFiles() async throws {
        let agent = ScriptedAgent { _, stream in stream.finish(throwing: ChatAgentFailure.stoppedWorking) }
        try await withFiles(agent) { c, count in
            let events = try await c.ask("What is it?", files: [Self.picture])
            let id = try XCTUnwrap(events.first?.conversation?.conversationID)
            _ = try await c.ask("What is it?", in: id)
            let saved = try await c.open(id)
            XCTAssertEqual(saved.messages.map(\.files.count), [1, 0])
            XCTAssertEqual(c.agent.files.withLockedValue { $0.map { $0.map(\.isNew) } }, [[true], [true]])
            XCTAssertEqual(count(), 1)
            _ = try await c.ask("What is it?", in: id, files: [Self.plan])
            let replaced = try await c.open(id)
            XCTAssertEqual(replaced.messages.first?.files.map(\.name), ["plan.txt.pdf"])
            XCTAssertEqual(count(), 1)
        }
    }

    func testAFileThatIsAlsoOnAPageStaysWhenTheChatIsDeleted() async throws {
        try await withFiles(.answering("A bean.")) { c, count in
            let events = try await c.ask("Look", files: [Self.picture])
            let id = try XCTUnwrap(events.first?.conversation?.conversationID)
            let file = try await c.open(id).messages.first?.files.first?.fileID ?? ""
            try await RecordBody(hubID: "hub-a", tableName: "Beds", recordID: "one", markdown: "![bean](/file-metadata/\(file)/content)").save(on: c.app.db)
            try await c.send(.DELETE, "chat/conversations/\(id)", expect: .noContent)
            let kept = try await FileMetadata.find(file, on: c.app.db)
            XCTAssertNotNil(kept)
            XCTAssertNil(kept?.ownerType)
            XCTAssertEqual(count(), 1)
        }
    }

    func testTitlesAndHistoryAreCut() {
        XCTAssertEqual(ChatStore.title(for: "One\nTwo"), "One")
        XCTAssertEqual(ChatStore.title(for: String(repeating: "word ", count: 30)), Array(repeating: "word", count: 12).joined(separator: " ") + "…")
        let long = ChatMessageResponse(
            messageID: 1, author: .owner, body: String(repeating: "x", count: ChatStore.maximumHistory + 1), files: [], sources: [], outcome: .complete, problem: nil, createdAt: ""
        )
        XCTAssertEqual(ChatStore.prompt("Now", after: [long]), "Now")
    }
}
