import Fluent
import Foundation

/// Registers the tables an import created and gives each one a life area (#707). A table that
/// already has a life area keeps it, so a repeat import never undoes the owner's choice.
struct ImportedTablePlacement: Sendable {
    let hubID: String

    /// Uses the active area with this name, or makes it in `domainID`, or else in the Domain with the
    /// area's name, which is made when there is none.
    func place(
        _ tables: [String], inAreaNamed name: String, domainID: String? = nil,
        newDomainDescription: String, on database: any Database
    ) async throws {
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        try await database.transaction { transaction in
            let unplaced = try await WorkspaceTable.query(on: transaction)
                .filter(\.$hubID == hubID).filter(\.$physicalName ~~ tables).filter(\.$areaID == nil).all()
            guard !unplaced.isEmpty else { return }
            let areaID = try await area(named: name, domainID: domainID, newDomainDescription: newDomainDescription, on: transaction)
            for table in unplaced {
                table.areaID = areaID
                try await table.save(on: transaction)
            }
        }
    }

    private func area(named name: String, domainID: String?, newDomainDescription: String, on database: any Database) async throws -> String {
        let name = String(name.prefix(LifeAreaRules.nameMaxLength))
        if let existing = try await LifeArea.query(on: database).filter(\.$hubID == hubID).filter(\.$archivedAt == nil).all()
            .first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) {
            return try existing.requireID()
        }
        var domainID = domainID
        if domainID == nil {
            domainID = try await DomainService(database: database, hubID: hubID).list()
                .first { $0.title.caseInsensitiveCompare(name) == .orderedSame }?.requireID()
        }
        if domainID == nil {
            let domain = Domain(id: UUID().uuidString, title: name, description: newDomainDescription)
            domain.hubID = hubID
            try await domain.create(on: database)
            domainID = try domain.requireID()
        }
        let area = LifeArea(
            hubID: hubID, domainID: domainID ?? "", name: name,
            sortOrder: try await LifeAreaRules.nextSortOrder(hubID: hubID, on: database)
        )
        try await area.create(on: database)
        return try area.requireID()
    }
}
