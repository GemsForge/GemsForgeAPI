import Fluent
import SQLKit

/// Rebuilds the legacy Addresses table so educational institutions are valid
/// address types in SQLite's CHECK constraint. Columns it doesn't know are dropped, as before.
struct AllowSchoolAddressType: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { return }
        let sourceColumns = try await sql.raw(
            SQLQueryString(stringLiteral: "PRAGMA table_info(\"Addresses\")")
        ).all().compactMap { try? $0.decode(column: "name", as: String.self) }
        let preservedColumns = [
            "AddressID", "AddressType", "AddressLine1", "AddressLine2", "City", "State",
            "PostalCode", "Country", "StartDate", "EndDate", "AddressStatus", "Notes",
            "ImageFileMetadataID", "HubID", "DateUpdated",
        ].filter(sourceColumns.contains)
        let requiredColumns = ["AddressID", "AddressType", "Country", "AddressStatus"]
        guard requiredColumns.allSatisfy(preservedColumns.contains) else {
            throw AddressTypeMigrationError.missingRequiredColumns
        }

        // Rebuilt rather than renamed, so Education and Employment keep pointing at Addresses (#646).
        try await SQLiteTableRebuild.rebuild("Addresses", definition: """
            (
                "AddressID" TEXT PRIMARY KEY,
                "AddressType" TEXT NOT NULL DEFAULT 'Residence' CHECK ("AddressType" IN ('Residence', 'Storage', 'Work', 'School', 'Other')),
                "AddressLine1" TEXT, "AddressLine2" TEXT, "City" TEXT, "State" TEXT, "PostalCode" TEXT,
                "Country" TEXT NOT NULL DEFAULT 'US', "StartDate" TEXT, "EndDate" TEXT,
                "AddressStatus" TEXT NOT NULL CHECK ("AddressStatus" IN ('Active', 'Former', 'Unverified')),
                "Notes" TEXT, "ImageFileMetadataID" TEXT, "HubID" TEXT, "DateUpdated" TEXT,
                CHECK ("StartDate" IS NULL OR date("StartDate") IS NOT NULL),
                CHECK ("EndDate" IS NULL OR date("EndDate") IS NOT NULL),
                CHECK ("StartDate" IS NULL OR "EndDate" IS NULL OR date("StartDate") <= date("EndDate")),
                FOREIGN KEY ("ImageFileMetadataID") REFERENCES "FileMetadata" ("FileMetadataID") ON DELETE SET NULL ON UPDATE CASCADE
            )
            """, on: database)
        try await sql.raw("CREATE INDEX IF NOT EXISTS idx_Addresses_Status ON Addresses(AddressStatus)").run()
        try await sql.raw("CREATE INDEX IF NOT EXISTS idx_Addresses_CityState ON Addresses(City, State)").run()
    }

    func revert(on database: any Database) async throws {}
}

private enum AddressTypeMigrationError: Error {
    case missingRequiredColumns
}
