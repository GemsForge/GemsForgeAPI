import Fluent
import SQLKit

/// Keeps the `Relation` and `Rollup` rows in `TableColumnDefinitions` in step with the relations and
/// lookups in `TablePropertyDefinitions`, which stay the only place that says how they resolve (#564).
struct PropertyDefinitionLinks: Sendable {
    let hubID: String

    /// The relation stored in this column, or the lookup with this ID.
    func definition(tableName: String, columnName: String, on database: any Database) async throws -> TablePropertyDefinition? {
        guard let sql = database as? SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(TablePropertyDefinition.schema, on: sql) else { return nil }
        return try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName).all()
            .first { definition in
                definition.kind == TablePropertyKind.relation.rawValue
                    ? definition.sourceColumnName == columnName
                    : definition.id == columnName
            }
    }

    /// Adds or updates a row for each relation and lookup, and lets go of the ones that no longer exist.
    /// Names and icons are kept. With `overwriting: false` a type that is already stored is kept too.
    func sync(tableName: String, overwriting: Bool = true, on database: any Database) async throws {
        guard let sql = database as? SQLDatabase,
              try await WorkspaceSchemaSQL.columnExists("PropertyDefinitionID", in: TableColumnDefinition.schema, on: sql)
        else { return }
        let links = try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName).sort(\.$sortOrder).all()
        let rows = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName).all()
        var rowsByColumn = Dictionary(rows.map { ($0.columnName, $0) }, uniquingKeysWith: { first, _ in first })
        var linked = Set<String>()

        for link in links {
            guard let linkID = link.id else { continue }
            let isRelation = link.kind == TablePropertyKind.relation.rawValue
            guard let columnName = isRelation ? link.sourceColumnName : linkID else { continue }
            let type: TableColumnPropertyType = isRelation ? .relation : .rollup
            linked.insert(columnName)
            if let row = rowsByColumn[columnName] {
                let newType = overwriting ? type.rawValue : row.propertyType
                // Saving an unchanged row would still move its UpdatedAt.
                guard row.propertyType != newType || row.propertyDefinitionID != linkID else { continue }
                row.propertyType = newType
                row.propertyDefinitionID = linkID
                try await row.save(on: database)
            } else {
                let row = try TableColumnDefinition(hubID: hubID, tableName: tableName, columnName: columnName, propertyType: type, options: [])
                row.propertyDefinitionID = linkID
                try await row.create(on: database)
                rowsByColumn[columnName] = row
            }
        }

        let orphans = rows.filter { !linked.contains($0.columnName) }
        for row in orphans where row.propertyType == TableColumnPropertyType.rollup.rawValue {
            try await row.delete(on: database)
        }
        let formerRelations = orphans.filter { $0.propertyType == TableColumnPropertyType.relation.rawValue }
        guard !formerRelations.isEmpty else { return }
        let table = try await LiveSchemaService(database: database).inspect().tables.first { $0.name == tableName }
        for row in formerRelations {
            guard let column = table?.columns.first(where: { $0.name == row.columnName }) else {
                try await row.delete(on: database)
                continue
            }
            let fallback = ColumnTypeInference.storedType(for: column, in: tableName)
            row.propertyType = fallback.type.rawValue
            row.displayFormat = fallback.numberFormat?.rawValue
            row.propertyDefinitionID = nil
            try await row.save(on: database)
        }
    }
}
