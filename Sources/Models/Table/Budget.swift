import Vapor

/// How a budget category counts (#846). A transfer, such as a card payment, is neither spending nor
/// income, so it is listed but left out of both totals.
enum BudgetKind: String, Codable, CaseIterable, Sendable {
    case expense = "Expense"
    case income = "Income"
    case transfer = "Transfer"
}

/// One category's plan and what was logged against it in the month.
struct BudgetCategoryResponse: Content, Sendable, Equatable {
    let categoryID: Int
    let name: String
    let kind: BudgetKind
    let monthlyAmount: Double
    let logged: Double
}

/// What was planned and what was logged, added up over the categories of one kind.
struct BudgetTotalResponse: Content, Sendable, Equatable {
    let planned: Double
    let logged: Double
}

/// One transaction the month counts.
struct BudgetEntryResponse: Content, Sendable, Equatable {
    let transactionID: String
    /// `YYYY-MM-DD`.
    let date: String
    let item: String
    let categoryID: Int
    let amount: Double
    /// The service it belongs to (#848), when it has one that isn't in Trash.
    var serviceID: Int? = nil
}

/// A service a transaction can belong to (#848).
struct BudgetServiceResponse: Content, Sendable, Equatable {
    let serviceID: Int
    let name: String
    let type: String?
}

/// What one category added up to in one month.
struct BudgetCategoryMonthResponse: Content, Sendable, Equatable {
    let categoryID: Int
    let logged: Double
}

/// One month of the trend. A category with nothing logged that month is left out.
struct BudgetMonthResponse: Content, Sendable, Equatable {
    /// `YYYY-MM`.
    let month: String
    let spending: Double
    let income: Double
    let categories: [BudgetCategoryMonthResponse]
}

struct BudgetResponse: Content, Sendable, Equatable {
    /// `YYYY-MM`.
    let month: String
    let spending: BudgetTotalResponse
    let income: BudgetTotalResponse
    let categories: [BudgetCategoryResponse]
    /// Every transaction the month counts, latest first.
    let transactions: [BudgetEntryResponse]
    /// The month and the five before it, oldest first. Each category counts as the kind it has now.
    let history: [BudgetMonthResponse]
    /// Transactions in no month's totals, because they have no usable date or no amount.
    let uncounted: Int
    /// The services a transaction can belong to, by name.
    let services: [BudgetServiceResponse]
}

/// Changes a category's target. A field that is left out keeps its saved value.
struct BudgetTargetRequest: Content, Sendable {
    var kind: BudgetKind? = nil
    var monthlyAmount: Double? = nil
}

/// A transaction logged from the Budget page. The API gives it the next `TRX-` ID.
struct BudgetTransactionRequest: Content, Sendable {
    let date: String
    let item: String
    let categoryID: Int
    let amount: Double
    var notes: String? = nil
    var serviceID: Int? = nil
}

/// The service a transaction belongs to. Leave `serviceID` out, or send null, to clear it.
struct BudgetServiceRequest: Content, Sendable {
    var serviceID: Int? = nil
}
