import Fluent
import SQLKit

/// Gives a table a new definition the way SQLite documents it (https://sqlite.org/lang_altertable.html#otheralter):
/// create the new table under a temporary name, copy the rows, drop the old table, then rename the new one.
///
/// Renaming the old table out of the way instead makes SQLite (3.26 and later) rewrite every foreign key that
/// points at it, so the other tables are left pointing at a table that is then dropped (#646). Indexes and
/// triggers are recreated, except an index on a column the new definition leaves out. The whole change is rolled back if it would leave a foreign key broken.
enum SQLiteTableRebuild {
    enum Failure: Error, CustomStringConvertible, Equatable {
        case foreignKeysStillOn
        case brokenForeignKeys(table: String)

        var description: String {
            switch self {
            case .foreignKeysStillOn:
                return "Foreign keys could not be turned off for the rebuild, so no change was made."
            case .brokenForeignKeys(let table):
                return "Rebuilding \(table) would leave a broken foreign key, so no change was made."
            }
        }
    }

    /// - Parameter definition: everything after `CREATE TABLE <name>`, starting at the opening parenthesis.
    static func rebuild(_ table: String, definition: String, on database: any Database) async throws {
        try await database.withConnection { connection in
            guard let sql = connection as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
            // With foreign keys on, DROP TABLE deletes the rows first, which would clear every reference to them.
            // The setting applies per connection and is ignored inside a transaction, so it is set and checked here.
            try await sql.raw("PRAGMA foreign_keys = OFF").run()
            guard try await sql.raw("PRAGMA foreign_keys").first()?.decode(column: "foreign_keys", as: Int.self) == 0 else {
                throw Failure.foreignKeysStillOn
            }
            do {
                try await connection.transaction { transaction in
                    guard let sql = transaction as? SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
                    try await replace(table, definition: definition, on: sql)
                }
                try await sql.raw("PRAGMA foreign_keys = ON").run()
            } catch {
                try? await sql.raw("PRAGMA legacy_alter_table = OFF").run()
                try? await sql.raw("PRAGMA foreign_keys = ON").run()
                throw error
            }
        }
    }

    private static func replace(_ table: String, definition: String, on sql: any SQLDatabase) async throws {
        let temporary = "\(table)_Rebuild"
        let attached = try await sql.raw("""
            SELECT type, sql FROM sqlite_master
            WHERE tbl_name = \(bind: table) AND type IN ('index', 'trigger') AND sql IS NOT NULL
            ORDER BY type = 'trigger'
            """).all().map { (try $0.decode(column: "type", as: String.self), try $0.decode(column: "sql", as: String.self)) }
        let oldColumns = try await columns(of: table, on: sql)
        let missingBefore = try await missingParents(on: sql)
        let violationsBefore = try await violationCounts(of: relatedTables(table, on: sql), on: sql)

        try await sql.raw("CREATE TABLE \(ident: temporary) \(unsafeRaw: definition)").run()
        let newColumns = Set(try await columns(of: temporary, on: sql))
        let copied = oldColumns.filter(newColumns.contains).map { "\"\($0)\"" }.joined(separator: ", ")
        try await sql.raw("INSERT INTO \(ident: temporary) (\(unsafeRaw: copied)) SELECT \(unsafeRaw: copied) FROM \(ident: table)").run()
        try await sql.raw("DROP TABLE \(ident: table)").run()
        // Legacy mode renames without re-checking views and triggers that name the table, which don't resolve
        // while it is gone. With foreign keys off, other tables' references to the table are left as they are.
        try await sql.raw("PRAGMA legacy_alter_table = ON").run()
        do {
            try await sql.raw("ALTER TABLE \(ident: temporary) RENAME TO \(ident: table)").run()
        } catch {
            try? await sql.raw("PRAGMA legacy_alter_table = OFF").run()
            throw error
        }
        try await sql.raw("PRAGMA legacy_alter_table = OFF").run()
        for (type, statement) in attached {
            do {
                try await sql.raw("\(unsafeRaw: statement)").run()
            } catch where type == "index" {
                // An index on a column the new definition leaves out goes with that column, as it did before.
                continue
            }
        }

        // No other table may still name the temporary table or point at a table that is missing when it didn't before,
        // and the rebuilt table and the tables that point at it may not gain rows that reference a missing row.
        // Rows that were already orphaned before the rebuild are left as they were.
        let renamed = try await sql.raw("SELECT name FROM sqlite_master WHERE sql LIKE \(bind: "%\(temporary)%")").all()
        if let first = renamed.first { throw Failure.brokenForeignKeys(table: try first.decode(column: "name", as: String.self)) }
        let missingAfter = try await missingParents(on: sql)
        // The rebuilt table's own definition may name a table a later migration creates, as the original one did.
        if let broken = missingAfter.subtracting(missingBefore).first(where: { $0.child != table }) {
            throw Failure.brokenForeignKeys(table: broken.child)
        }
        let violationsAfter = try await violationCounts(of: relatedTables(table, on: sql), on: sql)
        for (name, count) in violationsAfter where count > (violationsBefore[name] ?? 0) {
            throw Failure.brokenForeignKeys(table: name)
        }
    }

    /// The table and the tables whose foreign keys point at it: the only ones a rebuild can break.
    private static func relatedTables(_ table: String, on sql: any SQLDatabase) async throws -> [String] {
        var related = [table]
        for name in try await tableNames(on: sql) where name.caseInsensitiveCompare(table) != .orderedSame {
            if try await parentTables(of: name, on: sql).contains(where: { $0.caseInsensitiveCompare(table) == .orderedSame }) {
                related.append(name)
            }
        }
        return related
    }

    /// Rows in each table whose foreign key names a missing row, or a table that doesn't exist. Only these tables
    /// are checked, so a broken key elsewhere in the database doesn't stop the rebuild.
    private static func violationCounts(of tables: [String], on sql: any SQLDatabase) async throws -> [String: Int] {
        var counts: [String: Int] = [:]
        for name in tables {
            counts[name] = try await sql.raw("SELECT COUNT(*) AS total FROM pragma_foreign_key_check(\(bind: name))").first()?
                .decode(column: "total", as: Int.self) ?? 0
        }
        return counts
    }

    private struct MissingParent: Hashable {
        let child: String
        let parent: String
    }

    /// Foreign keys that name a table that doesn't exist. Some older databases already have these, for tables
    /// a later migration creates, so only new ones count.
    private static func missingParents(on sql: any SQLDatabase) async throws -> Set<MissingParent> {
        let tables = try await tableNames(on: sql)
        let existing = Set(tables.map { $0.lowercased() })
        var missing = Set<MissingParent>()
        for name in tables {
            for parent in try await parentTables(of: name, on: sql) where !existing.contains(parent.lowercased()) {
                missing.insert(MissingParent(child: name, parent: parent.lowercased()))
            }
        }
        return missing
    }

    private static func tableNames(on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT name FROM sqlite_master WHERE type = 'table'").all()
            .map { try $0.decode(column: "name", as: String.self) }
    }

    private static func parentTables(of table: String, on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT \"table\" AS parent FROM pragma_foreign_key_list(\(bind: table))").all()
            .map { try $0.decode(column: "parent", as: String.self) }
    }

    private static func columns(of table: String, on sql: any SQLDatabase) async throws -> [String] {
        try await sql.raw("SELECT name FROM pragma_table_info(\(bind: table))").all()
            .map { try $0.decode(column: "name", as: String.self) }
    }
}
