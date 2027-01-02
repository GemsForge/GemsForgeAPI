import Vapor

/// What an account is (#859). Cash and investments count for net worth; cards and loans count against it.
enum FinancialAccountKind: String, Codable, CaseIterable, Sendable {
    case cash = "Cash"
    case investment = "Investment"
    case card = "Card"
    case loan = "Loan"
}

/// An account with the balance that was true at the end of the month asked for.
struct FinancialAccountResponse: Content, Sendable, Equatable {
    let accountID: Int
    let name: String
    let institution: String?
    let kind: FinancialAccountKind
    /// `YYYY-MM-DD`, or nil while the account is open.
    let closedOn: String?
    /// What is in the account, or what is owed on a card or loan. Nil before its first balance.
    let balance: Double?
    /// The day that balance was true, `YYYY-MM-DD`.
    let balanceDate: String?
}

struct AccountBalanceResponse: Content, Sendable, Equatable {
    let balanceID: Int
    /// `YYYY-MM-DD`.
    let date: String
    let amount: Double
}

/// What the open accounts added up to at the end of one month.
struct NetWorthResponse: Content, Sendable, Equatable {
    /// `YYYY-MM`.
    let month: String
    let cash: Double
    let invested: Double
    let cards: Double
    let loans: Double
    /// Cash and investments minus cards and loans.
    let netWorth: Double
}

struct FinanceOverviewResponse: Content, Sendable, Equatable {
    let total: NetWorthResponse
    /// Every account, closed ones too, by name.
    let accounts: [FinancialAccountResponse]
    /// The month and the five before it, oldest first.
    let history: [NetWorthResponse]
}

/// Adds an account, or replaces everything about one except its balances.
struct FinancialAccountRequest: Content, Sendable {
    let name: String
    var institution: String? = nil
    let kind: FinancialAccountKind
    var closedOn: String? = nil
}

/// A balance on a date. A second one for the same date replaces the first.
struct AccountBalanceRequest: Content, Sendable {
    let date: String
    let amount: Double
}
