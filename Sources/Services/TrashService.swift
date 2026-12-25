import Foundation
import Fluent
import SQLKit
import Vapor

struct TrashEntryRequest: Content, Sendable {
    let tableName: String
    let recordID: String
    let title: String
    let snapshot: String
}

struct TrashEntryResponse: Content, Sendable {
    let entryID: String
    let tableName: String
    let recordID: String
    let title: String
    let snapshot: String
    let trashedAt: Date?

    init(_ entry: TrashEntry) throws {
        guard let entryID = entry.id else { throw TrashServiceError.invalidStoredEntry }
        self.entryID = entryID
        self.tableName = entry.tableName
        self.recordID = entry.recordID
        self.title = entry.title
        self.snapshot = entry.snapshot
        self.trashedAt = entry.trashedAt
    }
}

enum TrashServiceError: Error {
    case invalidTable
    case invalidRequest
    case alreadyArchived
    case entryNotFound
    case invalidStoredEntry
    case recordInUse
    case databaseUnavailable
}

/// Owns the Hub-scoped archive lifecycle for wireframe collection records.
struct TrashService: Sendable {
    private let database: any Database
    private let hubID: String

    init(database: any Database, hubID: String) {
        self.database = database
        self.hubID = hubID
    }

    func list() async throws -> [TrashEntryResponse] {
        try await TrashEntry.query(on: database)
            .filter(\.$hubID == hubID)
            .sort(\.$trashedAt, .descending)
            .all()
            .map(TrashEntryResponse.init)
    }

    func archive(_ input: TrashEntryRequest) async throws -> TrashEntryResponse {
        guard let table = try await trashableTable(input.tableName, on: database) else { throw TrashServiceError.invalidTable }
        let title = input.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.recordID.isEmpty,
              !title.isEmpty,
              title.count <= 240,
              input.snapshot.utf8.count <= 1_000_000,
              let data = input.snapshot.data(using: .utf8),
              let snapshot = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let snapshotID = snapshotRecordID(snapshot["id"]),
              snapshotID == input.recordID
        else { throw TrashServiceError.invalidRequest }
        // "01" finds integer record 1, but the entry must hold the ID exactly as stored to delete it later.
        if table.columns.contains(where: { $0.primaryKey && $0.dataType.uppercased().contains("INT") }),
           Int64(input.recordID).map(String.init) != input.recordID {
            throw Abort(.notFound, reason: "The record is unavailable in this Hub.")
        }

        try await validatePresentationRecord(
            tableName: input.tableName,
            recordID: input.recordID,
            hubID: hubID,
            database: database
        )

        if try await find(tableName: input.tableName, recordID: input.recordID) != nil {
            throw TrashServiceError.alreadyArchived
        }

        let snapshotData = try JSONSerialization.data(withJSONObject: snapshot, options: [.sortedKeys])
        guard let baseSnapshot = String(data: snapshotData, encoding: .utf8) else {
            throw TrashServiceError.invalidRequest
        }
        return try await database.transaction { transaction in
            let body = try await RecordBody.query(on: transaction)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == input.tableName)
                .filter(\.$recordID == input.recordID)
                .first()
            var archivedSnapshot = (try JSONSerialization.jsonObject(with: Data(baseSnapshot.utf8))) as? [String: Any]
            archivedSnapshot?["body"] = [
                "markdown": body?.markdown ?? "",
                "revision": body?.revision ?? 0,
            ]
            guard let archivedSnapshot,
                  let storedSnapshotData = try? JSONSerialization.data(withJSONObject: archivedSnapshot, options: [.sortedKeys]),
                  let storedSnapshot = String(data: storedSnapshotData, encoding: .utf8) else {
                throw TrashServiceError.invalidRequest
            }
            let entry = TrashEntry(
                hubID: hubID,
                tableName: input.tableName,
                recordID: input.recordID,
                title: title,
                snapshot: storedSnapshot
            )
            try await entry.save(on: transaction)
            return try TrashEntryResponse(entry)
        }
    }

    func restore(entryID: String) async throws {
        try await database.transaction { transaction in
            guard let entry = try await TrashEntry.query(on: transaction)
                .filter(\.$hubID == hubID)
                .filter(\.$id == entryID)
                .first() else { throw TrashServiceError.entryNotFound }

            guard let data = entry.snapshot.data(using: .utf8),
                  let snapshot = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw TrashServiceError.invalidStoredEntry
            }
            if let archivedBody = snapshot["body"] {
                guard let values = archivedBody as? [String: Any],
                      let markdown = values["markdown"] as? String,
                      let revision = values["revision"] as? Int,
                      revision >= 0 else {
                    throw TrashServiceError.invalidStoredEntry
                }

                let current = try await RecordBody.query(on: transaction)
                    .filter(\.$hubID == hubID)
                    .filter(\.$tableName == entry.tableName)
                    .filter(\.$recordID == entry.recordID)
                    .first()
                let body = current ?? RecordBody(
                    hubID: hubID,
                    tableName: entry.tableName,
                    recordID: entry.recordID
                )
                body.markdown = markdown
                body.revision = max(current?.revision ?? 0, revision) + 1
                body.updatedAt = Date()
                try await body.save(on: transaction)
            }
            try await entry.delete(on: transaction)
        }
    }

    func permanentlyDelete(entryID: String) async throws {
        try await database.transaction { transaction in
            guard let entry = try await TrashEntry.query(on: transaction)
                .filter(\.$hubID == hubID)
                .filter(\.$id == entryID)
                .first() else { throw TrashServiceError.entryNotFound }
            guard let table = try await trashableTable(entry.tableName, on: transaction),
                  let primaryKey = table.columns.first(where: \.primaryKey) else {
                throw TrashServiceError.invalidStoredEntry
            }

            try await validatePresentationRecord(
                tableName: entry.tableName,
                recordID: entry.recordID,
                hubID: hubID,
                database: transaction
            )

            guard let sql = transaction as? SQLDatabase else { throw TrashServiceError.databaseUnavailable }
            do {
                try await sql.raw(
                    "DELETE FROM \(ident: table.name) WHERE CAST(\(ident: primaryKey.name) AS TEXT) = \(bind: entry.recordID) AND \(ident: "HubID") = \(bind: hubID)"
                ).run()
            } catch let error as any DatabaseError where error.isConstraintFailure {
                throw TrashServiceError.recordInUse
            }
            try await RecordPresentation.query(on: transaction)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == entry.tableName)
                .filter(\.$recordID == entry.recordID)
                .delete()
            try await RecordBody.query(on: transaction)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == entry.tableName)
                .filter(\.$recordID == entry.recordID)
                .delete()
            let recordPages = RecordPageService(hubID: hubID)
            if let page = try await recordPages.page(tableName: entry.tableName, recordID: entry.recordID, on: transaction) {
                try await recordPages.delete([page], on: transaction)
            }
            try await entry.delete(on: transaction)
        }
    }

    /// The live table a saved name refers to, when its records can go to Trash. A table with a saved
    /// alias is only accepted under that alias, so one record can't have two Trash entries.
    private func trashableTable(_ savedName: String, on database: any Database) async throws -> LiveSchemaTableResponse? {
        guard !HubOwnedCustomTablePolicy.savedTableNameAliases.values.contains(savedName) else { return nil }
        let physicalName = HubOwnedCustomTablePolicy.physicalTableName(for: savedName)
        return try await LiveSchemaService(database: database).inspect().tables
            .first { $0.name == physicalName && HubOwnedCustomTablePolicy.supportsTrash($0) }
    }

    private func find(tableName: String, recordID: String) async throws -> TrashEntry? {
        try await TrashEntry.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName == tableName)
            .filter(\.$recordID == recordID)
            .first()
    }

    private func snapshotRecordID(_ value: Any?) -> String? {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return nil
    }
}
