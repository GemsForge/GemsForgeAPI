import Fluent
import Foundation
import SQLKit

struct TableColumnDefinitionService: Sendable {
    let database: any Database
    let hubID: String

    func definitions(tableName: String) async throws -> [TableColumnDefinitionResponse] {
        let rows = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName == tableName)
            .all()
        return try rows.map(TableColumnDefinitionResponse.init(model:))
    }

    func definition(tableName: String, columnName: String, on database: (any Database)? = nil) async throws -> TableColumnDefinition? {
        try await TableColumnDefinition.query(on: database ?? self.database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName == tableName)
            .filter(\.$columnName == columnName)
            .first()
    }

    func save(tableName: String, columnName: String, input: TableColumnDefinitionRequest) async throws -> TableColumnDefinitionWriteResponse {
        guard database is SQLDatabase else { throw TableColumnDefinitionError.unavailableDatabase }
        let requested = input.propertyType.resolvingPlain(input.displayFormat)
        if input.propertyType == .plain {
            guard input.options.isEmpty, (input.renames ?? []).isEmpty else {
                throw TableColumnDefinitionError.invalidOption("A Plain column has a display format and no options.")
            }
            guard input.displayFormat != nil else {
                throw TableColumnDefinitionError.invalidOption("A Plain column needs a display format.")
            }
        }
        guard requested.type.usesOptions || (input.options.isEmpty && (input.renames ?? []).isEmpty) else {
            throw TableColumnDefinitionError.invalidOption("A \(requested.type.rawValue) property has no options.")
        }
        // Older clients could send a format with an option type; it has never had an effect there.
        if let format = requested.format, !requested.type.usesOptions,
           requested.type != .number || (format != .currency && format != .percent) {
            throw TableColumnDefinitionError.invalidOption("Only a Number property has a display format, and it is Currency or Percent.")
        }
        let displayName = try Self.validateLabel(input.displayName, named: "A property name", limit: 100)
        let icon = try Self.validateLabel(input.icon, named: "An icon name", limit: 64)

        let link = try await PropertyDefinitionLinks(hubID: hubID).definition(tableName: tableName, columnName: columnName, on: database)
        if let link, link.kind == TablePropertyKind.lookup.rawValue {
            guard requested.type == .rollup else {
                throw TableColumnDefinitionError.invalidColumn("\"\(link.name)\" is a lookup, so its type can't change.")
            }
            let model = try await definition(tableName: tableName, columnName: columnName)
                ?? TableColumnDefinition(hubID: hubID, tableName: tableName, columnName: columnName, propertyType: .rollup, options: [])
            model.propertyType = TableColumnPropertyType.rollup.rawValue
            model.propertyDefinitionID = link.id
            if let displayName { model.displayName = displayName.isEmpty ? nil : displayName }
            if let icon { model.icon = icon.isEmpty ? nil : icon }
            try await model.save(on: database)
            return TableColumnDefinitionWriteResponse(definition: try TableColumnDefinitionResponse(model: model), rowsChanged: 0)
        }

        let schema = try await LiveSchemaService(database: database).inspect()
        let referenceValidator = SQLiteSchemaReferenceValidator(schema: schema)
        let column: LiveSchemaColumnResponse
        let table: LiveSchemaTableResponse
        do {
            column = try referenceValidator.validateColumn(named: columnName, inTable: tableName)
            table = try referenceValidator.validateTable(named: tableName)
        } catch let error as SQLiteSchemaReferenceValidationError {
            throw TableColumnDefinitionError.invalidColumn(error.description)
        }
        try await validateType(requested.type, column: column, table: table, relation: link)
        let normalizedOptions = try Self.validateOptions(input.options)
        let renames = try Self.validateRenames(input.renames ?? [], existing: try await definition(tableName: tableName, columnName: columnName)?.options() ?? [], updated: normalizedOptions)

        let rowsChanged = try await database.transaction { transaction -> Int in
            guard let transactionSQL = transaction as? SQLDatabase else {
                throw TableColumnDefinitionError.unavailableDatabase
            }
            let existing = try await self.definition(tableName: tableName, columnName: columnName, on: transaction)
            let model: TableColumnDefinition
            if let existing {
                model = existing
                model.propertyType = requested.type.rawValue
                model.optionsJSON = try Self.encodeOptions(normalizedOptions)
            } else {
                model = try TableColumnDefinition(
                    hubID: self.hubID,
                    tableName: tableName,
                    columnName: columnName,
                    propertyType: requested.type,
                    options: normalizedOptions
                )
            }
            model.displayFormat = requested.format?.rawValue
            model.propertyDefinitionID = link?.id
            if let displayName { model.displayName = displayName.isEmpty ? nil : displayName }
            if let icon { model.icon = icon.isEmpty ? nil : icon }
            if [.date, .createdTime, .lastEditedTime].contains(requested.type) {
                if let dateFormat = input.dateFormat { model.dateFormat = dateFormat.rawValue }
                if let includesTime = input.includesTime { model.includesTime = includesTime }
            } else {
                model.dateFormat = nil
                model.includesTime = nil
            }
            if existing == nil { try await model.create(on: transaction) }
            else { try await model.update(on: transaction) }

            guard !renames.isEmpty else { return 0 }
            guard table.columns.contains(where: { $0.name == "HubID" }),
                  let primaryKey = table.columns.first(where: \.primaryKey) else {
                throw TableColumnDefinitionError.invalidColumn("Table \"\(tableName)\" must have a HubID column and a primary key to rename stored options.")
            }
            let select = SQLQueryString("SELECT \(ident: primaryKey.name) AS \(ident: "recordID"), \(ident: columnName) AS \(ident: "value") FROM \(ident: tableName) WHERE \(ident: "HubID") = \(bind: self.hubID)")
            let records = try await transactionSQL.raw(select).all()
            var changed = 0
            let renameMap = Dictionary(uniqueKeysWithValues: renames.map { ($0.from.precomposedStringWithCanonicalMapping, $0.to.precomposedStringWithCanonicalMapping) })
            let integerKey = primaryKey.dataType.uppercased().contains("INT")
            for record in records {
                let rawValue = try record.decode(column: "value", as: String?.self) ?? ""
                let tokens = MultiSelectValueCodec.decode(rawValue).map { renameMap[$0] ?? $0 }
                let rewritten = MultiSelectValueCodec.encode(tokens)
                guard rewritten != rawValue else { continue }
                let recordID = try record.decode(column: "recordID", as: String.self)
                var update = SQLQueryString("UPDATE \(ident: tableName) SET \(ident: columnName) = \(bind: rewritten) WHERE ")
                update.appendInterpolation(ident: "HubID")
                update.appendInterpolation(unsafeRaw: " = ")
                update.appendInterpolation(bind: self.hubID)
                update.appendInterpolation(unsafeRaw: " AND ")
                update.appendInterpolation(ident: primaryKey.name)
                update.appendInterpolation(unsafeRaw: " = ")
                if integerKey {
                    guard let value = Int64(recordID) else { throw TableColumnDefinitionError.invalidColumn("The table primary key could not be read as an integer.") }
                    update.appendInterpolation(bind: value)
                } else { update.appendInterpolation(bind: recordID) }
                try await transactionSQL.raw(update).run()
                changed += 1
            }
            return changed
        }
        guard let saved = try await definition(tableName: tableName, columnName: columnName) else {
            throw TableColumnDefinitionError.invalidStoredDefinition
        }
        return TableColumnDefinitionWriteResponse(definition: try TableColumnDefinitionResponse(model: saved), rowsChanged: rowsChanged)
    }

    /// Refuses a type the column's storage can't hold, a relation that isn't defined, and a second Title.
    /// The type a column already has, or is shown as without a definition, always passes, so a rename never fails.
    private func validateType(
        _ type: TableColumnPropertyType,
        column: LiveSchemaColumnResponse,
        table: LiveSchemaTableResponse,
        relation: TablePropertyDefinition?
    ) async throws {
        let tableName = table.name
        let current = try await definition(tableName: tableName, columnName: column.name)
        if type == .createdTime || type == .lastEditedTime, current?.propertyType != type.rawValue {
            try await validateTimestampColumn(column, in: table, type: type)
        }
        if relation != nil || type == .relation || type == .rollup {
            // A column that had options before its relation was saved keeps them until its type changes.
            if relation != nil, current?.propertyType == type.rawValue { return }
            guard relation != nil else {
                throw TableColumnDefinitionError.invalidColumn("\"\(column.name)\" has no saved relation or lookup, so it can't be a \(type.rawValue) property.")
            }
            guard type == .relation else {
                throw TableColumnDefinitionError.invalidColumn("\"\(column.name)\" is a relation. Remove the relation before changing its type.")
            }
            return
        }
        if type == .title, current?.propertyType != type.rawValue {
            let title = try await TableColumnDefinition.query(on: database)
                .filter(\.$hubID == hubID).filter(\.$tableName == tableName)
                .filter(\.$propertyType == type.rawValue).first()
            if let title {
                throw TableColumnDefinitionError.invalidColumn("\"\(title.columnName)\" is already this table's title.")
            }
        }
        if current?.propertyType == type.rawValue { return }
        if type.usesOptions, !column.hasTextAffinity {
            throw TableColumnDefinitionError.invalidColumn("Column \"\(column.name)\" in table \"\(tableName)\" must have TEXT affinity.")
        }
        guard ColumnTypeInference.canStore(type, in: column)
            || ColumnTypeInference.storedType(for: column, in: tableName).type == type
        else {
            throw TableColumnDefinitionError.invalidColumn("\"\(column.name)\" stores \(column.dataType) values, so it can't be a \(type.rawValue) property.")
        }
    }

    /// The API writes these times itself, over whatever the column holds. So a column that identifies or links
    /// the record can't have one, and neither can one that holds text that isn't a date.
    private func validateTimestampColumn(
        _ column: LiveSchemaColumnResponse, in table: LiveSchemaTableResponse, type: TableColumnPropertyType
    ) async throws {
        guard !column.primaryKey, column.name != "HubID",
              !HubOwnedCustomTablePolicy.isWorkflowOwned(column: column.name, in: table.name),
              !table.foreignKeys.contains(where: { $0.column == column.name }) else {
            throw TableColumnDefinitionError.invalidColumn("\"\(column.name)\" identifies or links the record, so it can't be a \(type.rawValue) property.")
        }
        guard let sql = database as? SQLDatabase, table.columns.contains(where: { $0.name == "HubID" }) else { return }
        let other = try await sql.raw("""
            SELECT 1 FROM \(ident: table.name) WHERE \(ident: "HubID") = \(bind: hubID) AND typeof(\(ident: column.name)) = 'text'
            AND trim(\(ident: column.name)) <> '' AND \(ident: column.name) NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]*' LIMIT 1
            """).first()
        guard other == nil else {
            throw TableColumnDefinitionError.invalidColumn("\"\(column.name)\" holds values that aren't dates, and a \(type.rawValue) property would replace them.")
        }
    }

    /// Nil when the field was left out, and an empty string when it should be cleared.
    private static func validateLabel(_ value: String?, named name: String, limit: Int) throws -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        guard trimmed.count <= limit, !trimmed.contains(where: \.isNewline) else {
            throw TableColumnDefinitionError.invalidOption("\(name) is one line of at most \(limit) characters.")
        }
        return trimmed
    }

    func delete(tableName: String, columnName: String) async throws {
        guard let row = try await definition(tableName: tableName, columnName: columnName) else { return }
        try await row.delete(on: database)
    }

    static func validateOptions(_ options: [TableColumnOption]) throws -> [TableColumnOption] {
        var seen = Set<String>()
        return try options.map { option in
            let value = option.value.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
            guard !value.isEmpty else { throw TableColumnDefinitionError.invalidOption("Option values cannot be empty.") }
            guard value.count <= 100 else { throw TableColumnDefinitionError.invalidOption("Option \"\(value)\" exceeds the 100-character limit.") }
            guard !value.contains(";") else { throw TableColumnDefinitionError.invalidOption("Option \"\(value)\" cannot contain a semicolon (;) because it separates stored tags.") }
            let key = value.folding(options: [.caseInsensitive], locale: Locale(identifier: "en_US_POSIX")).precomposedStringWithCanonicalMapping
            guard seen.insert(key).inserted else { throw TableColumnDefinitionError.invalidOption("Option values must be unique, ignoring case and Unicode normalization.") }
            return TableColumnOption(value: value, color: option.color)
        }
    }

    static func encodeOptions(_ options: [TableColumnOption]) throws -> String {
        String(decoding: try JSONEncoder().encode(options), as: UTF8.self)
    }

    private static func validateRenames(
        _ renames: [TableColumnOptionRename],
        existing: [TableColumnOption],
        updated: [TableColumnOption]
    ) throws -> [TableColumnOptionRename] {
        let oldValues = Set(existing.map { $0.value.precomposedStringWithCanonicalMapping })
        let newValues = Set(updated.map { $0.value.precomposedStringWithCanonicalMapping })
        var sources = Set<String>()
        return try renames.map { rename in
            let from = rename.from.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
            let to = rename.to.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
            guard oldValues.contains(from), newValues.contains(to), sources.insert(from).inserted else {
                throw TableColumnDefinitionError.invalidOption("Each rename must use an existing source option, a listed destination option, and a unique source.")
            }
            return TableColumnOptionRename(from: from, to: to)
        }
    }
}
