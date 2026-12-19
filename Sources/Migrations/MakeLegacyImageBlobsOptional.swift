import Fluent
import SQLKit

/// The two tables that used to keep image bytes inside the database, and their definitions with and
/// without the stored-image column (#676). Timestamps keep the legacy `DateCreated`/`DateUpdated`
/// columns, which are read with the `.legacyCompatible` format; they are not renamed in place.
enum LegacyImageTable: String, CaseIterable, Sendable {
    case gemHueImages = "GemHueImages"
    case serviceLogoAssets = "ServiceLogoAssets"

    var table: String { rawValue }

    var primaryKey: String {
        switch self {
        case .gemHueImages: return "ImageID"
        case .serviceLogoAssets: return "LogoAssetID"
        }
    }

    /// The column that held the image bytes.
    var blobColumn: String {
        switch self {
        case .gemHueImages: return "Image"
        case .serviceLogoAssets: return "Logo"
        }
    }

    /// The table definition for `SQLiteTableRebuild`: with a nullable stored-image column, or without it.
    func definition(keepingBlobColumn: Bool) -> String {
        let blob = keepingBlobColumn ? "\"\(blobColumn)\" BLOB, " : ""
        let fileReference = "\"FileMetadataID\" TEXT REFERENCES \"FileMetadata\"(\"FileMetadataID\") ON DELETE SET NULL ON UPDATE CASCADE"
        let timestamps = "\"DateCreated\" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, \"DateUpdated\" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP"
        switch self {
        case .gemHueImages:
            return """
                ("ImageID" INTEGER PRIMARY KEY, "HubID" TEXT, \
                "HueID" TEXT NOT NULL UNIQUE REFERENCES "GemHues"("HueID") ON DELETE CASCADE ON UPDATE CASCADE, \
                \(blob)"MimeType" TEXT NOT NULL, "FileName" TEXT, "FileSizeBytes" INTEGER, \(timestamps), \(fileReference))
                """
        case .serviceLogoAssets:
            return """
                ("LogoAssetID" INTEGER PRIMARY KEY, "HubID" TEXT, \(blob)"MimeType" TEXT NOT NULL, \
                "FileName" TEXT, "FileSizeBytes" INTEGER, \(timestamps), "LogoKey" TEXT UNIQUE, \(fileReference))
                """
        }
    }

    /// The column's `notnull` flag, or nil when the table or the column doesn't exist.
    func blobColumnRequired(on sql: any SQLDatabase) async throws -> Bool? {
        let rows = try await sql.raw("SELECT name, \"notnull\" AS required FROM pragma_table_info(\(bind: table))").all()
        guard let row = try rows.first(where: { try $0.decode(column: "name", as: String.self) == blobColumn }) else { return nil }
        return try row.decode(column: "required", as: Int.self) != 0
    }
}

/// Makes the stored-image columns optional so new rows are written with a `FileMetadata` file only
/// (#676). The bytes already stored are kept; retiring the columns is a separate, preview-first
/// operator step (`LegacyImageRetirementService`). Safe to run more than once.
struct MakeLegacyImageBlobsOptional: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
        for table in LegacyImageTable.allCases where try await table.blobColumnRequired(on: sql) == true {
            try await SQLiteTableRebuild.rebuild(table.table, definition: table.definition(keepingBlobColumn: true), on: database)
        }
    }

    /// Not reversed: making the column required again would fail for rows written without bytes.
    func revert(on database: any Database) async throws {}
}
