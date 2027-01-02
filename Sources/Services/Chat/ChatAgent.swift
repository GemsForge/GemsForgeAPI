import Vapor

/// An assistant the Chat page can talk to (#862). Claude is the first; another one only has to answer these.
protocol ChatAgent: Sendable {
    /// Saved with each conversation, such as `claude`.
    var id: String { get }
    var name: String { get }

    /// Whether the agent can answer now. It never asks for, reads or returns a sign-in.
    func state() async -> ChatAgentState

    /// Answers one prompt. When the stream is no longer read, the agent stops working.
    func answer(_ prompt: String) -> AsyncThrowingStream<ChatAgentEvent, any Error>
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

/// An app connected to the agent, and whether Gem Life lets the agent look in it.
struct ChatApp: Codable, Sendable, Equatable {
    let name: String
    let canLook: Bool
}

/// Something an answer was based on.
struct ChatSource: Codable, Sendable, Equatable {
    let app: String
    /// Nil when the app's answer named nothing, such as an empty search.
    let title: String?
    /// An `https` address, or nil.
    let url: String?
    /// True when the agent read the item itself, false when it only appeared in a search or a list.
    let opened: Bool
}

/// Why an answer didn't finish, in words for the owner.
enum ChatAgentFailure: Error, Equatable {
    case missing
    case signedOut
    case limit
    case tookTooLong
    /// The agent could do more than look things up, so it was stopped.
    case notReadOnly
    case stoppedWorking

    func message(agent: String) -> String {
        switch self {
        case .missing: "\(agent) isn't installed on this Mac."
        case .signedOut: "\(agent) is signed out on this Mac. Sign in, then ask again."
        case .limit: "You've reached your \(agent) plan's limit for now. Ask again after it resets."
        case .tookTooLong: "\(agent) took too long, so Gem Life stopped it. Try a smaller question."
        case .notReadOnly: "\(agent) started with tools that could change things, so Gem Life stopped it. Nothing more was asked of it."
        case .stoppedWorking: "\(agent) stopped before it finished. Ask again."
        }
    }
}
