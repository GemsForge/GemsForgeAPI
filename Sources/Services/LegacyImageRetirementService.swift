import Crypto
import Fluent
import Foundation
import SQLKit
import Vapor

/// Reads the legacy image bytes that may still sit in `GemHueImages.Image` or `ServiceLogoAssets.Logo`.
/// Returns nil once the column is retired or when the row has no bytes (#676).
struct LegacyImageBlobReader: Sendable {
    let database: any Database

    func hasBlobColumn(_ table: LegacyImageTable) async throws -> Bool {
        try await table.blobColumnRequired(on: sql()) != nil
    }

    func blob(_ table: LegacyImageTable, id: Int) async throws -> Data? {
        guard try await hasBlobColumn(table) else { return nil }
        let row = try await sql().raw("""
            SELECT \(ident: table.blobColumn) AS "blob" FROM \(ident: table.table) WHERE \(ident: table.primaryKey) = \(bind: id)
            """).first()
        return try row?.decode(column: "blob", as: Data?.self).flatMap { $0.isEmpty ? nil : $0 }
    }

    private func sql() throws -> any SQLDatabase {
        guard let sql = database as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
        return sql
    }
}

/// What the preview found for one table.
struct LegacyImageTableVerification: Content, Sendable {
    let table: String
    /// False once the stored-image column has been retired.
    let blobColumnPresent: Bool
    let rowCount: Int
    /// Rows whose file exists and matches both the stored bytes and the `FileMetadata` checksum.
    let verifiedCount: Int
    /// Rows with neither stored bytes nor a file: retiring the column loses nothing for them.
    let emptyCount: Int
    /// Row IDs whose stored bytes have no readable file yet. Run the legacy image migration first.
    let missingFileIDs: [Int]
    /// Row IDs whose file doesn't match the stored bytes or its recorded checksum.
    let mismatchedIDs: [Int]
}

struct LegacyImageRetirementPreview: Content, Sendable {
    let tables: [LegacyImageTableVerification]
    /// True when every table that still has a stored-image column verified without a gap.
    let ready: Bool
    let confirmationPhrase: String
}

struct LegacyImageRetirementRequest: Content, Sendable {
    let confirmation: String
    /// The `verifiedCount` of each table, as the preview showed it.
    let expectedVerifiedCounts: [String: Int]
}

struct LegacyImageRetirementResult: Content, Sendable {
    let retiredTables: [String]
    let verifiedCounts: [String: Int]
    let backupFileName: String?
}

enum LegacyImageRetirementError: Error, CustomStringConvertible, Equatable {
    case confirmationRequired
    case notReady
    case previewMismatch

    var description: String {
        switch self {
        case .confirmationRequired:
            return "Explicit confirmation is required to retire the stored-image columns."
        case .notReady:
            return "Some stored images have no matching file; migrate and verify them before retiring the columns."
        case .previewMismatch:
            return "The verified rows changed; preview the retirement again before confirming it."
        }
    }
}

/// Checks every image moved out of the database against its file, then retires the stored-image
/// columns (#676). Preview first; retiring needs the confirmation phrase, the counts the preview showed
/// and a backup, and changes nothing unless every stored image has a matching file.
struct LegacyImageRetirementService: Sendable {
    static let confirmationPhrase = "retire-verified-legacy-image-columns"

    private let database: any Database
    private let directory: URL

    init(database: any Database, directory: String) {
        self.database = database
        self.directory = URL(fileURLWithPath: directory, isDirectory: true).standardizedFileURL
    }

    func preview() async throws -> LegacyImageRetirementPreview {
        var tables: [LegacyImageTableVerification] = []
        for table in LegacyImageTable.allCases {
            tables.append(try await verify(table))
        }
        let ready = tables.allSatisfy { !$0.blobColumnPresent || ($0.missingFileIDs.isEmpty && $0.mismatchedIDs.isEmpty) }
        return LegacyImageRetirementPreview(tables: tables, ready: ready, confirmationPhrase: Self.confirmationPhrase)
    }

    /// - Parameter backup: makes the backup before any change and returns its file name.
    func retire(
        _ request: LegacyImageRetirementRequest,
        backup: @Sendable () async throws -> String?
    ) async throws -> LegacyImageRetirementResult {
        guard request.confirmation == Self.confirmationPhrase else { throw LegacyImageRetirementError.confirmationRequired }
        let current = try await preview()
        guard current.ready else { throw LegacyImageRetirementError.notReady }
        let pending = current.tables.filter(\.blobColumnPresent)
        let verifiedCounts = Dictionary(uniqueKeysWithValues: pending.map { ($0.table, $0.verifiedCount) })
        guard request.expectedVerifiedCounts == verifiedCounts else { throw LegacyImageRetirementError.previewMismatch }
        guard !pending.isEmpty else {
            return LegacyImageRetirementResult(retiredTables: [], verifiedCounts: [:], backupFileName: nil)
        }

        let backupFileName = try await backup()
        for verification in pending {
            guard let table = LegacyImageTable(rawValue: verification.table) else { continue }
            try await SQLiteTableRebuild.rebuild(table.table, definition: table.definition(keepingBlobColumn: false), on: database)
        }
        return LegacyImageRetirementResult(
            retiredTables: pending.map(\.table),
            verifiedCounts: verifiedCounts,
            backupFileName: backupFileName
        )
    }

    private func verify(_ table: LegacyImageTable) async throws -> LegacyImageTableVerification {
        guard let sql = database as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
        let blobColumnPresent = try await table.blobColumnRequired(on: sql) != nil
        let blobSelect: SQLQueryString = blobColumnPresent ? "\(ident: table.blobColumn)" : "NULL"
        let rows = try await sql.raw("""
            SELECT \(ident: table.primaryKey) AS "id", "FileMetadataID" AS "fileMetadataID", \(blobSelect) AS "blob"
            FROM \(ident: table.table) ORDER BY \(ident: table.primaryKey)
            """).all()

        var verified = 0, empty = 0
        var missing: [Int] = [], mismatched: [Int] = []
        for row in rows {
            let id = try row.decode(column: "id", as: Int.self)
            // An empty blob was written as a placeholder for images created from a file: nothing is stored.
            let blob = try row.decode(column: "blob", as: Data?.self).flatMap { $0.isEmpty ? nil : $0 }
            let metadataID = try row.decode(column: "fileMetadataID", as: String?.self)
            guard let metadataID, let metadata = try await FileMetadata.find(metadataID, on: database),
                  let file = readFile(metadata.relativePath)
            else {
                if blob == nil, metadataID == nil { empty += 1 } else { missing.append(id) }
                continue
            }
            let fileHash = Self.checksum(file)
            let matchesBlob = blob.map { Self.checksum($0) == fileHash } ?? true
            let matchesMetadata = metadata.checksum.map { $0.lowercased() == fileHash } ?? true
            if matchesBlob && matchesMetadata { verified += 1 } else { mismatched.append(id) }
        }
        return LegacyImageTableVerification(
            table: table.table,
            blobColumnPresent: blobColumnPresent,
            rowCount: rows.count,
            verifiedCount: verified,
            emptyCount: empty,
            missingFileIDs: missing,
            mismatchedIDs: mismatched
        )
    }

    /// The file's bytes, or nil when it is missing or resolves outside the asset directory.
    private func readFile(_ relativePath: String) -> Data? {
        let url = directory.appendingPathComponent(relativePath).standardizedFileURL
        guard url.path.hasPrefix(directory.path + "/") else { return nil }
        return FileManager.default.contents(atPath: url.path)
    }

    static func checksum(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
