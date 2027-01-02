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
        /// It waits for the owner's answer about `change` (#864).
        case asking
        /// The question about `change` is answered.
        case answered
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
    var change: ChatChange? = nil
}

/// Writes answers (#862). An answer goes on and is saved when the page that asked for it is closed.
actor ChatRunner {
    static let maximumAtOnce = 3

    let agent: any ChatAgent
    private var running: [String: Task<Void, Never>] = [:]
    /// What the agent said it is connected to, the last time it answered. Nil until then.
    private(set) var apps: [ChatApp]?

    private struct Waiting {
        let conversationID: String
        let change: ChatChange
        let answer: CheckedContinuation<Bool, Never>
        let limit: Task<Void, any Error>
    }

    /// Changes that wait for the owner, by their ID.
    private var waiting: [String: Waiting] = [:]
    private let waitingTime: Duration
    /// The owner's yes or no to each change in an answer being written, until the agent says what became of it.
    private var answered: [String: [(change: ChatChange, isAllowed: Bool)]] = [:]

    init(agent: any ChatAgent, waitingTime: Duration = .seconds(30 * 60)) {
        self.agent = agent
        self.waitingTime = waitingTime
    }

    func isAnswering(_ conversationID: String) -> Bool { running[conversationID] != nil }

    // MARK: Asking the owner

    /// The change that waits in this conversation. An agent asks about one at a time.
    func change(waitingIn conversationID: String) -> ChatChange? {
        waiting.values.first { $0.conversationID == conversationID }?.change
    }

    /// False when it isn't waiting any more, such as after a second press or after the time was up.
    @discardableResult
    func answer(_ changeID: String, in conversationID: String, isAllowed: Bool) -> Bool {
        guard let asked = waiting[changeID], asked.conversationID == conversationID else { return false }
        waiting[changeID] = nil
        answered[conversationID, default: []].append((asked.change, isAllowed))
        asked.limit.cancel()
        asked.answer.resume(returning: isAllowed)
        return true
    }

    private func ownerAllows(_ change: ChatChange, in conversationID: String, page: AsyncStream<ChatStreamEvent>.Continuation) async -> Bool {
        let isAllowed = await withTaskCancellationHandler {
            await withCheckedContinuation { answer in
                guard !Task.isCancelled, waiting[change.id] == nil else { return answer.resume(returning: false) }
                let limit = Task {
                    try await Task.sleep(for: waitingTime)
                    self.answer(change.id, in: conversationID, isAllowed: false)
                }
                waiting[change.id] = Waiting(conversationID: conversationID, change: change, answer: answer, limit: limit)
                page.yield(ChatStreamEvent(type: .asking, change: change))
            }
        } onCancel: {
            Task { await self.answer(change.id, in: conversationID, isAllowed: false) }
        }
        page.yield(ChatStreamEvent(type: .answered, change: change))
        return isAllowed
    }

    // MARK: Answering

    /// Saves the question and starts the answer.
    /// - Parameter skill: the name and instructions of a skill to use for it.
    /// - Parameter attached: pictures and PDFs for it (#894).
    func ask(
        _ text: String, attached: (files: [File], fileIO: FileIO)? = nil, in conversationID: String?,
        skill: (name: String, instructions: String)? = nil, store: ChatStore, saveIn lasting: ChatStore, logger: Logger
    ) async throws -> AsyncStream<ChatStreamEvent> {
        if let conversationID, isAnswering(conversationID) {
            throw Abort(.conflict, reason: "\(agent.name) is still answering. Wait for it or stop it first.")
        }
        guard running.count < Self.maximumAtOnce else {
            throw Abort(.tooManyRequests, reason: "\(agent.name) is already answering \(Self.maximumAtOnce) questions. Wait for one to finish.")
        }
        // Holds the place while the question is saved, so a second one can't start beside it.
        let place = conversationID ?? "new-\(UUID().uuidString)"
        running[place] = Task {}
        let (conversation, prompt): (ChatConversationResponse, ChatPrompt)
        do {
            (conversation, prompt) = try await store.ask(text, attached: attached, in: conversationID, agent: agent.id)
        } catch {
            running[place] = nil
            throw error
        }
        running[place] = nil
        let (stream, continuation) = AsyncStream.makeStream(of: ChatStreamEvent.self)
        continuation.yield(ChatStreamEvent(type: .started, conversation: conversation))
        running[conversation.conversationID] = Task {
            await write(prompt, skill: skill, to: conversation.conversationID, store: lasting, continuation: continuation, logger: logger)
        }
        return stream
    }

    private func write(
        _ prompt: ChatPrompt, skill: (name: String, instructions: String)?, to conversationID: String, store: ChatStore,
        continuation: AsyncStream<ChatStreamEvent>.Continuation, logger: Logger
    ) async {
        var words = ""
        var sources: [ChatSource] = []
        var outcome = ChatOutcome.complete
        var problem: String?
        var isFinished = false
        var prompt = prompt
        if let skill {
            prompt.text = ChatSkills.prompt(prompt.text, using: skill.name, skill.instructions)
            let source = ChatSource(app: ChatSkills.sourceApp, title: skill.name, url: nil, opened: true)
            sources.append(source)
            continuation.yield(ChatStreamEvent(type: .source, source: source))
        }
        let mayChange: @Sendable (ChatChange) async -> Bool = { change in
            await self.ownerAllows(change, in: conversationID, page: continuation)
        }
        do {
            for try await event in agent.answer(prompt, workspace: ChatWorkspace(database: store.database, hubID: store.hubID), mayChange: mayChange) {
                switch event {
                case .apps(let apps):
                    self.apps = apps
                    continuation.yield(ChatStreamEvent(type: .apps, apps: apps))
                case .looking(let app): continuation.yield(ChatStreamEvent(type: .looking, app: app))
                case .source(let source):
                    if source.change != nil, let index = answered[conversationID]?.firstIndex(where: { $0.change.app == source.app && $0.change.summary == source.title }) {
                        answered[conversationID]?.remove(at: index)
                    }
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
        // Ended, such as by a stop, before the agent said what became of a change. One still waiting wasn't made.
        if let change = change(waitingIn: conversationID) { answer(change.id, in: conversationID, isAllowed: false) }
        // Records that were read are among the sources already, and changed nothing.
        for (change, isAllowed) in answered.removeValue(forKey: conversationID) ?? [] where !(change.isLookup && isAllowed) {
            sources.append(ChatSource(app: change.app, title: change.summary, url: nil, opened: false, change: isAllowed ? .unknown : .refused))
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
