import Fluent
import Foundation
import SQLKit
import Vapor

/// Links Home Inventory items to places from their free-text `Location` (#709).
///
/// The preview changes nothing. Applying it needs a place the owner chose for each location and one
/// verified backup, and only adds links: the text stays in `Location`, shown as "Location note".
struct InventoryLocationService: Sendable {
    static let displayName = "Location note"

    let database: any Database
    let hubID: String

    /// Items that name a location and have no place yet, grouped by that location.
    func preview(canBackUp: Bool) async throws -> InventoryLocationPreview {
        try await PlaceService.requireReady(on: database)
        let items = try await unplacedItems()
        let places = try await Place.query(on: database).filter(\.$hubID == hubID).all()
        let tree = PlaceTree(places)
        let groups = Dictionary(grouping: items, by: \.location).map { location, items in
            InventoryLocationGroup(
                location: location, items: items.map { .init(recordID: $0.id, title: $0.name) },
                suggestedPlaceID: Self.suggestion(for: location, places: places, tree: tree)
            )
        }
        return InventoryLocationPreview(
            groups: groups.sorted { ($0.location.lowercased(), $0.location) < ($1.location.lowercased(), $1.location) },
            canBackUp: canBackUp
        )
    }

    /// The one place whose name or whole path says the same as the text. Two that match suggest nothing.
    private static func suggestion(for location: String, places: [Place], tree: PlaceTree) -> String? {
        func words(_ text: String) -> [Substring] {
            text.lowercased().split { !$0.isLetter && !$0.isNumber }
        }
        let wanted = words(location)
        guard !wanted.isEmpty else { return nil }
        // "Office, Cabinet A" fits Home › Office › Cabinet A, because the path ends with it.
        let matches = places.compactMap(\.id).filter { id in
            let steps = tree.path(to: id).map { words($0.name) }
            return steps.indices.contains { Array(steps[$0...].joined()) == wanted }
        }
        return matches.count == 1 ? matches[0] : nil
    }

    /// Checks everything, takes the backup, checks again and links in one transaction.
    func apply(_ input: InventoryLocationRequest, backup: @Sendable () async throws -> String) async throws -> InventoryLocationResult {
        try await PlaceService.requireReady(on: database)
        _ = try await checkedItems(input)
        let backupFileName = try await backup()
        let hubID = self.hubID
        let linked = try await database.transaction { transaction in
            let service = InventoryLocationService(database: transaction, hubID: hubID)
            let checked = try await service.checkedItems(input)
            let links = RecordLinkService(database: transaction, hubID: hubID)
            try await WorkspaceTableRegistry(hubID: hubID).sync(on: transaction)
            guard let table = try await WorkspaceTable.query(on: transaction)
                .filter(\.$hubID == hubID).filter(\.$physicalName == HomeInventory.schema).first()?.id
            else { throw Abort(.serviceUnavailable, reason: "Home Inventory isn't in this database.") }
            let relationID = try await links.relation(fromTable: table, toTable: Place.schema, name: "Place", showsOnTarget: false).relationID
            for (itemID, placeID) in checked {
                _ = try await links.addLinks(relationID, RecordLinkAddRequest(side: .source, recordID: itemID, linkedRecordIDs: [placeID]))
            }
            try await service.labelLocationAsNote()
            return checked.count
        }
        return InventoryLocationResult(linkedItemCount: linked, backupFileName: backupFileName)
    }

    /// Each approved location's items with the place chosen for them. Refuses anything that no longer
    /// is what the owner saw in the preview.
    private func checkedItems(_ input: InventoryLocationRequest) async throws -> [(itemID: String, placeID: String)] {
        guard !input.matches.isEmpty, Set(input.matches.map(\.location)).count == input.matches.count else {
            throw Abort(.unprocessableEntity, reason: "Choose a place for at least one location, and name each location once.")
        }
        let places = Set(try await Place.query(on: database).filter(\.$hubID == hubID).all(\.$id).compactMap { $0 })
        let groups = Dictionary(grouping: try await unplacedItems(), by: \.location)
        return try input.matches.flatMap { match in
            guard places.contains(match.placeID) else { throw Abort(.unprocessableEntity, reason: "Choose a place in this hub.") }
            let items = groups[match.location] ?? []
            guard Set(items.map(\.id)) == Set(match.recordIDs) else {
                throw Abort(.conflict, reason: "The items changed since the preview, so nothing was moved. Look at the preview again.")
            }
            return items.map { (itemID: $0.id, placeID: match.placeID) }
        }
    }

    private struct Item {
        let id: String
        let name: String
        let location: String
    }

    private func unplacedItems() async throws -> [Item] {
        let placed = Set(try await RecordLinkService(database: database, hubID: hubID).recordsLinked(toTable: Place.schema)
            .filter { $0.otherTableName == HomeInventory.schema }.map(\.otherRecordID))
        let trashed = Set(try await TrashEntry.query(on: database).filter(\.$hubID == hubID)
            .filter(\.$tableName == HomeInventory.schema).all(\.$recordID))
        return try await HomeInventory.query(on: database).filter(\.$hubID == hubID).sort(\.$itemName).all().compactMap { item in
            let location = (item.location ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard let id = item.id, !location.isEmpty, !placed.contains(id), !trashed.contains(id) else { return nil }
            return Item(id: id, name: item.itemName, location: location)
        }
    }

    /// Shows the old property as a note. A name the owner gave it stays.
    private func labelLocationAsNote() async throws {
        let stored = try await TableColumnDefinition.query(on: database).filter(\.$hubID == hubID)
            .filter(\.$tableName == HomeInventory.schema).filter(\.$columnName == "Location").first()
        let definition = try stored
            ?? TableColumnDefinition(hubID: hubID, tableName: HomeInventory.schema, columnName: "Location", propertyType: .text, options: [])
        guard definition.displayName == nil else { return }
        definition.displayName = Self.displayName
        try await definition.save(on: database)
    }
}
