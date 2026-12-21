import Fluent
import Vapor

/// Represents one reusable expense classification.
///
/// The model maps the existing `BudgetCategories` table. Category identity is
/// independent of emoji presentation, which will be handled by the separate
/// emoji-label definitions feature.
final class ExpenseCategory: Model, Content, @unchecked Sendable {
    static let schema = "BudgetCategories"

    @ID(custom: "CategoryID")
    var id: Int?

    @OptionalField(key: "HubID")
    var hubID: String?

    @Field(key: "Category")
    var name: String

    /// The life area this category's spending counts toward (#699). Nil falls back to the
    /// Transactions table's area.
    @OptionalField(key: "AreaID")
    var areaID: String?

    init() {}

    init(id: Int? = nil, name: String, areaID: String? = nil) {
        self.id = id
        self.name = name
        self.areaID = areaID
    }
}
