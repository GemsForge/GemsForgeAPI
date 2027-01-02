import Fluent
import Foundation
import Vapor

/// One field of a table on the Databases map (#673).
struct SchemaMapFieldResponse: Content, Sendable, Equatable {
    /// The column's name, or the definition's ID for a flexible relation or a lookup, which have no column.
    let key: String
    /// The name the owner gave it, or its label.
    let name: String
    /// The SQLite column, or nil for a flexible relation or a lookup.
    let columnName: String?
    let type: TableColumnPropertyType
    let dataType: String?
    let isKey: Bool
    let isRequired: Bool
}

struct SchemaMapTableResponse: Content, Sendable, Equatable {
    let tableID: String
    let physicalName: String
    let title: String
    let icon: String?
    let spaceID: String?
    let areaID: String?
    let isBuiltIn: Bool
    /// Whether `POST /live-database/fields/preview` accepts this table: only tables the owner created.
    let canAddFields: Bool
    /// The Console page that looks after this table (#853), which the map only shows. Nil for the hub's own tables.
    var managedBy: String? = nil
    let fields: [SchemaMapFieldResponse]
}

enum SchemaMapLinkKind: String, Codable, Content, Sendable {
    /// A Relation property: it shows in views and on records.
    case relation = "Relation"
    /// A column that holds another table's record IDs, without a Relation property.
    case database = "Database"
    /// A column that holds a file's ID. Files have no table on the map, so `targetTableID` is nil.
    case file = "File"
}

struct SchemaMapLinkResponse: Content, Sendable, Equatable {
    let id: String
    let kind: SchemaMapLinkKind
    let name: String
    let sourceTableID: String
    let targetTableID: String?
    /// Nil for a flexible relation, whose links are not kept in a column.
    let columnName: String?
}

struct SchemaMapResponse: Content, Sendable, Equatable {
    let tables: [SchemaMapTableResponse]
    let links: [SchemaMapLinkResponse]
}

/// Reads one hub's tables, fields and links for the Databases map (#673). It only reads: a table is
/// on the map once `GET /tables` has registered it. Of the workspace's own system tables, only `managedTables` are.
struct SchemaMapService: Sendable {
    let database: any Database
    let hubID: String

    /// Tables only their own page changes, each shown beside the table it belongs to (#853). The map reads
    /// their structure and nothing else: they stay protected from every generic tool.
    static let managedTables: [String: (managedBy: String, beside: String)] = [
        BudgetService.schema: ("Budget", "BudgetCategories"),
        FinancialAccountService.balancesSchema: ("Accounts", FinancialAccountService.schema),
        BankImportService.schema: ("Accounts", FinancialAccountService.schema),
        BankImportService.entriesSchema: ("Accounts", FinancialAccountService.schema),
        "BankLinks": ("Accounts", FinancialAccountService.schema),
        "BankLinkAccounts": ("Accounts", FinancialAccountService.schema),
        "BankLines": ("Accounts", FinancialAccountService.schema),
    ]

    func map() async throws -> SchemaMapResponse {
        let schema = try await LiveSchemaService(database: database).inspect()
        let live = Dictionary(uniqueKeysWithValues: schema.tables.map { ($0.name, $0) })
        // A registered table whose SQLite table is gone has nothing to show.
        let registry = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID)
            .sort(\.$title).sort(\.$physicalName).all().filter { live[$0.physicalName] != nil }
        let tableIDs = Dictionary(uniqueKeysWithValues: try registry.map { ($0.physicalName, try $0.requireID()) })
        let definitions = Dictionary(grouping: try await TableColumnDefinition.query(on: database).filter(\.$hubID == hubID).all()) {
            HubOwnedCustomTablePolicy.physicalTableName(for: $0.tableName)
        }
        let properties = Dictionary(grouping: try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).sort(\.$sortOrder).all().filter { !$0.isFlexibleRelation }) {
            HubOwnedCustomTablePolicy.physicalTableName(for: $0.tableName)
        }
        let relations = try await RecordLinkService(database: database, hubID: hubID).relations()

        var tables: [SchemaMapTableResponse] = []
        var links: [SchemaMapLinkResponse] = []
        for row in registry {
            guard let table = live[row.physicalName], let tableID = tableIDs[row.physicalName] else { continue }
            let own = properties[table.name] ?? []
            // Definitions saved under the table's own name win over those saved under its Console alias.
            let columns = (definitions[table.name] ?? []).sorted { $0.tableName == table.name && $1.tableName != table.name }
            tables.append(SchemaMapTableResponse(
                tableID: tableID, physicalName: table.name, title: row.title, icon: row.icon,
                spaceID: row.spaceID, areaID: row.areaID, isBuiltIn: row.isBuiltIn,
                canAddFields: HubOwnedCustomTablePolicy.isDropEligible(table),
                fields: try fields(of: table, tableID: tableID, definitions: columns, properties: own, relations: relations, registry: registry)
            ))
            links += columnLinks(of: table, tableID: tableID, properties: own, tableIDs: tableIDs)
        }
        for (name, managed) in Self.managedTables.sorted(by: { $0.key < $1.key }) {
            guard let table = live[name], let index = tables.firstIndex(where: { $0.physicalName == managed.beside }) else { continue }
            let owner = tables[index]
            // It has no row in the registry, so its ID comes from the table beside it, which is the hub's own.
            let tableID = "\(owner.tableID):\(name)"
            tables.insert(SchemaMapTableResponse(
                tableID: tableID, physicalName: name, title: WorkspaceTableRegistry.defaultTitle(for: name), icon: nil,
                spaceID: owner.spaceID, areaID: owner.areaID, isBuiltIn: true, canAddFields: false, managedBy: managed.managedBy,
                fields: try fields(of: table, tableID: tableID, definitions: [], properties: [], relations: [], registry: [])
            ), at: index + 1)
            links += columnLinks(of: table, tableID: tableID, properties: [], tableIDs: tableIDs)
        }
        links += relations.map {
            SchemaMapLinkResponse(
                id: $0.relationID, kind: .relation, name: $0.name,
                sourceTableID: $0.tableID, targetTableID: $0.otherTableID, columnName: nil
            )
        }
        return SchemaMapResponse(tables: tables, links: links)
    }

    /// Every column but `HubID`, which each table has, then the flexible relations and lookups it shows.
    private func fields(
        of table: LiveSchemaTableResponse, tableID: String, definitions: [TableColumnDefinition],
        properties: [TablePropertyDefinition], relations: [RelationResponse], registry: [WorkspaceTable]
    ) throws -> [SchemaMapFieldResponse] {
        var fields = try table.columns.filter { $0.name != "HubID" }.map { column in
            let definition = try definitions.first { $0.columnName == column.name }.map(TableColumnDefinitionResponse.init(model:))
            let isRelation = properties.contains { $0.sourceColumnName == column.name }
            return SchemaMapFieldResponse(
                key: column.name,
                name: definition?.displayName ?? ColumnTypeInference.label(column.name),
                columnName: column.name,
                type: isRelation ? .relation : definition?.propertyType ?? ColumnTypeInference.storedType(for: column, in: table.name).type,
                dataType: column.dataType,
                isKey: column.primaryKey,
                isRequired: !column.nullable && !column.primaryKey
            )
        }
        func addVirtual(_ key: String, _ name: String, _ type: TableColumnPropertyType) {
            fields.append(SchemaMapFieldResponse(
                key: key, name: name, columnName: nil, type: type, dataType: nil, isKey: false, isRequired: false
            ))
        }
        for relation in relations {
            if relation.tableID == tableID { addVirtual(relation.relationID, relation.name, .relation) }
            if relation.showsOnTarget, relation.otherTableID == tableID {
                let sourceTitle = registry.first { $0.id == relation.tableID }?.title
                addVirtual("\(relation.relationID):target", relation.targetSideName ?? sourceTitle ?? relation.name, .relation)
            }
        }
        for lookup in properties where lookup.kind == TablePropertyKind.lookup.rawValue {
            addVirtual(try lookup.requireID(), lookup.name, .rollup)
        }
        return fields
    }

    /// Links held in this table's columns. A column with a Relation property is that relation only, so it
    /// is never listed again as a database link. Links to system tables are left out.
    private func columnLinks(
        of table: LiveSchemaTableResponse, tableID: String,
        properties: [TablePropertyDefinition], tableIDs: [String: String]
    ) -> [SchemaMapLinkResponse] {
        var links: [SchemaMapLinkResponse] = []
        var linkedColumns = Set<String>()
        for property in properties where property.kind == TablePropertyKind.relation.rawValue {
            guard let column = property.sourceColumnName, let id = property.id,
                  table.columns.contains(where: { $0.name == column }),
                  let targetID = property.targetTableName.flatMap({ tableIDs[HubOwnedCustomTablePolicy.physicalTableName(for: $0)] })
            else { continue }
            linkedColumns.insert(column)
            links.append(SchemaMapLinkResponse(
                id: id, kind: .relation, name: property.name, sourceTableID: tableID, targetTableID: targetID, columnName: column
            ))
        }
        let references = table.foreignKeys.map { ($0.column, $0.referencedTable) }
            + ViewFieldResolver.builtInReferences[table.name, default: [:]].map { ($0.key, $0.value.table) }.sorted { $0.0 < $1.0 }
        for (column, target) in references {
            guard table.columns.contains(where: { $0.name == column }) else { continue }
            let isFile = target == FileMetadata.schema
            let targetID = tableIDs[target]
            guard isFile || targetID != nil, linkedColumns.insert(column).inserted else { continue }
            links.append(SchemaMapLinkResponse(
                id: "\(tableID):\(column)", kind: isFile ? .file : .database, name: ColumnTypeInference.label(column),
                sourceTableID: tableID, targetTableID: isFile ? nil : targetID, columnName: column
            ))
        }
        return links
    }
}
