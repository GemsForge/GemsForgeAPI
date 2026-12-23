import Fluent
import Foundation
import SQLKit

/// The `AFTER DELETE` trigger that removes a deleted record's links (#700).
///
/// `RecordLinks` can't have a foreign key to a record, so each record table gets one trigger that
/// does what `ON DELETE CASCADE` would. It runs for every delete: a service, Trash or plain SQL.
/// `SQLiteTableRebuild` keeps it. `DROP TABLE` never fires it, so a rebuild removes no links and the
/// table-drop workflow deletes a dropped table's links itself.
enum RecordLinkTriggers {
    static let prefix = "trg_RecordLinks_"

    static func name(for table: String) -> String {
        "\(prefix)\(table)_AfterDelete"
    }

    /// The table's one primary key when its records can be linked, or nil when they can't.
    static func recordKey(of table: LiveSchemaTableResponse) -> LiveSchemaColumnResponse? {
        let keys = table.columns.filter(\.primaryKey)
        guard HubOwnedCustomTablePolicy.isEligible(table), keys.count == 1 else { return nil }
        return keys[0]
    }

    /// Adds the trigger to a table whose records can be linked. Does nothing for any other table,
    /// when the trigger is already there, or before the `CreateRecordLinks` migration has run.
    static func install(on table: LiveSchemaTableResponse, using sql: any SQLDatabase) async throws {
        guard let key = recordKey(of: table),
              try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql) else { return }
        try await sql.raw(SQLQueryString(statement(table: table.name, key: key.name))).run()
    }

    /// Looks the table up and adds its trigger. The table builder and the Notion import call it
    /// right after they create a table.
    static func install(onTableNamed name: String, database: any Database) async throws {
        guard let sql = database as? SQLDatabase,
              let table = try await LiveSchemaService(database: database).inspect().tables.first(where: { $0.name == name })
        else { return }
        try await install(on: table, using: sql)
    }

    static func removeAll(using sql: any SQLDatabase) async throws {
        let names = try await sql.raw("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()
            .map { try $0.decode(column: "name", as: String.self) }
        for name in names where name.hasPrefix(prefix) {
            try await sql.raw("DROP TRIGGER \(ident: name)").run()
        }
    }

    /// One trigger covers every hub: a record ID is unique in its table, and each hub registers the
    /// table under its own `TableID`.
    static func statement(table: String, key: String) -> String {
        let tableIDs = "(SELECT \"TableID\" FROM \"Tables\" WHERE \"PhysicalName\" = \(literal(table)))"
        let recordID = "CAST(OLD.\(quote(key)) AS TEXT)"
        return """
            CREATE TRIGGER IF NOT EXISTS \(quote(name(for: table))) AFTER DELETE ON \(quote(table)) FOR EACH ROW
            BEGIN
                DELETE FROM "RecordLinks" WHERE "SourceRecordID" = \(recordID) AND "SourceTableID" IN \(tableIDs);
                DELETE FROM "RecordLinks" WHERE "TargetRecordID" = \(recordID) AND "TargetTableID" IN \(tableIDs);
            END
            """
    }

    private static func quote(_ identifier: String) -> String {
        "\"\(identifier.replacingOccurrences(of: "\"", with: "\"\""))\""
    }

    private static func literal(_ text: String) -> String {
        "'\(text.replacingOccurrences(of: "'", with: "''"))'"
    }
}
