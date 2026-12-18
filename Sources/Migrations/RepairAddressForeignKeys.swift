import Fluent
import SQLKit

/// Repairs databases that ran the first version of `AllowSchoolAddressType`, which left Education and
/// Employment pointing at `Addresses_AddressTypeLegacy`, a table it then dropped (#646). Adding or changing
/// those records then failed. Each such table is rebuilt to point at `Addresses`; a healthy database is unchanged.
struct RepairAddressForeignKeys: AsyncMigration {
    static let droppedTable = "Addresses_AddressTypeLegacy"

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { return }
        let broken = try await sql.raw("""
            SELECT name, sql FROM sqlite_master
            WHERE type = 'table' AND sql LIKE \(bind: "%\(Self.droppedTable)%")
              AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = \(bind: Self.droppedTable))
            """).all()
        guard !broken.isEmpty else { return }
        let addresses = try await sql.raw("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'Addresses'").all()
        guard !addresses.isEmpty else { throw RepairAddressForeignKeysError.addressesMissing }

        for row in broken {
            let name = try row.decode(column: "name", as: String.self)
            let create = try row.decode(column: "sql", as: String.self)
            guard let start = create.firstIndex(of: "(") else { continue }
            let definition = String(create[start...]).replacingOccurrences(
                of: #"["`\[]?\#(Self.droppedTable)["`\]]?"#,
                with: "\"Addresses\"",
                options: .regularExpression
            )
            try await SQLiteTableRebuild.rebuild(name, definition: definition, on: database)
        }
    }

    func revert(on database: any Database) async throws {}
}

enum RepairAddressForeignKeysError: Error, CustomStringConvertible {
    case addressesMissing

    var description: String { "Addresses is missing, so the references to it can't be repaired." }
}
