import Fluent
import Foundation
import SQLKit
import Vapor

struct UserTableFieldRequest: Content, Sendable {
    let tableID: String
    /// The name shown for the field. The column's own name is made from it.
    let name: String
    let propertyType: TableColumnPropertyType
}

struct UserTableFieldPreviewResponse: Content, Sendable {
    let tableID: String
    let tableTitle: String
    let name: String
    let columnName: String
    let propertyType: TableColumnPropertyType
    let dataType: SQLiteColumnType
    let warnings: [String]
    let confirmationToken: String
    let expiresAt: Date
    let status: String
}

struct UserTableFieldCreationResponse: Content, Sendable {
    let tableID: String
    let columnName: String
    let backupFileName: String
    let backupSizeBytes: Int64
    let status: String
}

/// Previews and safely adds one field to a table the owner created (#673).
///
/// It follows the table builder's order: preview, a five-minute approval that works once, a verified
/// backup, then the change. The column and its property type are saved in one transaction, so a
/// failure leaves neither. The new column is always optional, so existing records stay valid.
struct UserTableFieldService: Sendable {
    private struct Approval: Sendable {
        let hubID: String
        let request: UserTableFieldRequest
        let expiresAt: Date
    }

    private actor ApprovalStore {
        private var approvals: [String: Approval] = [:]

        func issue(_ approval: Approval, token: String, now: Date) {
            approvals = approvals.filter { $0.value.expiresAt > now }
            approvals[token] = approval
        }

        /// Another hub's token is refused and left for its owner.
        func consume(_ token: String, hubID: String, now: Date) -> UserTableFieldRequest? {
            guard let approval = approvals[token], approval.hubID == hubID else { return nil }
            approvals[token] = nil
            return approval.expiresAt > now ? approval.request : nil
        }
    }

    private struct CheckedField {
        let table: LiveSchemaTableResponse
        let title: String
        let name: String
        let columnName: String
        let dataType: SQLiteColumnType
    }

    static let tokenLifetime: TimeInterval = 5 * 60

    /// How each type a field can start with is stored. Relations have their own preview, and the
    /// remaining types are set from the table once the field exists.
    static let storage: [TableColumnPropertyType: SQLiteColumnType] = [
        .text: .text, .url: .text, .email: .text, .phone: .text, .date: .text,
        .select: .text, .multiSelect: .text, .status: .text, .number: .real, .checkbox: .integer,
    ]

    private let approvals = ApprovalStore()
    private let backupConfiguration: LiveDatabaseBackupConfiguration?

    init(backupConfiguration: LiveDatabaseBackupConfiguration?) {
        self.backupConfiguration = backupConfiguration
    }

    func preview(_ request: UserTableFieldRequest, hubID: String, using database: any Database, now: Date = Date()) async throws -> UserTableFieldPreviewResponse {
        let field = try await check(request, hubID: hubID, on: database)
        let token = UUID().uuidString
        let expiresAt = now.addingTimeInterval(Self.tokenLifetime)
        await approvals.issue(Approval(hubID: hubID, request: request, expiresAt: expiresAt), token: token, now: now)
        return UserTableFieldPreviewResponse(
            tableID: request.tableID,
            tableTitle: field.title,
            name: field.name,
            columnName: field.columnName,
            propertyType: request.propertyType,
            dataType: field.dataType,
            warnings: [
                "Preview only: the live database is unchanged.",
                "A verified SQLite backup is created immediately before the field is added.",
                "Existing records start with this field empty.",
            ],
            confirmationToken: token,
            expiresAt: expiresAt,
            status: "preview"
        )
    }

    func execute(confirmationToken: String, hubID: String, using database: any Database, now: Date = Date()) async throws -> UserTableFieldCreationResponse {
        guard let request = await approvals.consume(confirmationToken, hubID: hubID, now: now) else {
            throw Abort(.conflict, reason: "The field preview is unknown or expired. Preview it again.")
        }
        // The table can have changed since the preview.
        let field = try await check(request, hubID: hubID, on: database)
        do {
            let backup = try await VerifiedSchemaChangeExecutor.execute(
                migrationName: "add-field-\(field.table.name)-\(field.columnName)",
                using: database,
                backupConfiguration: backupConfiguration,
                verificationFailureDetails: "The new column was not found after it was added.",
                apply: {
                    try await database.transaction { transaction in
                        guard let sql = transaction as? any SQLDatabase else { throw LiveSchemaError.sqliteDatabaseRequired }
                        try await sql.raw("""
                            ALTER TABLE \(ident: field.table.name) ADD COLUMN \(ident: field.columnName) \(unsafeRaw: field.dataType.rawValue)
                            """).run()
                        _ = try await TableColumnDefinitionService(database: transaction, hubID: hubID).save(
                            tableName: field.table.name, columnName: field.columnName,
                            input: TableColumnDefinitionRequest(propertyType: request.propertyType, options: [], displayName: field.name)
                        )
                    }
                },
                verify: {
                    try await LiveSchemaService(database: database).inspect().tables
                        .first { $0.name == field.table.name }?.columns.contains { $0.name == field.columnName } ?? false
                }
            )
            return UserTableFieldCreationResponse(
                tableID: request.tableID, columnName: field.columnName,
                backupFileName: backup.backupFileName, backupSizeBytes: backup.backupSizeBytes, status: "added-and-verified"
            )
        } catch let error as VerifiedSchemaChangeExecutionError {
            switch error {
            case .backupNotConfigured:
                throw Abort(.serviceUnavailable, reason: "Adding a field requires DATABASE_PATH and LIVE_DATABASE_BACKUP_DIRECTORY.")
            case .backupFailed(let reason), .changeFailed(let reason):
                throw Abort(.unprocessableEntity, reason: "The field was not added: \(reason)")
            case .verificationFailed:
                throw Abort(.unprocessableEntity, reason: "The field was added but could not be verified.")
            }
        }
    }

    private func check(_ request: UserTableFieldRequest, hubID: String, on database: any Database) async throws -> CheckedField {
        let row = try await WorkspaceRules.table(request.tableID, hubID: hubID, on: database)
        guard let table = try await LiveSchemaService(database: database).inspect().tables.first(where: { $0.name == row.physicalName }),
              HubOwnedCustomTablePolicy.isDropEligible(table) else {
            throw Abort(.unprocessableEntity, reason: "\(row.title) is a built-in table, so its fields can't be added here.")
        }
        guard table.columns.count < TableBuilderContractService.maximumColumns else {
            throw Abort(.unprocessableEntity, reason: "\(row.title) already has \(TableBuilderContractService.maximumColumns) columns, the most a table can have.")
        }
        guard let dataType = Self.storage[request.propertyType] else {
            throw Abort(.unprocessableEntity, reason: "A new field can't start as \(request.propertyType.rawValue).")
        }
        let name = try WorkspaceRules.requireText(request.name, label: "Field name", maxLength: 100)
        let columnName: String
        do {
            // The table builder's own rules decide which column names are safe and which are reserved.
            columnName = try TableBuilderContractService().validate(TableBuilderRequest(tableName: "Field", columns: [
                TableBuilderColumnRequest(
                    name: Self.columnName(for: name), dataType: dataType, nullable: true,
                    defaultValue: nil, primaryKey: false, unique: false
                ),
            ])).columns.last?.name ?? ""
        } catch let error as TableBuilderContractService.ValidationError {
            if case .reservedColumn = error { throw Abort(.unprocessableEntity, reason: "Every table already has \(name). Choose another name.") }
            throw Abort(.unprocessableEntity, reason: "Start the field name with a letter.")
        }
        guard try await !isTaken(name, columnName: columnName, in: table, hubID: hubID, on: database) else {
            throw Abort(.conflict, reason: "\(row.title) already has a field named \(name).")
        }
        return CheckedField(table: table, title: row.title, name: name, columnName: columnName, dataType: dataType)
    }

    /// `Due date` → `DueDate`.
    static func columnName(for name: String) -> String {
        name.split { !$0.isLetter && !$0.isNumber }
            .map { $0.prefix(1).uppercased() + $0.dropFirst() }
            .joined()
    }

    /// Whether a column, a name shown for one, a lookup or a relation on the table already uses the name.
    private func isTaken(_ name: String, columnName: String, in table: LiveSchemaTableResponse, hubID: String, on database: any Database) async throws -> Bool {
        let wanted = name.lowercased()
        if table.columns.contains(where: { $0.name.lowercased() == columnName.lowercased() }) { return true }
        let definitions = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table.name).all()
        if definitions.contains(where: { $0.displayName?.lowercased() == wanted }) { return true }
        let properties = try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table.name).all()
        if properties.contains(where: { $0.name.lowercased() == wanted }) { return true }
        return try await RecordLinkService.relationNames(on: table.name, hubID: hubID, database: database).contains(wanted)
    }
}
