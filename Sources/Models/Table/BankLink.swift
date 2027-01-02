import Vapor

/// Banks linked through Plaid (#851). See `docs/Linked-Banks.md`.

/// Plaid's made-up banks, or real ones.
enum PlaidEnvironment: String, Codable, Sendable {
    case sandbox = "Sandbox"
    case production = "Production"
}

/// One account at a linked bank.
struct BankLinkAccountResponse: Content, Sendable, Equatable {
    let bankLinkAccountID: Int
    /// The bank's name for it and its last four digits.
    let name: String
    let kind: FinancialAccountKind
    /// The Gem Life account it fills, once the owner matched it.
    let accountID: Int?
    /// Entries that wait for the owner, and ones the bank hasn't settled.
    let waiting: Int
    let pending: Int
}

struct BankLinkResponse: Content, Sendable, Equatable {
    let bankLinkID: Int
    let institution: String
    let environment: PlaidEnvironment
    /// ISO 8601. The last time it was brought up to date.
    let updatedAt: String?
    /// What went wrong last time, in words for the owner.
    let problem: String?
    /// The bank wants the owner to approve again. The same login is used, so it isn't one more of the free ones.
    let needsApproval: Bool
    /// `YYYY-MM-DD`, when the bank's permission ends by itself.
    let approvalEndsOn: String?
    let accounts: [BankLinkAccountResponse]
}

struct BankLinksResponse: Content, Sendable, Equatable {
    let environment: PlaidEnvironment
    /// What the owner still has to do before a bank can be linked.
    let missing: String?
    /// Real logins used on this Mac. An unlinked one still counts.
    let loginsUsed: Int
    let loginLimit: Int
    /// A page at Plaid was opened and its result hasn't been collected yet.
    let hasOpenPage: Bool
    let banks: [BankLinkResponse]
}

struct BankLinkPageRequest: Content, Sendable {
    /// The link to approve again. Without it, a new bank.
    var bankLinkID: Int? = nil
}

struct BankLinkPageResponse: Content, Sendable {
    /// Plaid's own page, for the owner's browser.
    let url: String
}

enum BankLinkPageState: String, Codable, Sendable {
    /// The owner isn't done at Plaid.
    case waiting = "Waiting"
    /// The owner closed the page, or it ran out of time.
    case stopped = "Stopped"
    case linked = "Linked"
}

struct BankLinkPageResult: Content, Sendable, Equatable {
    let state: BankLinkPageState
}

/// Which Gem Life account a bank's account fills.
struct BankLinkMatchRequest: Content, Sendable {
    /// Nothing stops filling the one it has.
    var accountID: Int? = nil
    /// Adds an account with the bank's name for it.
    var isNew: Bool? = nil
}

struct BankWaitingRequest: Content, Sendable {
    let key: String
    let decisions: [BankLineDecision]
}
