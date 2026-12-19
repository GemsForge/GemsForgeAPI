import Fluent
import SQLKit

/// Adds a nullable `HubID` to the reference tables the schema review found without one (#676).
///
/// Affiliations, DigitalEcosystem and Merchants exist only in databases that started from the legacy
/// file, so a table that is missing is skipped; a column that is already there is left as it is. The
/// column is added in place (no rebuild) because no other constraint changes. Existing rows keep a
/// NULL `HubID` until the operator assigns them with the hub-ownership preview and assign routes;
/// nothing is assigned during migration.
struct AddHubOwnershipToReferenceTables: AsyncMigration {
    static let tables = ["Affiliations", "DigitalEcosystem", "Domains", "Merchants"]

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw HubOwnershipMigrationError.unsupportedDatabase }
        for table in Self.tables {
            guard let columns = try await Self.columns(of: table, on: sql), !columns.contains("HubID") else { continue }
            try await sql.raw("ALTER TABLE \(ident: table) ADD COLUMN \(ident: "HubID") TEXT").run()
        }
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw HubOwnershipMigrationError.unsupportedDatabase }
        for table in Self.tables.reversed() {
            guard let columns = try await Self.columns(of: table, on: sql), columns.contains("HubID") else { continue }
            try await sql.raw("ALTER TABLE \(ident: table) DROP COLUMN \(ident: "HubID")").run()
        }
    }

    /// The table's column names, or nil when the table doesn't exist.
    static func columns(of table: String, on sql: any SQLDatabase) async throws -> Set<String>? {
        let rows = try await sql.raw("SELECT name FROM pragma_table_info(\(bind: table))").all()
        guard !rows.isEmpty else { return nil }
        return Set(try rows.map { try $0.decode(column: "name", as: String.self) })
    }
}
