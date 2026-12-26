import Fluent
import SQLKit
import Vapor

struct UserTablePreviewResponse: Content, Sendable {
    let definition: ValidatedTableDefinition
    let warnings: [String]
    let confirmationToken: String
    let expiresAt: Date
    let status: String
}

struct UserTableCreationResponse: Content, Sendable {
    let table: String
    let backupFileName: String
    let backupSizeBytes: Int64
    let status: String
}

enum UserTableCreationError: Error, CustomStringConvertible {
    case expiredOrUnknownToken
    case backupNotConfigured
    case sqliteDatabaseRequired
    case tableAlreadyExists
    case migrationFailed(String)
    case verificationFailed

    var description: String {
        switch self {
        case .expiredOrUnknownToken: return "The table preview token is unknown or expired."
        case .backupNotConfigured: return "User table creation requires DATABASE_PATH and LIVE_DATABASE_BACKUP_DIRECTORY."
        case .sqliteDatabaseRequired: return "User table creation requires SQLite."
        case .tableAlreadyExists: return "A table with this name already exists; no changes were made."
        case .migrationFailed(let reason): return "The table creation failed: \(reason)"
        case .verificationFailed: return "The table was created but schema verification failed."
        }
    }
}

/// Previews and safely applies a user-defined table after validation and backup.
struct UserTableCreationService: Sendable {
    private struct Approval: Sendable {
        let definition: ValidatedTableDefinition
        let expiresAt: Date
    }

    actor ApprovalStore {
        private var approvals: [String: Approval] = [:]

        func issue(_ definition: ValidatedTableDefinition, token: String, expiresAt: Date) {
            approvals[token] = Approval(definition: definition, expiresAt: expiresAt)
        }

        func consume(_ token: String, now: Date = Date()) -> ValidatedTableDefinition? {
            guard let approval = approvals.removeValue(forKey: token), approval.expiresAt > now else { return nil }
            return approval.definition
        }
    }

    static let tokenLifetime: TimeInterval = 5 * 60
    private let approvals: ApprovalStore
    private let backupConfiguration: LiveDatabaseBackupConfiguration?

    init(
        approvals: ApprovalStore = ApprovalStore(),
        backupConfiguration: LiveDatabaseBackupConfiguration?
    ) {
        self.approvals = approvals
        self.backupConfiguration = backupConfiguration
    }

    func preview(_ request: TableBuilderRequest, using database: Database, now: Date = Date()) async throws -> UserTablePreviewResponse {
        let definition = try TableBuilderContractService().validate(request)
        let schema = try await LiveSchemaService(database: database).inspect()
        guard !schema.tables.contains(where: { $0.name == definition.tableName }) else {
            throw UserTableCreationError.tableAlreadyExists
        }

        let token = UUID().uuidString
        let expiresAt = now.addingTimeInterval(Self.tokenLifetime)
        await approvals.issue(definition, token: token, expiresAt: expiresAt)
        return UserTablePreviewResponse(
            definition: definition,
            warnings: [
                "Preview only: the live database is unchanged.",
                "A verified SQLite backup is created immediately before execution.",
                "A reviewed deletion workflow is available for eligible user-created tables."
            ],
            confirmationToken: token,
            expiresAt: expiresAt,
            status: "preview"
        )
    }

    func execute(confirmationToken: String, using database: Database) async throws -> UserTableCreationResponse {
        guard let definition = await approvals.consume(confirmationToken) else {
            throw UserTableCreationError.expiredOrUnknownToken
        }
        let backup = try await Self.create(definition, using: database, backupConfiguration: backupConfiguration)
        return UserTableCreationResponse(table: definition.tableName, backupFileName: backup.backupFileName, backupSizeBytes: backup.backupSizeBytes, status: "created-and-verified")
    }

    /// Makes the table after a verified backup, and whatever `fill` adds to it, all or nothing.
    static func create(
        _ definition: ValidatedTableDefinition, using database: Database, backupConfiguration: LiveDatabaseBackupConfiguration?,
        fill: @escaping @Sendable (any Database) async throws -> Void = { _ in }
    ) async throws -> LiveDatabaseBackupResult {
        guard let backupConfiguration else { throw UserTableCreationError.backupNotConfigured }
        guard database is SQLDatabase else { throw UserTableCreationError.sqliteDatabaseRequired }

        do {
            return try await VerifiedSchemaChangeExecutor.execute(
                migrationName: "create-user-table-\(definition.tableName)",
                using: database,
                backupConfiguration: backupConfiguration,
                verificationFailureDetails: "The expected table was not found after creation.",
                apply: {
                    try await database.transaction { transaction in
                        guard let sql = transaction as? SQLDatabase else { throw UserTableCreationError.sqliteDatabaseRequired }
                        try await sql.raw(SQLQueryString(Self.buildCreateTableSQL(for: definition))).run()
                        try await RecordLinkTriggers.install(onTableNamed: definition.tableName, database: transaction)
                        try await fill(transaction)
                    }
                },
                verify: {
                    let schema = try await LiveSchemaService(database: database).inspect()
                    return schema.tables.contains { $0.name == definition.tableName }
                }
            )
        } catch let error as VerifiedSchemaChangeExecutionError {
            switch error {
            case .backupNotConfigured:
                throw UserTableCreationError.backupNotConfigured
            case .backupFailed(let reason), .changeFailed(let reason):
                throw UserTableCreationError.migrationFailed(reason)
            case .verificationFailed:
                throw UserTableCreationError.verificationFailed
            }
        }
    }

    /// - Parameter foreignKeys: column name → the table whose `ID` it points at. A record that
    ///   others point at can't be deleted.
    static func buildCreateTableSQL(for definition: ValidatedTableDefinition, foreignKeys: [String: String] = [:]) -> String {
        let columns = definition.columns.map { column in
            var declaration = "\(Self.quote(column.name)) \(column.dataType.rawValue)"
            if column.primaryKey { declaration += " PRIMARY KEY" }
            else if !column.nullable { declaration += " NOT NULL" }
            if column.unique && !column.primaryKey { declaration += " UNIQUE" }
            if let defaultValue = column.defaultValue { declaration += " DEFAULT \(defaultValue)" }
            if let target = foreignKeys[column.name] {
                declaration += " REFERENCES \(Self.quote(target)) (\"ID\") ON DELETE RESTRICT ON UPDATE CASCADE"
            }
            return declaration
        }.joined(separator: ", ")
        return "CREATE TABLE \(Self.quote(definition.tableName)) (\(columns))"
    }

    private static func quote(_ identifier: String) -> String {
        "\"\(identifier.replacingOccurrences(of: "\"", with: "\"\""))\""
    }
}
