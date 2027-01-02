import Fluent
import Foundation
import SQLKit
import Vapor

struct ChatConversationResponse: Content, Sendable, Equatable {
    let conversationID: String
    let title: String
    /// The agent that answers in it, such as `claude`.
    let agent: String
    /// ISO 8601, like every time here.
    let createdAt: String
    let updatedAt: String
}

enum ChatAuthor: String, Codable, Sendable {
    case owner
    case agent
}

enum ChatOutcome: String, Codable, Sendable {
    case complete
    /// The owner stopped it. What was written until then is kept.
    case stopped
    case failed
}

struct ChatMessageResponse: Content, Sendable, Equatable {
    let messageID: Int
    let author: ChatAuthor
    /// What the owner typed, or the answer in Markdown.
    let body: String
    /// The pictures and PDFs attached to a question (#894).
    let files: [ChatFile]
    /// What the answer was based on. Empty for the owner's own messages.
    let sources: [ChatSource]
    let outcome: ChatOutcome
    /// Why an answer failed, in words for the owner.
    let problem: String?
    let createdAt: String
}

struct ChatConversationDetail: Content, Sendable, Equatable {
    let conversation: ChatConversationResponse
    /// Oldest first.
    let messages: [ChatMessageResponse]
    /// True while an answer is still being written.
    let isAnswering: Bool
    /// A change that waits for the owner's answer.
    let waiting: ChatChange?
}

/// One hub's saved chats (#862).
struct ChatStore: Sendable {
    static let conversationsSchema = "ChatConversations"
    static let messagesSchema = "ChatMessages"
    static let maximumQuestion = 20_000
    /// How much of the earlier conversation goes back to the agent with a new question.
    static let maximumHistory = 40_000
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can save chats. Open Repository migrations."
    )

    let database: any Database
    let hubID: String
    /// Where attached files are kept.
    var assets = LocalImageUploadConfiguration.fromEnvironment()

    private var files: ChatFiles { ChatFiles(database: database, hubID: hubID, configuration: assets) }

    private func sql() async throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(Self.messagesSchema, on: sql)
        else { throw Self.needsUpdate }
        return sql
    }

    private static func now() -> String {
        Date().formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    // MARK: Reading

    private static let conversationColumns: SQLQueryString = """
        "ConversationID" AS "conversationID", "Title" AS "title", "Agent" AS "agent", "CreatedAt" AS "createdAt", "UpdatedAt" AS "updatedAt"
        """

    /// Every conversation, the latest first.
    func list() async throws -> [ChatConversationResponse] {
        try await sql().raw("""
            SELECT \(Self.conversationColumns) FROM "ChatConversations"
            WHERE "HubID" = \(bind: hubID) ORDER BY "UpdatedAt" DESC, "ConversationID"
            """).all(decoding: ChatConversationResponse.self)
    }

    func conversation(_ id: String) async throws -> ChatConversationResponse {
        let row = try await sql().raw("""
            SELECT \(Self.conversationColumns) FROM "ChatConversations" WHERE "HubID" = \(bind: hubID) AND "ConversationID" = \(bind: id)
            """).first(decoding: ChatConversationResponse.self)
        guard let row else { throw Abort(.notFound, reason: "This conversation isn't here any more.") }
        return row
    }

    private struct MessageRow: Decodable {
        let id: Int
        let author: String
        let body: String
        let sources: String
        let outcome: String
        let problem: String?
        let createdAt: String

        func message(with files: [ChatFile]) -> ChatMessageResponse {
            ChatMessageResponse(
                messageID: id, author: ChatAuthor(rawValue: author) ?? .agent, body: body, files: files,
                sources: (try? JSONDecoder().decode([ChatSource].self, from: Data(sources.utf8))) ?? [],
                outcome: ChatOutcome(rawValue: outcome) ?? .complete, problem: problem, createdAt: createdAt
            )
        }
    }

    /// The caller has checked that the conversation is this hub's.
    private func rows(of conversationID: String) async throws -> [ChatMessageResponse] {
        let rows = try await sql().raw("""
            SELECT "MessageID" AS "id", "Author" AS "author", "Body" AS "body", "Sources" AS "sources", "Outcome" AS "outcome",
                "Problem" AS "problem", "CreatedAt" AS "createdAt"
            FROM "ChatMessages" WHERE "ConversationID" = \(bind: conversationID) ORDER BY "MessageID"
            """).all(decoding: MessageRow.self)
        let files = try await files.list(of: rows.map(\.id))
        return rows.map { $0.message(with: files[$0.id] ?? []) }
    }

    func messages(of conversationID: String) async throws -> [ChatMessageResponse] {
        _ = try await conversation(conversationID)
        return try await rows(of: conversationID)
    }

    // MARK: Writing

    /// Saves a question, in a new conversation when none is named, and returns what to ask the agent.
    /// - Parameter attached: pictures and PDFs to save with it. When one can't be saved, nothing is.
    func ask(
        _ text: String, attached: (files: [File], fileIO: FileIO)? = nil, in conversationID: String?, agent: String
    ) async throws -> (conversation: ChatConversationResponse, prompt: ChatPrompt) {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let new = try files.checked(attached?.files ?? [])
        guard text.count <= Self.maximumQuestion else {
            throw Abort(.unprocessableEntity, reason: "That message is too long. Keep it under 20,000 characters.")
        }
        let id: String
        var earlier: [ChatMessageResponse] = []
        var replaced: [ChatMessageResponse] = []
        if let conversationID {
            earlier = try await messages(of: conversationID)
            id = conversationID
            // Asking the same thing again after it failed replaces the failed try, unless that one had changed something.
            if let last = earlier.last, last.outcome == .failed, !last.sources.contains(where: { $0.change != nil }), earlier.dropLast().last?.body == text {
                replaced = earlier.suffix(2)
                earlier.removeLast(2)
            }
        } else { id = UUID().uuidString }
        // A question can be files alone. Asking again without files keeps those it had.
        let isOnlyFiles = text.isEmpty && !(new.isEmpty && replaced.allSatisfy(\.files.isEmpty))
        guard !text.isEmpty || isOnlyFiles else { throw Abort(.unprocessableEntity, reason: "Type a message first.") }
        if conversationID == nil {
            let now = Self.now()
            try await sql().raw("""
                INSERT INTO "ChatConversations" ("ConversationID", "HubID", "Title", "Agent", "CreatedAt", "UpdatedAt")
                VALUES (\(bind: id), \(bind: hubID), \(bind: Self.title(for: text.isEmpty ? new.first?.filename ?? text : text)), \(bind: agent), \(bind: now), \(bind: now))
                """).run()
        }
        guard let question = try await add(author: .owner, body: text, to: id) else { throw Abort(.notFound, reason: "This conversation isn't here any more.") }
        do {
            if let attached { try await files.save(new, to: question.messageID, fileIO: attached.fileIO) }
        } catch {
            try? await remove([question.messageID])
            if conversationID == nil { try? await delete(id) }
            throw error
        }
        // New files take the place of the old ones, which go with their message.
        if new.isEmpty { for message in replaced { try await files.move(from: message.messageID, to: question.messageID) } }
        try await remove(replaced.map(\.messageID))
        let (sent, leftOut) = try await files.forAgent(new: question.messageID, earlier: earlier.map(\.messageID))
        return (try await conversation(id), ChatPrompt(Self.prompt(text, after: earlier, leftOut: leftOut), files: sent))
    }

    /// Deletes messages with their files.
    private func remove(_ messageIDs: [Int]) async throws {
        try await files.delete(of: messageIDs)
        for id in messageIDs { try await sql().raw(#"DELETE FROM "ChatMessages" WHERE "MessageID" = \#(bind: id)"#).run() }
    }

    /// Nil when the conversation was deleted in the meantime.
    @discardableResult
    func add(
        author: ChatAuthor, body: String, sources: [ChatSource] = [], outcome: ChatOutcome = .complete, problem: String? = nil,
        to conversationID: String
    ) async throws -> ChatMessageResponse? {
        let now = Self.now()
        let json = String(decoding: try JSONEncoder().encode(sources), as: UTF8.self)
        let sql = try await sql()
        try await sql.raw("""
            INSERT INTO "ChatMessages" ("ConversationID", "Author", "Body", "Sources", "Outcome", "Problem", "CreatedAt")
            SELECT "ConversationID", \(bind: author.rawValue), \(bind: body), \(bind: json), \(bind: outcome.rawValue), \(bind: problem), \(bind: now)
            FROM "ChatConversations" WHERE "ConversationID" = \(bind: conversationID) AND "HubID" = \(bind: hubID)
            """).run()
        try await sql.raw("""
            UPDATE "ChatConversations" SET "UpdatedAt" = \(bind: now) WHERE "ConversationID" = \(bind: conversationID) AND "HubID" = \(bind: hubID)
            """).run()
        return try await rows(of: conversationID).last
    }

    func delete(_ conversationID: String) async throws {
        _ = try await conversation(conversationID)
        // The messages go with it, also where a connection doesn't enforce foreign keys.
        try await remove(try await rows(of: conversationID).map(\.messageID))
        try await sql().raw(#"DELETE FROM "ChatConversations" WHERE "ConversationID" = \#(bind: conversationID)"#).run()
    }

    // MARK: Words

    /// The first line of the first question, cut at a word.
    static func title(for question: String) -> String {
        let line = question.split(whereSeparator: \.isNewline).first.map(String.init) ?? question
        guard line.count > 60 else { return line }
        let cut = line.prefix(60)
        return (cut.lastIndex(of: " ").map { String(cut[..<$0]) } ?? String(cut)) + "…"
    }

    /// What an answer changed, so the agent doesn't do it twice.
    private static func changes(in message: ChatMessageResponse) -> String {
        let lines = message.sources.compactMap { source -> String? in
            let what = "\(source.app), \(source.title ?? "a change")"
            switch source.change {
            case .done: return "- Done: \(what)\(source.url.map { " (\($0))" } ?? "")"
            case .refused: return "- The owner said no: \(what)"
            case .failed: return "- Didn't work: \(what)"
            case .unknown: return "- Allowed, but it isn't known whether it was made. Look before doing it again: \(what)"
            case nil: return nil
            }
        }
        return lines.isEmpty ? "" : "\n[Changes you asked for in this answer]\n" + lines.joined(separator: "\n")
    }

    /// The question with what was said before it. The agent keeps no memory of its own, so Gem Life sends it each time.
    /// - Parameter leftOut: names of files of this conversation that don't go along.
    static func prompt(_ question: String, after earlier: [ChatMessageResponse], leftOut: [String] = []) -> String {
        let words = question.isEmpty ? "(No words, only the attached files.)" : question
        let question = leftOut.isEmpty ? words : "\(words)\n\n[Attached in this conversation, but too large to send again: \(leftOut.joined(separator: ", "))]"
        var kept: [String] = []
        var length = 0
        for message in earlier.reversed() {
            let changes = Self.changes(in: message)
            let attached = message.files.isEmpty ? "" : "\n[Attached: \(message.files.map(\.name).joined(separator: ", "))]"
            guard !(message.body + attached).isEmpty && message.outcome != .failed || !changes.isEmpty else { continue }
            let entry = "\(message.author == .owner ? "Owner" : "You"): \(message.body)\(attached)\(changes)"
            length += entry.count
            guard length <= maximumHistory else { break }
            kept.insert(entry, at: 0)
        }
        guard !kept.isEmpty else { return question }
        return "Earlier in this conversation:\n\n\(kept.joined(separator: "\n\n"))\n\nThe owner now says:\n\n\(question)"
    }
}
