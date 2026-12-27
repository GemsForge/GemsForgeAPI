import Fluent
import SQLKit
import Vapor

struct SchemaPageTableResponse: Content, Sendable {
    let name: String
    let columns: [LiveSchemaColumnResponse]
    let supportsServerQuery: Bool
    /// Whether this table's records can be moved to Trash.
    let supportsTrash: Bool

    init(_ table: LiveSchemaTableResponse) {
        name = table.name
        columns = table.columns
        supportsServerQuery = !HubOwnedCustomTablePolicy.liveRecordTables.contains(table.name)
        supportsTrash = HubOwnedCustomTablePolicy.supportsTrash(table)
    }
}

struct SchemaPageTablesResponse: Content, Sendable {
    let tables: [SchemaPageTableResponse]
    let availableTables: [SchemaPageTableResponse]
}

struct SchemaPageRecordsResponse: Content, Sendable {
    let table: SchemaPageTableResponse
    let rows: [[String: String?]]
    let totalCount: Int
    let limit: Int
    let offset: Int
}

struct SchemaPageRecordResponse: Content, Sendable {
    let table: SchemaPageTableResponse
    let row: [String: String?]
}

struct SchemaPageRecordCreationResponse: Content, Sendable {
    let table: String
    let recordID: String
}

enum SchemaPageError: Error, CustomStringConvertible, Equatable {
    case unavailableDatabase
    case tableUnavailable
    case recordUnavailable
    case invalidRecord(String)
    case invalidPropertyValue(String)

    var description: String {
        switch self {
        case .unavailableDatabase: return "Schema pages require the configured SQLite database."
        case .tableUnavailable: return "This table is not available as a Hub-owned schema page."
        case .recordUnavailable: return "The record is unavailable to this Hub."
        case .invalidRecord(let message): return message
        case .invalidPropertyValue(let message): return message
        }
    }
}

/// Reads Hub-scoped record tables with a stable primary key and text HubID.
struct SchemaPageService: Sendable {
    private let database: Database
    private let hubID: String

    init(database: Database, hubID: String) {
        self.database = database
        self.hubID = hubID
    }

    func listTables() async throws -> SchemaPageTablesResponse {
        let schema = try await LiveSchemaService(database: database).inspect()
        let eligibleTables = schema.tables.filter(Self.isSchemaPageTable)
        for table in eligibleTables where HubOwnedCustomTablePolicy.liveRecordTables.contains(table.name) {
            try await registerPageIfNeeded(tableName: table.name)
        }
        let registeredTables = Set(try await TableView.query(on: database)
            .filter(\.$hubID == hubID).all().map(\.tableName))
        return SchemaPageTablesResponse(
            tables: eligibleTables.filter { registeredTables.contains($0.name) }
                .map(SchemaPageTableResponse.init),
            availableTables: eligibleTables.filter { !registeredTables.contains($0.name) }
                .map(SchemaPageTableResponse.init)
        )
    }

    /// Registers an eligible live table as a navigable page. Repeated requests are safe.
    func createPage(tableName: String) async throws -> SchemaPageTableResponse {
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }), Self.isSchemaPageTable(table) else {
            throw SchemaPageError.tableUnavailable
        }
        try await registerPageIfNeeded(tableName: tableName)
        return SchemaPageTableResponse(table)
    }

    private func registerPageIfNeeded(tableName: String) async throws {
        let existing = try await TableView.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName == tableName)
            .first()
        if existing == nil {
            let hasDefault = try await TableView.query(on: database)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == tableName)
                .filter(\.$isDefault == true)
                .first() != nil
            try await TableView(
                hubID: hubID,
                tableName: tableName,
                name: "Gallery",
                viewType: .gallery,
                isDefault: !hasDefault
            ).save(on: database)
        }
    }

    func records(tableName: String, limit requestedLimit: Int, offset requestedOffset: Int) async throws -> SchemaPageRecordsResponse {
        guard let sql = database as? SQLDatabase else { throw SchemaPageError.unavailableDatabase }
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let schemaTable = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(schemaTable),
              let primaryKey = schemaTable.columns.first(where: \.primaryKey)
        else { throw SchemaPageError.tableUnavailable }

        let limit = min(max(requestedLimit, 1), 100)
        let offset = max(requestedOffset, 0)
        let countRow = try await sql.raw(SQLQueryString(
            "SELECT COUNT(*) AS total FROM \(ident: schemaTable.name) WHERE \(ident: "HubID") = \(bind: hubID)"
        )).first()
        let totalCount = try countRow?.decode(column: "total", as: Int.self) ?? 0

        var select = SQLQueryString("SELECT ")
        for (index, column) in schemaTable.columns.enumerated() {
            if index > 0 { select.appendInterpolation(unsafeRaw: ", ") }
            select.appendInterpolation(unsafeRaw: "CASE WHEN ")
            select.appendInterpolation(ident: column.name)
            select.appendInterpolation(unsafeRaw: " IS NULL THEN NULL WHEN typeof(")
            select.appendInterpolation(ident: column.name)
            select.appendInterpolation(unsafeRaw: ") = 'blob' THEN '[Binary data]' ELSE CAST(")
            select.appendInterpolation(ident: column.name)
            select.appendInterpolation(unsafeRaw: " AS TEXT) END AS ")
            select.appendInterpolation(ident: column.name)
        }
        select.appendInterpolation(unsafeRaw: " FROM ")
        select.appendInterpolation(ident: schemaTable.name)
        select.appendInterpolation(unsafeRaw: " WHERE ")
        select.appendInterpolation(ident: "HubID")
        select.appendInterpolation(unsafeRaw: " = ")
        select.appendInterpolation(bind: hubID)
        select.appendInterpolation(unsafeRaw: " ORDER BY ")
        select.appendInterpolation(ident: primaryKey.name)
        select.appendInterpolation(unsafeRaw: " LIMIT ")
        select.appendInterpolation(bind: limit)
        select.appendInterpolation(unsafeRaw: " OFFSET ")
        select.appendInterpolation(bind: offset)

        let rows = try await sql.raw(select).all().map { row in
            var values: [String: String?] = [:]
            for column in schemaTable.columns {
                values[column.name] = try row.decode(column: column.name, as: String?.self)
            }
            return SensitiveFieldMask.maskRow(values, table: schemaTable.name)
        }
        return SchemaPageRecordsResponse(
            table: SchemaPageTableResponse(schemaTable),
            rows: rows,
            totalCount: totalCount,
            limit: limit,
            offset: offset
        )
    }

    /// Reads one exact Hub-owned record by its table primary key.
    func record(tableName: String, recordID: String) async throws -> SchemaPageRecordResponse {
        guard let sql = database as? SQLDatabase else { throw SchemaPageError.unavailableDatabase }
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(table),
              let primaryKey = table.columns.first(where: \.primaryKey)
        else { throw SchemaPageError.tableUnavailable }

        var query = SQLQueryString("SELECT ")
        for (index, column) in table.columns.enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(unsafeRaw: "CASE WHEN ")
            query.appendInterpolation(ident: column.name)
            query.appendInterpolation(unsafeRaw: " IS NULL THEN NULL WHEN typeof(")
            query.appendInterpolation(ident: column.name)
            query.appendInterpolation(unsafeRaw: ") = 'blob' THEN '[Binary data]' ELSE CAST(")
            query.appendInterpolation(ident: column.name)
            query.appendInterpolation(unsafeRaw: " AS TEXT) END AS ")
            query.appendInterpolation(ident: column.name)
        }
        query.appendInterpolation(unsafeRaw: " FROM ")
        query.appendInterpolation(ident: tableName)
        query.appendInterpolation(unsafeRaw: " WHERE ")
        query.appendInterpolation(ident: primaryKey.name)
        query.appendInterpolation(unsafeRaw: " = ")
        if primaryKey.dataType.uppercased().contains("INT"), let integerID = Int64(recordID) {
            query.appendInterpolation(bind: integerID)
        } else if primaryKey.dataType.uppercased().contains("INT") {
            throw SchemaPageError.invalidRecord("Record ID must be a valid integer.")
        } else {
            query.appendInterpolation(bind: recordID)
        }
        query.appendInterpolation(unsafeRaw: " AND ")
        query.appendInterpolation(ident: "HubID")
        query.appendInterpolation(unsafeRaw: " = ")
        query.appendInterpolation(bind: hubID)
        guard let row = try await sql.raw(query).first() else { throw SchemaPageError.invalidRecord("The record is unavailable to this Hub.") }
        var values: [String: String?] = [:]
        for column in table.columns { values[column.name] = try row.decode(column: column.name, as: String?.self) }
        values = SensitiveFieldMask.maskRow(values, table: table.name)
        return SchemaPageRecordResponse(table: SchemaPageTableResponse(table), row: values)
    }

    /// Creates one row using the inspected table contract and assigns its Hub ownership on the server.
    func createRecord(tableName: String, values: [String: PatchJSONValue], createMissingOptions: Bool = false) async throws -> SchemaPageRecordCreationResponse {
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(table),
              let primaryKey = table.columns.first(where: \.primaryKey)
        else { throw SchemaPageError.tableUnavailable }

        if let owned = values.keys.sorted().first(where: {
            HubOwnedCustomTablePolicy.isWorkflowOwned(column: $0, in: table.name)
        }) {
            throw SchemaPageError.invalidRecord("\(owned) is set on the \(HubOwnedCustomTablePolicy.workflowPage(for: table.name)) page.")
        }
        let protected = Set(["HubID"])
        let generatedPrimaryKey = !primaryKey.dataType.uppercased().contains("INT")
        let acceptedColumns = table.columns.filter { !protected.contains($0.name) }
        let knownNames = Set(acceptedColumns.map(\.name))
        let unknown = Set(values.keys).subtracting(knownNames)
        guard unknown.isEmpty else {
            throw SchemaPageError.invalidRecord("Unknown properties: \(unknown.sorted().joined(separator: ", ")).")
        }
        let primaryKeyType = primaryKey.dataType.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let primaryKeyHasBackingIndex = table.indexes.contains {
            $0.name.hasPrefix("sqlite_autoindex_") && $0.columns == [primaryKey.name]
        }
        let generatedIntegerPrimaryKey = primaryKeyType == "INTEGER" && !primaryKeyHasBackingIndex
        let integerPrimaryKey = primaryKeyType.contains("INT")
        if integerPrimaryKey && !generatedIntegerPrimaryKey {
            throw SchemaPageError.invalidRecord(
                "SQLite can generate an integer ID only for an INTEGER PRIMARY KEY column."
            )
        }
        if values.isEmpty && !generatedPrimaryKey && !generatedIntegerPrimaryKey {
            throw SchemaPageError.invalidRecord("At least one property is required.")
        }

        var insertValues = values
        if insertValues[primaryKey.name] != nil {
            throw SchemaPageError.invalidRecord("\(primaryKey.name) is assigned by the server.")
        }
        if generatedPrimaryKey {
            insertValues[primaryKey.name] = .string(UUID().uuidString)
        }
        let allowedNames = Set(acceptedColumns.map(\.name))
        guard Set(insertValues.keys).isSubset(of: allowedNames) else {
            throw SchemaPageError.invalidRecord("The primary key could not be assigned.")
        }
        let insertValuesForWrite = insertValues

        let recordID = try await database.transaction { transaction in
            guard let transactionSQL = transaction as? SQLDatabase else {
                throw SchemaPageError.unavailableDatabase
            }
            let writeValues = try await self.normalizedDefinedProperties(
                insertValuesForWrite,
                tableName: tableName,
                createMissingOptions: createMissingOptions,
                on: transaction
            ).merging(self.timestampValues(tableName: tableName, columns: table.columns.filter { !$0.primaryKey }.map(\.name), creating: true, on: transaction)) { sent, _ in sent }
            for column in acceptedColumns {
                if let value = writeValues[column.name] {
                    try Self.validate(value, for: column)
                } else if !column.nullable && column.defaultValue == nil {
                    if column.primaryKey && generatedIntegerPrimaryKey { continue }
                    throw SchemaPageError.invalidRecord("\(column.name) is required.")
                }
            }
            let suppliedColumns = acceptedColumns.filter { writeValues[$0.name] != nil }
            var query = SQLQueryString("INSERT INTO \(ident: table.name) (")
            for (index, column) in suppliedColumns.enumerated() {
                if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
                query.appendInterpolation(ident: column.name)
            }
            if !suppliedColumns.isEmpty { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(ident: "HubID")
            query.appendInterpolation(unsafeRaw: ") VALUES (")
            for (index, column) in suppliedColumns.enumerated() {
                if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
                try Self.bind(writeValues[column.name]!, to: &query)
            }
            if !suppliedColumns.isEmpty { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(bind: hubID)
            query.appendInterpolation(unsafeRaw: ")")
            let generatedIDValue = writeValues[primaryKey.name]

            try await transactionSQL.raw(query).run()
            if let value = generatedIDValue {
                return try Self.stringValue(value)
            }
            guard let row = try await transactionSQL.raw("SELECT last_insert_rowid() AS id").first() else {
                throw SchemaPageError.invalidRecord("The created record ID could not be read.")
            }
            return String(try row.decode(column: "id", as: Int64.self))
        }
        return SchemaPageRecordCreationResponse(table: table.name, recordID: recordID)
    }

    /// Updates one or more non-key properties on an existing record owned by this Hub.
    func updateRecord(tableName: String, recordID: String, values: [String: PatchJSONValue], createMissingOptions: Bool = false) async throws {
        guard database is SQLDatabase else { throw SchemaPageError.unavailableDatabase }
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(table),
              let primaryKey = table.columns.first(where: \.primaryKey)
        else { throw SchemaPageError.tableUnavailable }

        guard !values.isEmpty else { throw SchemaPageError.invalidRecord("At least one property is required.") }
        // A masked value shown by the record view is never written back over the stored one (#676).
        let values = SensitiveFieldMask.unmaskedWrites(values, table: table.name)
        guard !values.isEmpty else {
            guard try await containsRecord(recordID, in: tableName) else { throw SchemaPageError.recordUnavailable }
            return
        }
        let protectedColumns = Set(["HubID", primaryKey.name])
        let columnsByName = Dictionary(uniqueKeysWithValues: table.columns.map { ($0.name, $0) })
        let unknown = Set(values.keys).subtracting(columnsByName.keys)
        guard unknown.isEmpty else {
            throw SchemaPageError.invalidRecord("Unknown properties: \(unknown.sorted().joined(separator: ", ")).")
        }
        if let protected = Set(values.keys).intersection(protectedColumns).sorted().first {
            throw SchemaPageError.invalidRecord("\(protected) cannot be changed.")
        }
        if let owned = values.keys.sorted().first(where: {
            HubOwnedCustomTablePolicy.isWorkflowOwned(column: $0, in: table.name)
        }) {
            throw SchemaPageError.invalidRecord("\(owned) is set on the \(HubOwnedCustomTablePolicy.workflowPage(for: table.name)) page.")
        }

        let updateValue = try await database.transaction { transaction in
            guard let transactionSQL = transaction as? SQLDatabase else {
                throw SchemaPageError.unavailableDatabase
            }
            let writeValues = try await self.normalizedDefinedProperties(
                values,
                tableName: tableName,
                createMissingOptions: createMissingOptions,
                on: transaction,
                isCurrentValue: { columnName, text in
                    var query = SQLQueryString("SELECT 1 FROM \(ident: tableName) WHERE \(ident: "HubID") = \(bind: self.hubID) AND \(ident: columnName) = \(bind: text) AND \(ident: primaryKey.name) = ")
                    try Self.appendRecordID(recordID, column: primaryKey, to: &query)
                    return try await transactionSQL.raw(query).first() != nil
                }
            ).merging(self.timestampValues(tableName: tableName, columns: table.columns.filter { !$0.primaryKey }.map(\.name), creating: false, on: transaction)) { _, now in now }
            for (name, value) in writeValues {
                if let column = columnsByName[name] { try Self.validate(value, for: column) }
            }
            do {
                try await TablePropertyService(database: transaction, hubID: self.hubID)
                    .validateRelationUpdates(tableName: tableName, recordID: recordID, values: writeValues)
            } catch let error as TablePropertyServiceError {
                if case .invalidDefinition(let message) = error {
                    throw SchemaPageError.invalidPropertyValue(message)
                }
                throw error
            }
            var query = SQLQueryString("UPDATE \(ident: table.name) SET ")
            for (index, name) in writeValues.keys.sorted().enumerated() {
                if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
                query.appendInterpolation(ident: name)
                query.appendInterpolation(unsafeRaw: " = ")
                let column = columnsByName[name]!
                try Self.bind(Self.databaseValue(writeValues[name]!, for: column), to: &query)
            }
            query.appendInterpolation(unsafeRaw: " WHERE ")
            query.appendInterpolation(ident: primaryKey.name)
            query.appendInterpolation(unsafeRaw: " = ")
            if primaryKey.dataType.uppercased().contains("INT") {
                guard let integerID = Int64(recordID) else {
                    throw SchemaPageError.invalidRecord("Record ID must be a valid integer.")
                }
                query.appendInterpolation(bind: integerID)
            } else {
                query.appendInterpolation(bind: recordID)
            }
            query.appendInterpolation(unsafeRaw: " AND ")
            query.appendInterpolation(ident: "HubID")
            query.appendInterpolation(unsafeRaw: " = ")
            query.appendInterpolation(bind: hubID)
            query.appendInterpolation(unsafeRaw: " RETURNING ")
            query.appendInterpolation(ident: primaryKey.name)
            return try await transactionSQL.raw(query).first()
        }
        guard updateValue != nil else { throw SchemaPageError.recordUnavailable }
    }

    /// Replaces an image FileMetadata reference and its ownership in one transaction.
    func updateImageReference(tableName: String, recordID: String, columnName: String, fileMetadataID: String?) async throws {
        guard database is SQLDatabase else { throw SchemaPageError.unavailableDatabase }
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(table),
              let primaryKey = table.columns.first(where: \.primaryKey),
              let column = table.columns.first(where: { $0.name == columnName }),
              columnName != "HubID", !column.primaryKey, !column.dataType.uppercased().contains("BLOB")
        else { throw SchemaPageError.tableUnavailable }
        guard !HubOwnedCustomTablePolicy.isWorkflowOwned(column: columnName, in: table.name) else {
            throw SchemaPageError.invalidRecord("Change \(columnName) on the \(HubOwnedCustomTablePolicy.workflowPage(for: table.name)) page.")
        }

        let trimmedID = fileMetadataID?.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedID = trimmedID?.isEmpty == false ? trimmedID : nil
        if normalizedID == nil && !column.nullable {
            throw SchemaPageError.invalidRecord("\(columnName) cannot be empty.")
        }

        try await database.transaction { transaction in
            guard let sql = transaction as? SQLDatabase else { throw SchemaPageError.unavailableDatabase }
            var read = SQLQueryString("SELECT \(ident: columnName) AS \(ident: "currentValue") FROM \(ident: tableName) WHERE \(ident: primaryKey.name) = ")
            try Self.appendRecordID(recordID, column: primaryKey, to: &read)
            read.appendInterpolation(unsafeRaw: " AND \"HubID\" = ")
            read.appendInterpolation(bind: hubID)
            guard let row = try await sql.raw(read).first() else { throw SchemaPageError.recordUnavailable }
            let oldMetadataID = try row.decode(column: "currentValue", as: String?.self)

            if let normalizedID {
                guard let metadata = try await FileMetadataService(database: transaction, hubID: hubID).find(id: normalizedID),
                      metadata.mimeType.lowercased().hasPrefix("image/")
                else { throw SchemaPageError.invalidRecord("The referenced file must be an image in this Hub.") }
            }
            try await AttachmentReferenceService(database: transaction, hubID: hubID).replace(
                oldMetadataID: oldMetadataID,
                newMetadataID: normalizedID,
                ownerType: tableName,
                ownerID: recordID
            )

            var update = SQLQueryString("UPDATE \(ident: tableName) SET \(ident: columnName) = ")
            if let normalizedID { update.appendInterpolation(bind: normalizedID) }
            else { update.appendInterpolation(unsafeRaw: "NULL") }
            for (name, value) in try await self.timestampValues(tableName: tableName, columns: table.columns.filter { !$0.primaryKey }.map(\.name), creating: false, on: transaction) where name != columnName {
                update.appendInterpolation(unsafeRaw: ", ")
                update.appendInterpolation(ident: name)
                update.appendInterpolation(unsafeRaw: " = ")
                try Self.bind(value, to: &update)
            }
            update.appendInterpolation(unsafeRaw: " WHERE ")
            update.appendInterpolation(ident: primaryKey.name)
            update.appendInterpolation(unsafeRaw: " = ")
            try Self.appendRecordID(recordID, column: primaryKey, to: &update)
            update.appendInterpolation(unsafeRaw: " AND \"HubID\" = ")
            update.appendInterpolation(bind: hubID)
            try await sql.raw(update).run()
        }
    }

    /// Confirms a record identifier belongs to this Hub before it is persisted as workspace selection.
    func containsRecord(_ recordID: String, in tableName: String) async throws -> Bool {
        guard let sql = database as? SQLDatabase else { throw SchemaPageError.unavailableDatabase }
        let schema = try await LiveSchemaService(database: database).inspect()
        guard let table = schema.tables.first(where: { $0.name == tableName }),
              Self.isSchemaPageTable(table),
              let primaryKey = table.columns.first(where: \.primaryKey)
        else { return false }

        let query: SQLQueryString
        if primaryKey.dataType.uppercased().contains("INT") {
            guard let integerID = Int64(recordID) else { return false }
            query = SQLQueryString(
                "SELECT 1 AS \(ident: "present") FROM \(ident: table.name) WHERE \(ident: primaryKey.name) = \(bind: integerID) AND \(ident: "HubID") = \(bind: hubID) LIMIT 1"
            )
        } else {
            query = SQLQueryString(
                "SELECT 1 AS \(ident: "present") FROM \(ident: table.name) WHERE \(ident: primaryKey.name) = \(bind: recordID) AND \(ident: "HubID") = \(bind: hubID) LIMIT 1"
            )
        }
        return try await sql.raw(query).first() != nil
    }

    static func isSchemaPageTable(_ table: LiveSchemaTableResponse) -> Bool {
        guard !HubOwnedCustomTablePolicy.tablesWithDedicatedCollections.contains(table.name) else { return false }
        guard HubOwnedCustomTablePolicy.isEligible(table) else { return false }
        let primaryKeys = table.columns.filter(\.primaryKey)
        guard primaryKeys.count == 1,
              let hubID = table.columns.first(where: { $0.name == "HubID" }),
              !hubID.primaryKey
        else { return false }
        let type = hubID.dataType.uppercased()
        guard type.contains("TEXT") || type.contains("CHAR") || type.contains("CLOB") else { return false }
        return HubOwnedCustomTablePolicy.liveRecordTables.contains(table.name) || !hubID.nullable
    }

    private static func validate(_ value: PatchJSONValue, for column: LiveSchemaColumnResponse) throws {
        if case .null = value {
            guard column.nullable else { throw SchemaPageError.invalidRecord("\(column.name) cannot be empty.") }
            return
        }
        let type = column.dataType.uppercased()
        if type.contains("INT") {
            guard let text = try? stringValue(value), Int64(text) != nil else {
                throw SchemaPageError.invalidRecord("\(column.name) must be a valid \(column.dataType) value.")
            }
        } else if ["REAL", "FLOAT", "DOUBLE", "NUMERIC", "DECIMAL"].contains(where: type.contains) {
            guard let text = try? stringValue(value), Double(text) != nil else {
                throw SchemaPageError.invalidRecord("\(column.name) must be a valid \(column.dataType) value.")
            }
        } else if type.contains("BOOL") {
            guard let text = try? stringValue(value), ["0", "1", "true", "false"].contains(text.lowercased()) else {
                throw SchemaPageError.invalidRecord("\(column.name) must be a valid boolean value.")
            }
        } else if type.contains("BLOB") {
            throw SchemaPageError.invalidRecord("\(column.name) does not accept binary data through this endpoint.")
        } else if case .string(let text) = value, text.isEmpty, !column.nullable, column.defaultValue == nil {
            throw SchemaPageError.invalidRecord("\(column.name) is required.")
        }
    }

    static func stringValue(_ value: PatchJSONValue) throws -> String {
        switch value {
        case .null: return ""
        case .string(let text): return text
        case .strings: throw SchemaPageError.invalidPropertyValue("Expected a single value for this property.")
        case .number(let number):
            if let integer = Int64(exactly: number) { return String(integer) }
            return String(number)
        case .bool(let bool): return bool ? "1" : "0"
        }
    }

    private static func databaseValue(_ value: PatchJSONValue, for column: LiveSchemaColumnResponse) -> PatchJSONValue {
        guard column.dataType.uppercased().contains("BOOL") else { return value }
        switch value {
        case .null: return .null
        case .bool: return value
        case .number(let number): return .bool(number != 0)
        case .string(let text): return .bool(["1", "true"].contains(text.lowercased()))
        case .strings: return value
        }
    }

    private static func bind(_ value: PatchJSONValue, to query: inout SQLQueryString) throws {
        switch value {
        case .null: query.appendInterpolation(bind: Optional<String>.none)
        case .string(let text): query.appendInterpolation(bind: text)
        case .number(let number): query.appendInterpolation(bind: number)
        case .bool(let bool): query.appendInterpolation(bind: bool ? 1 : 0)
        case .strings: throw SchemaPageError.invalidPropertyValue("An array value is only valid for a MultiSelect property.")
        }
    }

    /// The current time for the table's Created time and Last edited time properties (#564). A create
    /// keeps a time the client sends, so a CSV import can carry earlier ones; an update never does.
    /// - Parameter tableColumns: the table's columns without its primary key, which is never replaced.
    func timestampValues(tableName: String, columns tableColumns: [String], creating: Bool, on database: any Database) async throws -> [String: PatchJSONValue] {
        var types = [TableColumnPropertyType.lastEditedTime.rawValue]
        if creating { types.append(TableColumnPropertyType.createdTime.rawValue) }
        let columns = try await TableColumnDefinition.query(on: database).field(\.$columnName)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName)
            .filter(\.$propertyType ~~ types).all().map(\.columnName)
            .filter { tableColumns.contains($0) && $0 != "HubID" && !HubOwnedCustomTablePolicy.isWorkflowOwned(column: $0, in: tableName) }
        let now = PatchJSONValue.string(ISO8601DateFormatter().string(from: Date()))
        return Dictionary(columns.map { ($0, now) }, uniquingKeysWith: { first, _ in first })
    }

    /// - Parameter isCurrentValue: whether the record already holds this text in this column. Such a value
    ///   is always accepted, even when it can't be an option (#564).
    private func normalizedDefinedProperties(
        _ values: [String: PatchJSONValue],
        tableName: String,
        createMissingOptions: Bool,
        on database: any Database,
        isCurrentValue: (_ columnName: String, _ text: String) async throws -> Bool = { _, _ in false }
    ) async throws -> [String: PatchJSONValue] {
        var result = values
        for (columnName, value) in values {
            // Only the fields used here, so records can still be saved before the #564 migration has run.
            guard let definition = try await TableColumnDefinition.query(on: database)
                .field(\.$id).field(\.$propertyType).field(\.$optionsJSON)
                .filter(\.$hubID == hubID)
                .filter(\.$tableName == tableName)
                .filter(\.$columnName == columnName)
                .first(),
                  let propertyType = TableColumnPropertyType(rawValue: definition.propertyType) else { continue }
            let options: [TableColumnOption]
            do { options = try TableColumnDefinitionService.validateOptions(definition.options()) }
            catch let error as TableColumnDefinitionError {
                throw SchemaPageError.invalidPropertyValue(error.description)
            }
            switch propertyType {
            case .title, .text, .url, .email, .phone, .number, .checkbox, .date, .files,
                 .createdTime, .lastEditedTime, .relation, .rollup, .plain:
                // These types change how a value is shown and edited, not what may be stored (#564).
                continue
            case .multiSelect:
                let incoming: [String]
                switch value {
                case .null:
                    result[columnName] = .null
                    continue
                case .string(let text): incoming = MultiSelectValueCodec.decode(text)
                case .strings(let items): incoming = items
                default:
                    throw SchemaPageError.invalidPropertyValue("\(columnName) must be a semicolon-delimited string or an array of strings.")
                }
                var tokens = MultiSelectValueCodec.decode(MultiSelectValueCodec.encode(incoming))
                var normalizedOptions = options
                let known = Set(options.map { $0.value.precomposedStringWithCanonicalMapping })
                let missing = tokens.filter { !known.contains($0.precomposedStringWithCanonicalMapping) }
                // Without any options yet, a value stays free text, as it was before the column had a type.
                if !missing.isEmpty, !createMissingOptions, !options.isEmpty {
                    // Older text can differ from its encoded form, as `red; blue` does.
                    if case .string(let text) = value, try await isCurrentValue(columnName, text) { continue }
                    let encoded = MultiSelectValueCodec.encode(incoming)
                    if try await isCurrentValue(columnName, encoded) {
                        result[columnName] = .string(encoded)
                        continue
                    }
                }
                guard missing.isEmpty || createMissingOptions || options.isEmpty else {
                    throw SchemaPageError.invalidPropertyValue("Unknown \(columnName) option(s): \(missing.joined(separator: ", ")).")
                }
                if !missing.isEmpty, createMissingOptions {
                    normalizedOptions.append(contentsOf: missing.map { TableColumnOption(value: $0, color: nil) })
                    do { normalizedOptions = try TableColumnDefinitionService.validateOptions(normalizedOptions) }
                    catch let error as TableColumnDefinitionError { throw SchemaPageError.invalidPropertyValue(error.description) }
                    definition.optionsJSON = try TableColumnDefinitionService.encodeOptions(normalizedOptions)
                    try await definition.save(on: database)
                }
                let optionOrder = Dictionary(uniqueKeysWithValues: normalizedOptions.enumerated().map { ($1.value.precomposedStringWithCanonicalMapping, $0) })
                tokens = tokens.sorted { (optionOrder[$0.precomposedStringWithCanonicalMapping] ?? Int.max) < (optionOrder[$1.precomposedStringWithCanonicalMapping] ?? Int.max) }
                result[columnName] = .string(MultiSelectValueCodec.encode(tokens))
            case .select, .status:
                // A column typed from how it already looked has no options, so any value it held before stays valid.
                if options.isEmpty { continue }
                if case .null = value {
                    result[columnName] = .null
                    continue
                }
                let input: String
                switch value {
                case .string(let text): input = text
                // A Select picked for a number column has numeric options.
                case .number: input = try Self.stringValue(value)
                default: throw SchemaPageError.invalidPropertyValue("\(columnName) must be one option or null.")
                }
                let normalized = input.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
                guard options.contains(where: { $0.value.precomposedStringWithCanonicalMapping == normalized }) else {
                    if try await isCurrentValue(columnName, input) { continue }
                    throw SchemaPageError.invalidPropertyValue("Unknown \(columnName) option: \(normalized).")
                }
                result[columnName] = .string(normalized)
            }
        }
        return result
    }

    private static func appendRecordID(_ recordID: String, column: LiveSchemaColumnResponse, to query: inout SQLQueryString) throws {
        if column.dataType.uppercased().contains("INT") {
            guard let integerID = Int64(recordID) else {
                throw SchemaPageError.invalidRecord("Record ID must be a valid integer.")
            }
            query.appendInterpolation(bind: integerID)
        } else {
            query.appendInterpolation(bind: recordID)
        }
    }
}
