import Fluent
import SQLKit

/// Creates `ChatConversations` and `ChatMessages`, the owner's saved chats with an agent (#862).
///
/// Purely additive and safe to run more than once: no existing row changes.
struct CreateChat: AsyncMigration {
    enum Failure: Error, CustomStringConvertible {
        case tableNameTaken

        var description: String {
            "This database already has its own table named ChatConversations or ChatMessages, so nothing was changed. Rename that table first."
        }
    }

    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        let columns = [
            ChatStore.conversationsSchema: ["ConversationID", "HubID", "Title", "Agent", "CreatedAt", "UpdatedAt"],
            ChatStore.messagesSchema: ["MessageID", "ConversationID", "Author", "Body", "Sources", "Outcome", "Problem", "CreatedAt"],
        ]
        for (table, names) in columns where try await WorkspaceSchemaSQL.tableExists(table, on: sql) {
            for name in names {
                guard try await WorkspaceSchemaSQL.columnExists(name, in: table, on: sql) else { throw Failure.tableNameTaken }
            }
        }
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "ChatConversations" (
                "ConversationID" TEXT NOT NULL PRIMARY KEY,
                "HubID" TEXT NOT NULL REFERENCES "Hubs" ("HubID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Title" TEXT NOT NULL,
                "Agent" TEXT NOT NULL,
                "CreatedAt" TEXT NOT NULL,
                "UpdatedAt" TEXT NOT NULL
            )
            """).run()
        try await sql.raw("""
            CREATE TABLE IF NOT EXISTS "ChatMessages" (
                "MessageID" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                "ConversationID" TEXT NOT NULL
                    REFERENCES "ChatConversations" ("ConversationID") ON DELETE CASCADE ON UPDATE CASCADE,
                "Author" TEXT NOT NULL CHECK ("Author" IN ('owner', 'agent')),
                "Body" TEXT NOT NULL,
                "Sources" TEXT NOT NULL DEFAULT '[]',
                "Outcome" TEXT NOT NULL CHECK ("Outcome" IN ('complete', 'stopped', 'failed')),
                "Problem" TEXT,
                "CreatedAt" TEXT NOT NULL
            )
            """).run()
        try await sql.raw(#"CREATE INDEX IF NOT EXISTS "idx_ChatConversations_Hub" ON "ChatConversations" ("HubID", "UpdatedAt")"#).run()
        try await sql.raw(#"CREATE INDEX IF NOT EXISTS "idx_ChatMessages_Conversation" ON "ChatMessages" ("ConversationID")"#).run()
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else { throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired }
        try await sql.raw(#"DROP TABLE IF EXISTS "ChatMessages""#).run()
        try await sql.raw(#"DROP TABLE IF EXISTS "ChatConversations""#).run()
    }
}
