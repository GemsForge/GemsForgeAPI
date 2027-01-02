import Fluent
import Foundation
import SQLKit
import Vapor

/// Creates, changes and reads flexible relations and their links inside one hub (#700).
///
/// The database can't check a link's record IDs, so this service does: both records must exist in
/// the hub and not be in Trash when a link is saved. When links are read, one whose record is in
/// Trash or missing is left out; `RecordLinkCheck` lists the missing ones.
struct RecordLinkService: Sendable {
    static let maximumRecordsPerRequest = 100

    let database: any Database
    let hubID: String

    /// A registered table whose records can be linked, with the columns the queries need.
    private struct LinkTable: Sendable {
        let id: String
        let name: String
        let title: String
        let icon: String?
        let columnNames: [String]
        let key: String
        let titleColumn: String?

        /// SQL for the table under the alias `t`. The names come from the live schema and are quoted.
        var source: String { "\(Self.quote(name)) t" }
        var recordKey: String { "t.\(Self.quote(key))" }
        var recordID: String { "CAST(\(recordKey) AS TEXT)" }
        var recordTitle: String { titleColumn.map { "CAST(t.\(Self.quote($0)) AS TEXT)" } ?? "NULL" }

        private static func quote(_ identifier: String) -> String {
            "\"\(identifier.replacingOccurrences(of: "\"", with: "\"\""))\""
        }
    }

    // MARK: Relations

    /// The relations on one table, including those another table shows there, or every relation in
    /// the hub from its source side. Empty before the `CreateRecordLinks` migration has run.
    func relations(tableID: String? = nil) async throws -> [RelationResponse] {
        if let tableID { _ = try await WorkspaceRules.table(tableID, hubID: hubID, on: database) }
        guard try await Self.isReady(on: database) else { return [] }
        let tables = try await linkTables()
        let counts = try await linkCounts()
        var result: [RelationResponse] = []
        for relation in try await storedRelations() {
            guard let source = tables.first(where: { $0.name == relation.tableName }),
                  let target = tables.first(where: { $0.name == relation.targetTableName }) else { continue }
            let count = counts[try relation.requireID()] ?? 0
            if tableID == nil || source.id == tableID {
                result.append(try response(relation, side: .source, source: source, target: target, linkCount: count))
            }
            if relation.showsOnTarget, target.id == tableID {
                result.append(try response(relation, side: .target, source: source, target: target, linkCount: count))
            }
        }
        return result
    }

    /// Checks a new relation and says what it would be, without saving it.
    func preview(_ input: RelationCreateRequest) async throws -> RelationPreviewResponse {
        try await requireReady()
        let checked = try await validate(input)
        return RelationPreviewResponse(
            name: checked.name,
            sourceTableID: checked.source.id,
            sourceTableTitle: checked.source.title,
            targetTableID: checked.target.id,
            targetTableTitle: checked.target.title,
            showsOnTarget: checked.showsOnTarget,
            targetSideName: checked.showsOnTarget ? checked.targetSideName ?? checked.source.title : nil,
            status: "preview"
        )
    }

    /// Saves a relation. Neither table's columns change.
    func create(_ input: RelationCreateRequest) async throws -> RelationResponse {
        try await inTransaction { try await $0.createRelation(input) }
    }

    private func createRelation(_ input: RelationCreateRequest) async throws -> RelationResponse {
        try await requireReady()
        let checked = try await validate(input)
        let source = try await WorkspaceRules.table(checked.source.id, hubID: hubID, on: database)
        let target = try await WorkspaceRules.table(checked.target.id, hubID: hubID, on: database)
        let lastOrder = try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == source.physicalName).max(\.$sortOrder)
        let relation = FlexibleRelation(
            hubID: hubID, source: source, target: target, name: checked.name,
            showsOnTarget: checked.showsOnTarget, targetSideName: checked.targetSideName,
            sortOrder: (lastOrder ?? -1) + 1
        )
        try await save(relation, isNew: true)
        // A table created outside the table builder gets its trigger here, before it can have a link.
        for name in Set([checked.source.name, checked.target.name]) {
            try await RecordLinkTriggers.install(onTableNamed: name, database: database)
        }
        return try response(relation, side: .source, source: checked.source, target: checked.target, linkCount: 0)
    }

    /// Renames a relation, or changes whether and how it shows on the target table. Its links stay.
    func update(_ relationID: String, _ input: RelationUpdateRequest) async throws -> RelationResponse {
        let relation = try await self.relation(relationID)
        let tables = try await linkTables()
        let (source, target) = try ends(of: relation, in: tables)
        let checked = try await validate(
            RelationCreateRequest(
                sourceTableID: source.id,
                targetTableID: target.id,
                name: input.name ?? relation.name,
                showsOnTarget: input.showsOnTarget ?? relation.showsOnTarget,
                targetSideName: input.targetSideName ?? relation.targetSideName
            ),
            excluding: relationID
        )
        relation.name = checked.name
        relation.showsOnTarget = checked.showsOnTarget
        relation.targetSideName = checked.targetSideName
        try await save(relation, isNew: false)
        let count = try await linkCounts()[relationID] ?? 0
        return try response(relation, side: .source, source: source, target: target, linkCount: count)
    }

    /// How many links go when the relation is removed, counting links hidden because a record is in Trash.
    func removal(_ relationID: String) async throws -> RelationRemovalResponse {
        let relation = try await self.relation(relationID)
        return RelationRemovalResponse(relationID: relationID, name: relation.name, linkCount: try await linkCounts()[relationID] ?? 0)
    }

    /// Removes a relation and its links, but only when the owner was told the right number of links.
    func remove(_ relationID: String, expectedLinkCount: Int) async throws {
        try await inTransaction { service in
            let relation = try await service.relation(relationID)
            let count = try await RecordLink.query(on: service.database).filter(\.$definitionID == relationID).count()
            guard count == expectedLinkCount else {
                throw Abort(.conflict, reason: "\(relation.name) now has \(count) link(s), not \(expectedLinkCount). Check the number and try again.")
            }
            try await RecordLink.query(on: service.database).filter(\.$definitionID == relationID).delete()
            try await relation.delete(on: service.database)
        }
    }

    // MARK: Links

    /// Every relation on a record's table with the records it's linked to.
    func recordRelations(tableID: String, recordID: String) async throws -> [RecordRelationResponse] {
        let relations = try await self.relations(tableID: tableID)
        guard !relations.isEmpty else { return [] }
        let tables = try await linkTables()
        let own = try table(tableID, in: tables)
        guard let record = try await self.record(recordID, in: own) else { throw Abort(.notFound, reason: "No record \(recordID).") }
        var result: [RecordRelationResponse] = []
        for relation in relations {
            let links = try await record.inTrash ? [] : visibleLinks(
                relationID: relation.relationID, side: relation.side, recordID: record.id,
                other: table(relation.otherTableID, in: tables)
            )
            result.append(RecordRelationResponse(relation: relation, links: links))
        }
        return result
    }

    /// Records in the other table that can be linked, each marked when it already is.
    func options(_ relationID: String, side: RelationSide, recordID: String, search: String?, limit: Int) async throws -> [RelationOptionResponse] {
        let (own, other) = try await tables(of: relationID, side: side)
        guard let record = try await self.record(recordID, in: own) else {
            throw Abort(.notFound, reason: "No record \(recordID).")
        }
        let sql = try sqlDatabase()
        var query = SQLQueryString("""
            SELECT \(unsafeRaw: other.recordID) AS "recordID", \(unsafeRaw: other.recordTitle) AS "title",
                EXISTS (SELECT 1 FROM "RecordLinks" l WHERE l."DefinitionID" = \(bind: relationID)
                    AND l.\(ident: Self.recordColumn(side)) = \(bind: record.id)
                    AND l.\(ident: Self.recordColumn(side.opposite)) = \(unsafeRaw: other.recordID)) AS "linked"
            FROM \(unsafeRaw: other.source) WHERE t."HubID" = \(bind: hubID)
            """)
        appendNotInTrash(other, recordID: other.recordID, to: &query)
        if let search = search?.trimmingCharacters(in: .whitespacesAndNewlines), !search.isEmpty {
            query.appendInterpolation(unsafeRaw: " AND instr(lower(\(other.recordTitle)), lower(")
            query.appendInterpolation(bind: search)
            query.appendInterpolation(unsafeRaw: ")) > 0")
        }
        query.appendInterpolation(unsafeRaw: " ORDER BY \(other.recordTitle) COLLATE NOCASE, \(other.recordKey) LIMIT ")
        query.appendInterpolation(bind: min(max(limit, 1), Self.maximumRecordsPerRequest))
        let places = try await placeTree(for: other)
        return try await sql.raw(query).all().map { row in
            let recordID = try row.decode(column: "recordID", as: String.self)
            return RelationOptionResponse(
                recordID: recordID,
                title: try row.decode(column: "title", as: String?.self),
                isLinked: try row.decode(column: "linked", as: Int.self) == 1,
                path: places?.pathText(to: recordID)
            )
        }
    }

    /// Links a record to one or more records. A pair that is already linked is left as it is.
    func addLinks(_ relationID: String, _ input: RecordLinkAddRequest) async throws -> [RecordLinkResponse] {
        var seen = Set<String>()
        let requested = input.linkedRecordIDs.filter { seen.insert($0).inserted }
        guard !requested.isEmpty, requested.count <= Self.maximumRecordsPerRequest else {
            throw Abort(.unprocessableEntity, reason: "Choose between 1 and \(Self.maximumRecordsPerRequest) records to link.")
        }
        return try await inTransaction { service in
            let (own, other) = try await service.tables(of: relationID, side: input.side)
            let ownID = try await service.linkableRecord(input.recordID, in: own)
            for id in requested {
                let otherID = try await service.linkableRecord(id, in: other)
                let (sourceID, targetID) = input.side == .source ? (ownID, otherID) : (otherID, ownID)
                let siblings = RecordLink.query(on: service.database)
                    .filter(\.$definitionID == relationID).filter(\.$sourceRecordID == sourceID)
                guard try await siblings.copy().filter(\.$targetRecordID == targetID).first() == nil else { continue }
                let lastOrder = try await siblings.max(\.$sortOrder)
                try await RecordLink(
                    hubID: self.hubID, definitionID: relationID,
                    sourceTableID: input.side == .source ? own.id : other.id, sourceRecordID: sourceID,
                    targetTableID: input.side == .source ? other.id : own.id, targetRecordID: targetID,
                    sortOrder: (lastOrder ?? -1) + 1
                ).create(on: service.database)
            }
            return try await service.visibleLinks(relationID: relationID, side: input.side, recordID: ownID, other: other)
        }
    }

    /// Links records that were just made, or have no link yet, each to one other. The caller has checked that
    /// both are in the hub: this skips `addLinks`' look at every record, which a long list can't wait for.
    func addFirstLinks(_ relationID: String, _ pairs: [(source: String, target: String)]) async throws {
        let (own, other) = try await tables(of: relationID, side: .source)
        let links = pairs.map {
            RecordLink(
                hubID: hubID, definitionID: relationID, sourceTableID: own.id, sourceRecordID: $0.source,
                targetTableID: other.id, targetRecordID: $0.target, sortOrder: 0
            )
        }
        for start in stride(from: 0, to: links.count, by: 200) {
            try await links[start..<min(start + 200, links.count)].map { $0 }.create(on: database)
        }
    }

    func removeLink(_ relationID: String, linkID: String) async throws {
        _ = try await relation(relationID)
        guard let link = try await RecordLink.query(on: database)
            .filter(\.$id == linkID).filter(\.$definitionID == relationID).filter(\.$hubID == hubID).first()
        else { throw Abort(.notFound, reason: "No link \(linkID).") }
        try await link.delete(on: database)
    }

    /// Sets the order of a source record's links. Hidden links keep their places, so restoring a
    /// record from Trash puts its link back where it was.
    func reorderLinks(_ relationID: String, _ input: RecordLinkOrderRequest) async throws -> [RecordLinkResponse] {
        try await inTransaction { service in
            let (own, other) = try await service.tables(of: relationID, side: .source)
            let ownID = try await service.linkableRecord(input.recordID, in: own)
            let visible = try await service.visibleLinks(relationID: relationID, side: .source, recordID: ownID, other: other)
            let visibleIDs = Set(visible.map(\.linkID))
            guard input.linkIDs.count == visible.count, Set(input.linkIDs) == visibleIDs else {
                throw Abort(.unprocessableEntity, reason: "Name every link of this record exactly once.")
            }
            let links = try await RecordLink.query(on: service.database)
                .filter(\.$definitionID == relationID).filter(\.$sourceRecordID == ownID)
                .sort(\.$sortOrder).sort(\.$id).all()
            let byID = Dictionary(uniqueKeysWithValues: links.compactMap { link in link.id.map { ($0, link) } })
            var next = input.linkIDs.makeIterator()
            for (order, link) in links.enumerated() {
                let isVisible = link.id.map(visibleIDs.contains) ?? false
                let placed = isVisible ? byID[next.next() ?? ""] ?? link : link
                guard placed.sortOrder != order else { continue }
                placed.sortOrder = order
                try await placed.save(on: service.database)
            }
            return try await service.visibleLinks(relationID: relationID, side: .source, recordID: ownID, other: other)
        }
    }

    // MARK: Table drop

    /// Relations other tables point at this one, and links in any relation it is part of.
    static func dropCounts(tableName: String, hubID: String, on sql: any SQLDatabase) async throws -> (incomingRelations: Int, links: Int) {
        guard try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql) else { return (0, 0) }
        let relations = try await sql.raw("""
            SELECT COUNT(*) AS "total" FROM "TablePropertyDefinitions"
            WHERE "HubID" = \(bind: hubID) AND "Kind" = 'Relation' AND "SourceColumnName" IS NULL
                AND "TargetTableName" = \(bind: tableName) AND "TableName" <> \(bind: tableName)
            """).first()?.decode(column: "total", as: Int.self) ?? 0
        let links = try await sql.raw("""
            SELECT COUNT(*) AS "total" FROM "RecordLinks" WHERE "HubID" = \(bind: hubID) AND "DefinitionID" IN (
                SELECT "DefinitionID" FROM "TablePropertyDefinitions"
                WHERE "HubID" = \(bind: hubID) AND ("TableName" = \(bind: tableName) OR "TargetTableName" = \(bind: tableName)))
            """).first()?.decode(column: "total", as: Int.self) ?? 0
        return (relations, links)
    }

    /// Removes a table's flexible relations, on either side, and their links. `DROP TABLE` doesn't
    /// fire the delete triggers, so the drop does it here.
    static func removeForTableDrop(tableName: String, hubID: String, on sql: any SQLDatabase) async throws {
        guard try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql) else { return }
        let relations = SQLQueryString("""
            SELECT "DefinitionID" FROM "TablePropertyDefinitions"
            WHERE "HubID" = \(bind: hubID) AND "Kind" = 'Relation' AND "SourceColumnName" IS NULL
                AND ("TableName" = \(bind: tableName) OR "TargetTableName" = \(bind: tableName))
            """)
        for row in try await sql.raw(relations).all() {
            let id = try row.decode(column: "DefinitionID", as: String.self)
            try await sql.raw("DELETE FROM \"RecordLinks\" WHERE \"DefinitionID\" = \(bind: id)").run()
            try await sql.raw("DELETE FROM \"TablePropertyDefinitions\" WHERE \"DefinitionID\" = \(bind: id)").run()
        }
    }

    // MARK: Names

    /// The names flexible relations already use on a table, on either side, in lower case.
    static func relationNames(on tableName: String, hubID: String, excluding relationID: String? = nil, database: any Database) async throws -> Set<String> {
        guard try await isReady(on: database) else { return [] }
        let relations = try await FlexibleRelation.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$kind == TablePropertyKind.relation.rawValue)
            .filter(\.$sourceColumnName == nil).all()
        var names = Set<String>()
        for relation in relations where relation.id != relationID {
            if relation.tableName == tableName { names.insert(relation.name.lowercased()) }
            guard relation.showsOnTarget, relation.targetTableName == tableName else { continue }
            if let name = relation.targetSideName {
                names.insert(name.lowercased())
            } else if let source = try await WorkspaceTable.query(on: database)
                .filter(\.$hubID == hubID).filter(\.$physicalName == relation.tableName).first() {
                names.insert(source.title.lowercased())
            }
        }
        return names
    }

    /// Whether the `CreateRecordLinks` migration has run.
    static func isReady(on database: any Database) async throws -> Bool {
        guard let sql = database as? SQLDatabase else { return false }
        return try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql)
    }

    // MARK: Checks

    private struct CheckedRelation: Sendable {
        let source: LinkTable
        let target: LinkTable
        let name: String
        let showsOnTarget: Bool
        let targetSideName: String?
    }

    private func validate(_ input: RelationCreateRequest, excluding relationID: String? = nil) async throws -> CheckedRelation {
        let tables = try await linkTables()
        let source = try table(input.sourceTableID, in: tables)
        let target = try table(input.targetTableID, in: tables)
        let name = try WorkspaceRules.requireText(input.name, label: "Relation name", maxLength: 100)
        let showsOnTarget = input.showsOnTarget ?? false
        let targetSideName: String? = try WorkspaceRules.optionalText(input.targetSideName, label: "The name on \(target.title)", maxLength: 100) ?? nil

        if try await usedNames(on: source, excluding: relationID).contains(name.lowercased()) {
            throw Abort(.conflict, reason: "\(source.title) already has a property named \(name).")
        }
        if showsOnTarget {
            let shownName = targetSideName ?? source.title
            let isTaken = try await usedNames(on: target, excluding: relationID).contains(shownName.lowercased())
            guard !isTaken, source.id != target.id || shownName.lowercased() != name.lowercased() else {
                throw Abort(.conflict, reason: "\(target.title) already has a property named \(shownName). Choose another name for that side.")
            }
        }
        return CheckedRelation(source: source, target: target, name: name, showsOnTarget: showsOnTarget, targetSideName: targetSideName)
    }

    /// Column names, the names shown for them, and every relation and lookup on the table, in lower case.
    private func usedNames(on table: LinkTable, excluding relationID: String?) async throws -> Set<String> {
        let savedNames = HubOwnedCustomTablePolicy.savedTableNames(for: table.name)
        var names = Set(table.columnNames.map { $0.lowercased() })
        let columns = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ savedNames).all()
        names.formUnion(columns.compactMap { $0.displayName?.lowercased() })
        let properties = try await TablePropertyDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName ~~ savedNames).all()
        names.formUnion(properties.filter { !$0.isFlexibleRelation }.map { $0.name.lowercased() })
        names.formUnion(try await Self.relationNames(on: table.name, hubID: hubID, excluding: relationID, database: database))
        return names
    }

    private func save(_ relation: FlexibleRelation, isNew: Bool) async throws {
        do {
            if isNew { try await relation.create(on: database) } else { try await relation.save(on: database) }
        } catch let error as any DatabaseError where error.isConstraintFailure {
            throw Abort(.conflict, reason: "This table already has a property named \(relation.name).")
        }
    }

    private func requireReady() async throws {
        guard try await Self.isReady(on: database) else {
            throw Abort(.serviceUnavailable, reason: "Relations need the CreateRecordLinks migration. Run it from Repository migrations first.")
        }
    }

    // MARK: Lookups

    private func storedRelations() async throws -> [FlexibleRelation] {
        try await FlexibleRelation.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$kind == TablePropertyKind.relation.rawValue)
            .filter(\.$sourceColumnName == nil)
            .sort(\.$sortOrder).sort(\.$name)
            .all()
    }

    /// Another hub's relation, and a column relation, answer 404.
    private func relation(_ id: String) async throws -> FlexibleRelation {
        try await requireReady()
        guard let relation = try await FlexibleRelation.query(on: database)
            .filter(\.$id == id).filter(\.$hubID == hubID)
            .filter(\.$kind == TablePropertyKind.relation.rawValue)
            .filter(\.$sourceColumnName == nil).first()
        else { throw Abort(.notFound, reason: "No relation \(id).") }
        return relation
    }

    /// Every registered table in the hub whose records can be linked.
    private func linkTables() async throws -> [LinkTable] {
        let live = try await LiveSchemaService(database: database).inspect().tables
        let titles = try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$propertyType == TableColumnPropertyType.title.rawValue).all()
        return try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).all().compactMap { row in
            guard let table = live.first(where: { $0.name == row.physicalName }),
                  let key = RecordLinkTriggers.recordKey(of: table) else { return nil }
            let savedNames = HubOwnedCustomTablePolicy.savedTableNames(for: table.name)
            let stored = titles.first { savedNames.contains($0.tableName) }?.columnName
            // A masked column, such as an account number, is never shown as a title.
            let titleColumn = [stored, ColumnTypeInference.titleColumn(of: table)].compactMap { $0 }.first { name in
                table.columns.contains { $0.name == name && !$0.dataType.uppercased().contains("BLOB") }
                    && SensitiveFieldMask.maskedColumns[table.name]?.contains(name) != true
            }
            return LinkTable(
                id: try row.requireID(), name: table.name, title: row.title, icon: row.icon,
                columnNames: table.columns.map(\.name), key: key.name, titleColumn: titleColumn
            )
        }
    }

    private func table(_ id: String, in tables: [LinkTable]) throws -> LinkTable {
        guard let table = tables.first(where: { $0.id == id }) else {
            throw Abort(.unprocessableEntity, reason: "Choose a table in this hub.")
        }
        return table
    }

    private func ends(of relation: FlexibleRelation, in tables: [LinkTable]) throws -> (source: LinkTable, target: LinkTable) {
        guard let source = tables.first(where: { $0.name == relation.tableName }),
              let target = tables.first(where: { $0.name == relation.targetTableName })
        else { throw Abort(.conflict, reason: "A table in \(relation.name) is no longer available.") }
        return (source, target)
    }

    /// The table a record on `side` is in, and the table it links to.
    private func tables(of relationID: String, side: RelationSide) async throws -> (own: LinkTable, other: LinkTable) {
        let relation = try await self.relation(relationID)
        let (source, target) = try ends(of: relation, in: try await linkTables())
        guard side == .source || relation.showsOnTarget else {
            throw Abort(.unprocessableEntity, reason: "\(relation.name) doesn't show on \(target.title).")
        }
        return side == .source ? (source, target) : (target, source)
    }

    /// The record's ID exactly as stored, and whether it's in Trash; nil when it isn't in this hub.
    private func record(_ id: String, in table: LinkTable) async throws -> (id: String, inTrash: Bool)? {
        let sql = try sqlDatabase()
        guard let row = try await sql.raw("""
            SELECT \(unsafeRaw: table.recordID) AS "recordID" FROM \(unsafeRaw: table.source)
            WHERE \(unsafeRaw: table.recordKey) = \(bind: id) AND t."HubID" = \(bind: hubID)
            """).first() else { return nil }
        let recordID = try row.decode(column: "recordID", as: String.self)
        let entry = try await TrashEntry.query(on: database)
            .filter(\.$hubID == hubID)
            .filter(\.$tableName ~~ HubOwnedCustomTablePolicy.savedTableNames(for: table.name))
            .filter(\.$recordID == recordID).first()
        return (recordID, entry != nil)
    }

    private func linkableRecord(_ id: String, in table: LinkTable) async throws -> String {
        guard let record = try await self.record(id, in: table) else {
            throw Abort(.unprocessableEntity, reason: "Choose a record from \(table.title) in this hub.")
        }
        guard !record.inTrash else {
            throw Abort(.conflict, reason: "That \(table.title) record is in Trash. Restore it before linking it.")
        }
        return record.id
    }

    /// A record's links on one side. The join leaves out links to a record that is missing or in
    /// another hub. The source side keeps the saved order; the target side goes by title.
    private func visibleLinks(relationID: String, side: RelationSide, recordID: String, other: LinkTable) async throws -> [RecordLinkResponse] {
        var query = SQLQueryString("""
            SELECT l."LinkID" AS "linkID", \(unsafeRaw: other.recordID) AS "recordID", \(unsafeRaw: other.recordTitle) AS "title"
            FROM "RecordLinks" l JOIN \(unsafeRaw: other.source) ON \(unsafeRaw: other.recordKey) = l.\(ident: Self.recordColumn(side.opposite))
            WHERE l."DefinitionID" = \(bind: relationID) AND l."HubID" = \(bind: hubID)
                AND l.\(ident: Self.recordColumn(side)) = \(bind: recordID) AND t."HubID" = \(bind: hubID)
            """)
        appendNotInTrash(other, recordID: other.recordID, to: &query)
        query.appendInterpolation(unsafeRaw: side == .source
            ? " ORDER BY l.\"SortOrder\", l.\"LinkID\""
            : " ORDER BY \(other.recordTitle) COLLATE NOCASE, \(other.recordKey)")
        let places = try await placeTree(for: other)
        return try await sqlDatabase().raw(query).all().map { row in
            let recordID = try row.decode(column: "recordID", as: String.self)
            return RecordLinkResponse(
                linkID: try row.decode(column: "linkID", as: String.self),
                recordID: recordID,
                title: try row.decode(column: "title", as: String?.self),
                path: places?.pathText(to: recordID)
            )
        }
    }

    /// How places nest, when `table` is the Places table; nil for any other table.
    private func placeTree(for table: LinkTable) async throws -> PlaceTree? {
        table.name == Place.schema ? try await PlaceTree.load(hubID: hubID, on: database) : nil
    }

    // MARK: One table's links

    /// A link seen from a record in one table: that record, and the record at the other end.
    struct LinkedRecord: Sendable, Equatable {
        let linkID: String
        let relationID: String
        let recordID: String
        let otherTableID: String
        let otherTableName: String
        let otherTableTitle: String
        let otherTableIcon: String?
        let otherRecordID: String
        let otherTitle: String?
    }

    /// Every record linked to a record in the named table, in any relation and from either side.
    /// Records in Trash are left out.
    func recordsLinked(toTable name: String) async throws -> [LinkedRecord] {
        guard try await Self.isReady(on: database) else { return [] }
        let tables = try await linkTables()
        var result: [LinkedRecord] = []
        for relation in try await storedRelations() {
            // A relation from a table to itself is read from both sides, so each record shows the other.
            var sides: [RelationSide] = []
            if relation.targetTableName == name { sides.append(.target) }
            if relation.tableName == name { sides.append(.source) }
            for side in sides {
                guard let other = tables.first(where: { $0.name == (side == .target ? relation.tableName : relation.targetTableName) }) else { continue }
                result += try await linkedRecords(relationID: relation.requireID(), side: side, other: other)
            }
        }
        return result
    }

    private func linkedRecords(relationID: String, side: RelationSide, other: LinkTable) async throws -> [LinkedRecord] {
        var query = SQLQueryString("""
            SELECT l."LinkID" AS "linkID", l.\(ident: Self.recordColumn(side)) AS "ownID",
                \(unsafeRaw: other.recordID) AS "recordID", \(unsafeRaw: other.recordTitle) AS "title"
            FROM "RecordLinks" l JOIN \(unsafeRaw: other.source) ON \(unsafeRaw: other.recordKey) = l.\(ident: Self.recordColumn(side.opposite))
            WHERE l."DefinitionID" = \(bind: relationID) AND l."HubID" = \(bind: hubID) AND t."HubID" = \(bind: hubID)
            """)
        appendNotInTrash(other, recordID: other.recordID, to: &query)
        query.appendInterpolation(unsafeRaw: " ORDER BY \(other.recordTitle) COLLATE NOCASE, \(other.recordKey), l.\"LinkID\"")
        return try await sqlDatabase().raw(query).all().map { row in
            LinkedRecord(
                linkID: try row.decode(column: "linkID", as: String.self), relationID: relationID,
                recordID: try row.decode(column: "ownID", as: String.self),
                otherTableID: other.id, otherTableName: other.name, otherTableTitle: other.title, otherTableIcon: other.icon,
                otherRecordID: try row.decode(column: "recordID", as: String.self),
                otherTitle: try row.decode(column: "title", as: String?.self)
            )
        }
    }

    /// The links that go when a record is deleted, counting those hidden because a record is in Trash.
    func linkCount(toTable name: String, recordID: String) async throws -> Int {
        guard try await Self.isReady(on: database),
              let tableID = try await WorkspaceTable.query(on: database).filter(\.$hubID == hubID).filter(\.$physicalName == name).first()?.id
        else { return 0 }
        return try await RecordLink.query(on: database).filter(\.$hubID == hubID).group(.or) { either in
            either.group(.and) { $0.filter(\.$sourceTableID == tableID).filter(\.$sourceRecordID == recordID) }
            either.group(.and) { $0.filter(\.$targetTableID == tableID).filter(\.$targetRecordID == recordID) }
        }.count()
    }

    /// The relation from a table to the named one as that one sees it, preferring the one called `name`.
    /// Makes it when there is none, and shows it on the target when the caller needs that. Call it inside
    /// a transaction.
    func relation(fromTable sourceID: String, toTable targetName: String, name: String, showsOnTarget: Bool) async throws -> RelationResponse {
        try await requireReady()
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        let tables = try await linkTables()
        let source = try table(sourceID, in: tables)
        guard let target = tables.first(where: { $0.name == targetName }) else {
            throw Abort(.serviceUnavailable, reason: "\(targetName) isn't in this database.")
        }
        let found = try await storedRelation(fromTable: source.name, toTable: target.name, name: name)
        let relationID: String
        if let found, found.showsOnTarget || !showsOnTarget {
            relationID = try found.requireID()
        } else {
            // Either table may already have a property with the name.
            let shownTitle = Self.unusedName(source.title, in: try await usedNames(on: target, excluding: found?.id))
            let targetSideName = shownTitle == source.title ? nil : shownTitle
            if let found {
                relationID = try found.requireID()
                _ = try await update(relationID, RelationUpdateRequest(showsOnTarget: true, targetSideName: targetSideName))
            } else {
                relationID = try await createRelation(RelationCreateRequest(
                    sourceTableID: source.id, targetTableID: target.id,
                    name: Self.unusedName(name, in: try await usedNames(on: source, excluding: nil)),
                    showsOnTarget: true, targetSideName: targetSideName
                )).relationID
            }
        }
        return try response(
            try await self.relation(relationID), side: .target, source: source, target: target,
            linkCount: try await linkCounts()[relationID] ?? 0
        )
    }

    /// The same, from a table by its stored name, shown on both sides.
    func relation(fromTableNamed sourceName: String, toTable targetName: String, name: String) async throws -> RelationResponse {
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        guard let source = try await WorkspaceTable.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$physicalName == sourceName).first()
        else { throw Abort(.serviceUnavailable, reason: "\(sourceName) isn't in this database.") }
        return try await relation(fromTable: try source.requireID(), toTable: targetName, name: name, showsOnTarget: true)
    }

    /// The saved relation `relation(fromTable:toTable:name:showsOnTarget:)` answers with, or nil before it is
    /// made. Saves nothing.
    func relationID(fromTable sourceName: String, toTable targetName: String, name: String) async throws -> String? {
        guard try await Self.isReady(on: database) else { return nil }
        return try await storedRelation(fromTable: sourceName, toTable: targetName, name: name)?.requireID()
    }

    private func storedRelation(fromTable sourceName: String, toTable targetName: String, name: String) async throws -> FlexibleRelation? {
        let existing = try await storedRelations().filter { $0.tableName == sourceName && $0.targetTableName == targetName }
        return existing.first { $0.name.caseInsensitiveCompare(name) == .orderedSame } ?? existing.first
    }

    /// Links a record on the source side to `linkedRecordID` alone, or to nothing when it is nil.
    func setOnlyLink(_ relationID: String, recordID: String, linkedRecordID: String?) async throws {
        try await inTransaction { service in
            if let linkedRecordID {
                _ = try await service.addLinks(
                    relationID, RecordLinkAddRequest(side: .source, recordID: recordID, linkedRecordIDs: [linkedRecordID])
                )
            }
            let others = RecordLink.query(on: service.database)
                .filter(\.$hubID == hubID).filter(\.$definitionID == relationID).filter(\.$sourceRecordID == recordID)
            if let linkedRecordID { others.filter(\.$targetRecordID != linkedRecordID) }
            try await others.delete()
        }
    }

    private static func unusedName(_ base: String, in taken: Set<String>) -> String {
        var candidate = base
        var number = 2
        while taken.contains(candidate.lowercased()) {
            candidate = "\(base) \(number)"
            number += 1
        }
        return candidate
    }

    private func appendNotInTrash(_ table: LinkTable, recordID: String, to query: inout SQLQueryString) {
        query.appendInterpolation(unsafeRaw: " AND NOT EXISTS (SELECT 1 FROM \"TrashEntries\" e WHERE e.\"HubID\" = ")
        query.appendInterpolation(bind: hubID)
        query.appendInterpolation(unsafeRaw: " AND e.\"TableName\" IN (")
        for (index, name) in HubOwnedCustomTablePolicy.savedTableNames(for: table.name).enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(bind: name)
        }
        query.appendInterpolation(unsafeRaw: ") AND e.\"RecordID\" = \(recordID))")
    }

    /// Links per relation, counting the hidden ones.
    private func linkCounts() async throws -> [String: Int] {
        let rows = try await sqlDatabase().raw("""
            SELECT "DefinitionID" AS "relationID", COUNT(*) AS "total" FROM "RecordLinks"
            WHERE "HubID" = \(bind: hubID) GROUP BY "DefinitionID"
            """).all()
        var counts: [String: Int] = [:]
        for row in rows {
            counts[try row.decode(column: "relationID", as: String.self)] = try row.decode(column: "total", as: Int.self)
        }
        return counts
    }

    private func response(_ relation: FlexibleRelation, side: RelationSide, source: LinkTable, target: LinkTable, linkCount: Int) throws -> RelationResponse {
        let own = side == .source ? source : target
        let other = side == .source ? target : source
        return RelationResponse(
            relationID: try relation.requireID(),
            side: side,
            name: side == .source ? relation.name : relation.targetSideName ?? source.title,
            tableID: own.id,
            otherTableID: other.id,
            otherTableName: other.name,
            otherTableTitle: other.title,
            otherTableIcon: other.icon,
            showsOnTarget: relation.showsOnTarget,
            targetSideName: relation.targetSideName,
            linkCount: linkCount
        )
    }

    /// Runs `body` with this service bound to one transaction, so every read and write in it shares
    /// that connection.
    private func inTransaction<Output: Sendable>(_ body: @escaping @Sendable (RecordLinkService) async throws -> Output) async throws -> Output {
        let hubID = self.hubID
        return try await database.transaction { transaction in
            try await body(RecordLinkService(database: transaction, hubID: hubID))
        }
    }

    private func sqlDatabase() throws -> any SQLDatabase {
        guard let sql = database as? SQLDatabase else {
            throw Abort(.serviceUnavailable, reason: "Relations need the configured SQLite database.")
        }
        return sql
    }

    private static func recordColumn(_ side: RelationSide) -> String {
        side == .source ? "SourceRecordID" : "TargetRecordID"
    }
}

extension RelationSide {
    var opposite: RelationSide { self == .source ? .target : .source }
}

/// Lists links whose record is gone (#700). Read-only: it reports, and never removes anything.
///
/// The triggers and the server checks should keep this empty. A link can still lose its record when
/// a table is dropped or its trigger is removed outside the app.
struct RecordLinkCheck: Sendable {
    struct MissingRecord: Sendable, Equatable {
        let linkID: String
        let hubID: String
        let relationID: String
        let side: RelationSide
        let tableName: String
        let recordID: String
    }

    static func missingRecords(on database: any Database) async throws -> [MissingRecord] {
        guard let sql = database as? SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(RecordLink.schema, on: sql) else { return [] }
        let live = try await LiveSchemaService(database: database).inspect().tables
        let links = try await RecordLink.query(on: database).sort(\.$id).all()
        let names = Dictionary(uniqueKeysWithValues: try await WorkspaceTable.query(on: database).all()
            .compactMap { table in table.id.map { ($0, table.physicalName) } })
        var missing: [MissingRecord] = []
        for link in links {
            for side in [RelationSide.source, .target] {
                let tableID = side == .source ? link.sourceTableID : link.targetTableID
                let recordID = side == .source ? link.sourceRecordID : link.targetRecordID
                let tableName = names[tableID] ?? tableID
                if let table = live.first(where: { $0.name == tableName }), let key = RecordLinkTriggers.recordKey(of: table),
                   try await sql.raw("""
                       SELECT 1 AS "found" FROM \(ident: table.name)
                       WHERE \(ident: key.name) = \(bind: recordID) AND "HubID" = \(bind: link.hubID)
                       """).first() != nil { continue }
                missing.append(MissingRecord(
                    linkID: try link.requireID(), hubID: link.hubID, relationID: link.definitionID,
                    side: side, tableName: tableName, recordID: recordID
                ))
            }
        }
        return missing
    }
}
