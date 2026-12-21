import Fluent
import Foundation

/// One part of the owner's life inside a Domain (#699), such as "Learning" inside Life.
///
/// The order is Domain → Area → Record: a table's records take the table's area (`Tables.AreaID`)
/// and a transaction takes its budget category's area (`BudgetCategories.AreaID`). Areas are
/// archived, never deleted, so the tables and categories that point at one keep their link.
final class LifeArea: Model, @unchecked Sendable {
    static let schema = "LifeAreas"

    @ID(custom: "AreaID") var id: String?
    @Field(key: "HubID") var hubID: String
    @Field(key: "DomainID") var domainID: String
    @Field(key: "Name") var name: String
    @OptionalField(key: "Icon") var icon: String?
    @OptionalField(key: "HueToken") var hueToken: String?
    @Field(key: "SortOrder") var sortOrder: Int
    @OptionalField(key: "ArchivedAt") var archivedAt: Date?
    @Timestamp(key: "CreatedAt", on: .create) var createdAt: Date?
    @Timestamp(key: "UpdatedAt", on: .update) var updatedAt: Date?

    init() {}

    init(id: String = UUID().uuidString, hubID: String, domainID: String, name: String, icon: String? = nil,
         hueToken: String? = nil, sortOrder: Int = 0) {
        self.id = id
        self.hubID = hubID
        self.domainID = domainID
        self.name = name
        self.icon = icon
        self.hueToken = hueToken
        self.sortOrder = sortOrder
    }

    var isArchived: Bool { archivedAt != nil }
}
