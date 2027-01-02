import Vapor

struct ChatAskRequest: Content, Sendable {
    /// Left out to start a new conversation.
    var conversationID: String? = nil
    let text: String
    /// The name of one of the owner's skills to use for this question.
    var skill: String? = nil
    /// Pictures and PDFs, when it is sent as a form (#894).
    var files: [File]? = nil
}

struct ChatChangeAnswer: Content, Sendable {
    let isAllowed: Bool
}

struct ChatAgentResponse: Content, Sendable, Equatable {
    let id: String
    let name: String
    let state: ChatAgentState
    /// Nil until it has answered once since Gem Life started.
    let apps: [ChatApp]?
}

/// The Chat page (#862). Every route is for the operator's own session: see `SessionAuthenticationMiddleware`.
/// See `docs/Chat.md`.
func registerChatRoutes(
    _ app: Application, agent: any ChatAgent = ClaudeCLIAgent(), skills: ChatSkills = .installed(),
    assets: LocalImageUploadConfiguration = .fromEnvironment()
) {
    /// The operator's own chats.
    @Sendable func store(_ request: Request) throws -> ChatStore {
        try request.requireOperator()
        return ChatStore(database: request.db, hubID: try request.requireAuthenticatedHubID(), assets: assets)
    }
    let runner = ChatRunner(agent: agent)
    let chat = app.grouped("chat")

    chat.get("agents") { request async throws -> [ChatAgentResponse] in
        try request.requireOperator()
        return [ChatAgentResponse(id: agent.id, name: agent.name, state: await agent.state(), apps: await runner.apps)]
    }

    chat.get("skills") { request async throws -> [ChatSkillResponse] in
        try request.requireOperator()
        return skills.list()
    }

    chat.get("conversations") { request async throws -> [ChatConversationResponse] in
        try await store(request).list()
    }

    /// Answers with one JSON object on each line, as the answer is written.
    chat.on(.POST, "ask", body: .collect(maxSize: ByteCount(value: ChatFiles.maximumTotal + 1024 * 1024))) { request async throws -> Response in
        let store = try store(request)
        let input = try request.content.decode(ChatAskRequest.self)
        let skill = try input.skill.map { (name: $0, instructions: try skills.instructions($0)) }
        // The answer can outlive this request, so it is saved through the app's own connection.
        let lasting = ChatStore(database: request.application.db, hubID: store.hubID, assets: assets)
        let events = try await runner.ask(
            input.text, attached: (input.files ?? [], request.fileio), in: input.conversationID, skill: skill, store: store, saveIn: lasting, logger: request.application.logger
        )
        let response = Response(status: .ok, headers: ["Content-Type": "application/x-ndjson", "Cache-Control": "no-store"])
        // "Managed" also ends the stream when the page closes midway; an unfinished one stops the whole app.
        response.body = .init(managedAsyncStream: { writer in
            let encoder = JSONEncoder()
            for await event in events {
                var line = ByteBuffer(data: try encoder.encode(event))
                line.writeString("\n")
                try await writer.writeBuffer(line)
            }
        })
        return response
    }

    let conversation = chat.grouped("conversations", ":conversationID")
    conversation.get { request async throws -> ChatConversationDetail in
        let store = try store(request)
        let id = try id(request)
        // Read first: an answer that finishes meanwhile is then in the messages.
        let isAnswering = await runner.isAnswering(id)
        let (found, messages) = (try await store.conversation(id), try await store.messages(of: id))
        let waiting = await runner.change(waitingIn: id)
        // An answer that started meanwhile can already be waiting.
        return ChatConversationDetail(conversation: found, messages: messages, isAnswering: isAnswering || waiting != nil, waiting: waiting)
    }
    /// The owner's yes or no to one change. Each change is answered once.
    conversation.post("changes", ":changeID") { request async throws -> HTTPStatus in
        let store = try store(request)
        let found = try await store.conversation(try id(request))
        let answer = try request.content.decode(ChatChangeAnswer.self)
        guard let changeID = request.parameters.get("changeID"),
              await runner.answer(changeID, in: found.conversationID, isAllowed: answer.isAllowed)
        else { throw Abort(.conflict, reason: "This change isn't waiting for an answer any more.") }
        return .noContent
    }
    conversation.post("stop") { request async throws -> HTTPStatus in
        let store = try store(request)
        let found = try await store.conversation(try id(request))
        await runner.stop(found.conversationID)
        return .noContent
    }
    conversation.delete { request async throws -> HTTPStatus in
        let store = try store(request)
        let found = try await store.conversation(try id(request))
        await runner.stop(found.conversationID)
        try await store.delete(found.conversationID)
        return .noContent
    }
}

private func id(_ request: Request) throws -> String {
    guard let id = request.parameters.get("conversationID") else { throw Abort(.notFound) }
    return id
}
