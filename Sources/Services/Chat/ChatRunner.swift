import Foundation
import Logging
import Vapor

/// One line of the answer's stream. Only the fields its `type` names are set.
struct ChatStreamEvent: Content, Sendable, Equatable {
    enum Kind: String, Codable, Sendable {
        /// The question is saved. Has `conversation`.
        case started
        case apps
        case looking
        case source
        case words
        /// Forget the words so far.
        case startedOver
        /// The answer is saved. Has `message`, or nothing when the conversation was deleted.
        case saved
    }

    let type: Kind
    var conversation: ChatConversationResponse? = nil
    var apps: [ChatApp]? = nil
    /// The name of the app it is looking in.
    var app: String? = nil
    var source: ChatSource? = nil
    var text: String? = nil
    var message: ChatMessageResponse? = nil
}

/// Writes answers (#862). An answer goes on and is saved when the page that asked for it is closed.
actor ChatRunner {
    static let maximumAtOnce = 3

    let agent: any ChatAgent
    private var running: [String: Task<Void, Never>] = [:]
    /// What the agent said it is connected to, the last time it answered. Nil until then.
    private(set) var apps: [ChatApp]?

    init(agent: any ChatAgent) {
        self.agent = agent
    }

    func isAnswering(_ conversationID: String) -> Bool { running[conversationID] != nil }

    /// Saves the question and starts the answer.
    func ask(_ text: String, in conversationID: String?, store: ChatStore, saveIn lasting: ChatStore, logger: Logger) async throws -> AsyncStream<ChatStreamEvent> {
        if let conversationID, isAnswering(conversationID) {
            throw Abort(.conflict, reason: "\(agent.name) is still answering. Wait for it or stop it first.")
        }
        guard running.count < Self.maximumAtOnce else {
            throw Abort(.tooManyRequests, reason: "\(agent.name) is already answering \(Self.maximumAtOnce) questions. Wait for one to finish.")
        }
        // Holds the place while the question is saved, so a second one can't start beside it.
        let place = conversationID ?? "new-\(UUID().uuidString)"
        running[place] = Task {}
        let (conversation, prompt): (ChatConversationResponse, String)
        do {
            (conversation, prompt) = try await store.ask(text, in: conversationID, agent: agent.id)
        } catch {
            running[place] = nil
            throw error
        }
        running[place] = nil
        let (stream, continuation) = AsyncStream.makeStream(of: ChatStreamEvent.self)
        continuation.yield(ChatStreamEvent(type: .started, conversation: conversation))
        running[conversation.conversationID] = Task {
            await write(prompt, to: conversation.conversationID, store: lasting, continuation: continuation, logger: logger)
        }
        return stream
    }

    private func write(
        _ prompt: String, to conversationID: String, store: ChatStore, continuation: AsyncStream<ChatStreamEvent>.Continuation, logger: Logger
    ) async {
        var words = ""
        var sources: [ChatSource] = []
        var outcome = ChatOutcome.complete
        var problem: String?
        var isFinished = false
        do {
            for try await event in agent.answer(prompt) {
                switch event {
                case .apps(let apps):
                    self.apps = apps
                    continuation.yield(ChatStreamEvent(type: .apps, apps: apps))
                case .looking(let app): continuation.yield(ChatStreamEvent(type: .looking, app: app))
                case .source(let source):
                    sources.append(source)
                    continuation.yield(ChatStreamEvent(type: .source, source: source))
                case .words(let more):
                    words += more
                    continuation.yield(ChatStreamEvent(type: .words, text: more))
                case .startedOver:
                    words = ""
                    continuation.yield(ChatStreamEvent(type: .startedOver))
                case .finished(let whole):
                    words = whole
                    isFinished = true
                }
            }
            if !isFinished { outcome = .stopped }
        } catch is CancellationError {
            outcome = .stopped
        } catch {
            let failure = error as? ChatAgentFailure ?? .stoppedWorking
            // The kind of failure only: never the question or the answer.
            logger.warning("A chat answer failed: \(failure)")
            outcome = Task.isCancelled ? .stopped : .failed
            problem = Task.isCancelled ? nil : failure.message(agent: agent.name)
        }
        var saved: ChatMessageResponse?
        do {
            // A task of its own: this one may have been cancelled, and what was written is still saved.
            saved = try await Task { [words, sources, outcome, problem] in
                try await store.add(author: .agent, body: words, sources: sources, outcome: outcome, problem: problem, to: conversationID)
            }.value
        } catch {
            logger.error("A chat answer could not be saved: \(String(reflecting: error))")
        }
        running[conversationID] = nil
        continuation.yield(ChatStreamEvent(type: .saved, message: saved))
        continuation.finish()
    }

    /// Returns once what was written is saved. Does nothing when no answer is being written.
    func stop(_ conversationID: String) async {
        guard let task = running[conversationID] else { return }
        task.cancel()
        await task.value
    }
}
