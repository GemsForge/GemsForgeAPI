import Vapor

/// An assistant the Chat page can talk to (#862). Claude is the first; another one only has to answer these.
protocol ChatAgent: Sendable {
    /// Saved with each conversation, such as `claude`.
    var id: String { get }
    var name: String { get }

    /// Whether the agent can answer now. It never asks for, reads or returns a sign-in.
    func state() async -> ChatAgentState

    /// Answers one prompt. When the stream is no longer read, the agent stops working.
    ///
    /// The agent calls `mayChange` before each change in the owner's apps and waits for it. It makes the change
    /// only on `true`, and only with the values it showed (#864). It asks the same way before it reads the records of
    /// one of Gem Life's own tables (#873) or adds a page (#869), both of which it does through `workspace`.
    func answer(
        _ prompt: ChatPrompt, workspace: ChatWorkspace?, mayChange: @escaping @Sendable (ChatChange) async -> Bool
    ) -> AsyncThrowingStream<ChatAgentEvent, any Error>
}

enum ChatAgentState: String, Codable, Sendable {
    case ready
    case missing
    case signedOut
}

/// What happens while an agent answers.
enum ChatAgentEvent: Sendable, Equatable {
    /// The owner's apps that the agent is connected to.
    case apps([ChatApp])
    /// It is looking something up in this app.
    case looking(String)
    /// It found or opened this.
    case source(ChatSource)
    /// The next words of the answer.
    case words(String)
    /// The words so far were said on the way to a lookup. The answer starts again after it.
    case startedOver
    /// The whole answer. Nothing follows it.
    case finished(String)
}

/// An app connected to the agent, and whether Gem Life lets the agent use it: look by itself, and change with the owner's yes.
struct ChatApp: Codable, Sendable, Equatable {
    let name: String
    let canLook: Bool
}

/// Something an answer was based on, or a change it made.
struct ChatSource: Codable, Sendable, Equatable {
    let app: String
    /// Nil when the app's answer named nothing, such as an empty search.
    let title: String?
    /// An `https` address, a page of Gem Life itself as `/p/…` (#869), or nil.
    let url: String?
    /// True when the agent read the item itself, false when it only appeared in a search or a list.
    let opened: Bool
    /// Set when this is a change the agent asked to make (#864). `title` then says which one.
    var change: ChatChangeResult? = nil
}

/// Why an answer didn't finish, in words for the owner.
enum ChatAgentFailure: Error, Equatable {
    case missing
    case signedOut
    case limit
    case tookTooLong
    /// The agent had tools it shouldn't, or used one without asking, so it was stopped.
    case overstepped
    case stoppedWorking

    func message(agent: String) -> String {
        switch self {
        case .missing: "\(agent) isn't installed on this Mac."
        case .signedOut: "\(agent) is signed out on this Mac. Sign in, then ask again."
        case .limit: "You've reached your \(agent) plan's limit for now. Ask again after it resets."
        case .tookTooLong: "\(agent) took too long, so Gem Life stopped it. Try a smaller question."
        case .overstepped: "\(agent) could have acted without asking you, so Gem Life stopped it. Check the app it was using before you ask again."
        case .stoppedWorking: "\(agent) stopped before it finished. Ask again."
        }
    }
}
