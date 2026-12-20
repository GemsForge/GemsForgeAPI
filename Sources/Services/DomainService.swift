import Fluent
import Vapor

/// Provides database operations for top-level Gem Life domains.
///
/// Route handlers should call this service instead of knowing how Fluent builds
/// queries. That separation keeps HTTP concerns and persistence concerns apart.
///
/// Example:
/// ```swift
/// let service = DomainService(database: request.db)
/// let domains = try await service.list()
/// ```
struct DomainService: Sendable {
    private let database: any Database
    private let hubID: String?

    /// - Parameter hubID: the signed-in hub; nil only in isolated tests without authentication.
    init(database: any Database, hubID: String? = nil) {
        self.database = database
        self.hubID = hubID
    }

    /// Returns the hub's top-level Gem Life domains in alphabetical order by title.
    func list() async throws -> [Domain] {
        var query = Domain.query(on: database)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        return try await query
            .sort(\.$title)
            .all()
    }

    /// Returns one top-level domain by its stable identifier.
    func find(id: String) async throws -> Domain? {
        var query = Domain.query(on: database).filter(\.$id == id)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        return try await query.first()
    }

    /// Creates a domain or updates an existing domain record.
    func save(_ domain: Domain) async throws {
        if let hubID { domain.hubID = hubID }
        try await domain.save(on: database)
    }

    /// Deletes one domain by its stable identifier.
    func delete(id: String) async throws {
        guard let domain = try await find(id: id) else {
            return
        }

        try await domain.delete(on: database)
    }
}
