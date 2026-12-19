import Fluent
import Vapor

/// Represents one of the four top-level Gem Life domains.
///
/// This model maps to the existing `domains` table. It describes the major
/// areas of the personal operating system; it does not store individual
/// records such as expenses, services, or employment history.
final class Domain: Model, Content, @unchecked Sendable {
    // Fluent uses this value to map the model to the SQLite table.
    static let schema = "Domains"

    // The database uses stable values such as POS, FOUNDATION, LIFE, and KNOWLEDGE.
    @ID(custom: "DomainID")
    var id: String?

    /// The hub that owns this domain (#676). Routes only read and write the signed-in hub's rows.
    @OptionalField(key: "HubID")
    var hubID: String?

    // The human-readable name of the domain, such as "Life".
    @Field(key: "Title")
    var title: String

    // A short explanation of what information belongs in the domain.
    @Field(key: "Description")
    var description: String

    // Fluent fills these automatically when a record is created or updated.
    @Timestamp(key: "DateCreated", on: .create, format: .legacyCompatible)
    var createdAt: Date?

    @Timestamp(key: "DateUpdated", on: .update, format: .legacyCompatible)
    var updatedAt: Date?

    init() {}

    /// Creates a domain with values that can be stored in the database.
    init(
        id: String? = nil,
        title: String,
        description: String
    ) {
        self.id = id
        self.title = title
        self.description = description
    }
}
