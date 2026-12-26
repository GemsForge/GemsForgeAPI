import Foundation
import Fluent
import SQLKit
import Vapor

enum NotionImportExecutionError: Error, CustomStringConvertible {
    case confirmationRequired
    case previewExpired
    case previewChanged
    case backupNotConfigured
    case sourceMapUnavailable

    var description: String {
        switch self {
        case .confirmationRequired: return "Set confirmImport to true after reviewing the preview."
        case .previewExpired: return "The preview expired or belongs to another Hub. Create a fresh preview."
        case .previewChanged: return "The Notion workspace changed after preview. Create and review a fresh preview."
        case .backupNotConfigured: return "A configured, verified SQLite backup is required before importing."
        case .sourceMapUnavailable: return "The Notion import identity table is not installed. Apply its reviewed migration before importing."
        }
    }
}

/// Verifies the preview, creates a SQLite backup, and applies the explicitly
/// approved snapshot. The import is one-way and never calls a Notion write API.
struct NotionImportExecutionService: Sendable {
    let api: NotionAPIClient
    let database: any Database
    let hubID: String
    let backupConfiguration: LiveDatabaseBackupConfiguration?

    static func customTableName(_ title: String) -> String {
        let folded = title.folding(options: [.diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        let words = folded.split(whereSeparator: { !$0.isASCII || (!$0.isLetter && !$0.isNumber) })
        var value = words.map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined()
        value = String(value.filter(\.isASCII).prefix(TableBuilderContractService.maximumIdentifierLength))
        if value.first?.isNumber == true { value = "Table" + String(value.prefix(TableBuilderContractService.maximumIdentifierLength - 5)) }
        return value.isEmpty ? "Untitled" : value
    }

    static func allocateTargets(
        for snapshot: NotionImportSnapshot, database: any Database, hubID: String, excluding: Set<String> = [],
        tableNames: [String: String] = [:]
    ) async throws -> [String: String] {
        try await NotionImportTableAllocator.allocate(
            dataSources: snapshot.dataSources, database: database, hubID: hubID, excluding: excluding, tableNames: tableNames
        )
    }

    func execute(_ request: NotionImportCommitRequest) async throws -> NotionImportCommitResponse {
        guard request.confirmImport else { throw NotionImportExecutionError.confirmationRequired }
        guard let approval = await NotionImportApprovals.shared.consume(
            token: request.confirmationToken, hubID: hubID
        ) else { throw NotionImportExecutionError.previewExpired }

        let previewService = NotionImportPreviewService(api: api, database: database, hubID: hubID)
        let snapshot = try await previewService.refreshedSnapshot()
        guard snapshot.fingerprint == approval.fingerprint else {
            throw NotionImportExecutionError.previewChanged
        }
        guard let backupConfiguration else { throw NotionImportExecutionError.backupNotConfigured }
        guard database is SQLDatabase,
              try await LiveSchemaService(database: database).inspect().tables.contains(where: {
                  $0.name == NotionImportReference.schema
              }) else { throw NotionImportExecutionError.sourceMapUnavailable }

        let backup = try await LiveDatabaseBackupService(configuration: backupConfiguration).createBackup(using: database)
        return try await NotionImportWriter(
            api: api, database: database, hubID: hubID, backup: backup,
            backupConfiguration: backupConfiguration
        ).run(snapshot, contents: approval.contents, readAt: approval.readAt, excluding: Set(request.excludedNotionIDs))
    }
}

/// What a scoped import changes about the general one (#578).
struct NotionImportOptions: Sendable {
    /// Data source ID → table name.
    var tableNames: [String: String] = [:]
    /// Data source ID → column name → the data source whose records that column must point at.
    var foreignKeys: [String: [String: String]] = [:]
    /// Leaves out pages, page contents, icons and covers, and a life area for the tables.
    var rowsOnly = false
}

struct NotionImportWriter: Sendable {
    let api: NotionAPIClient
    let database: any Database
    let hubID: String
    let backup: LiveDatabaseBackupResult
    let backupConfiguration: LiveDatabaseBackupConfiguration?
    var options = NotionImportOptions()

    /// `contents` are the page contents read for the preview, and `readAt` is when that reading began.
    func run(
        _ snapshot: NotionImportSnapshot, contents: NotionImportContents = .init(), readAt: Date = Date(), excluding excluded: Set<String>
    ) async throws -> NotionImportCommitResponse {
        var rows: [NotionImportRowResult] = []
        var unmapped: [String] = Self.unmappedProperties(snapshot)

        guard let hub = try await Hub.find(hubID, on: database) else { throw Abort(.unauthorized, reason: "The authenticated Hub is unavailable.") }
        let targets = try await NotionImportExecutionService.allocateTargets(
            for: snapshot, database: database, hubID: hubID, excluding: excluded, tableNames: options.tableNames
        )
        let tableMap = try await prepareCustomTables(snapshot, targets: targets, excluding: excluded)

        let pageObjects = snapshot.pages.compactMap(\.objectValue)
            .filter { !NotionImportPreviewService.isDatabaseRow($0) }
        var domains: [[String: NotionJSONValue]] = []
        for object in pageObjects {
            let target = NotionImportPreviewService.target(for: Self.title(object), object: "page", notionObject: object)
            let earlier = try await existingReference(object["id"]?.stringValue ?? "", on: database)?.tableName
            // A Domain stays one when its page is renamed in Notion, and a page doesn't become one.
            if earlier == Domain.schema || (target == NotionImportPreviewService.domainPageTarget && earlier != Page.schema) { domains.append(object) }
        }
        /// Imported Domains by the Notion page that stands for them.
        var domainIDs: [String: String] = [:]
        for object in domains {
            let id = object["id"]?.stringValue ?? ""
            let title = Self.title(object)
            if excluded.contains(id) {
                rows.append(.init(notionID: id, title: title, target: "Domains", result: "skipped", recordID: nil, reason: "Excluded in the approved import request."))
                continue
            }
            do {
                let wasImported = try await existingReference(id, on: database) != nil
                guard let recordID = try await importDomain(object, hub: hub) else {
                    rows.append(.init(notionID: id, title: title, target: "Domains", result: "skipped", recordID: nil, reason: "This Domain was deleted in Gem Life after an earlier import."))
                    continue
                }
                domainIDs[NotionBlockMapper.id(id)] = recordID
                rows.append(.init(notionID: id, title: title, target: "Domains", result: wasImported ? "updated" : "created", recordID: recordID, reason: nil))
            } catch {
                rows.append(.init(notionID: id, title: title, target: "Domains", result: "failed", recordID: nil, reason: Self.safeReason(error)))
            }
        }

        let writer = NotionPageWriter(api: api, database: database, hubID: hubID, readAt: readAt)
        let tree = NotionPageTree(snapshot: snapshot, contents: contents)
        var pages = ImportedPages()
        if !options.rowsOnly {
            for object in pageObjects {
                try await importPage(object, domainIDs: domainIDs, tree: tree, excluded: excluded, writer: writer, pages: &pages, rows: &rows)
            }
        }
        /// Rows with page contents, whose own pages are made once every table is registered.
        var rowsWithContents: [(object: [String: NotionJSONValue], tableName: String, recordID: String, isNew: Bool)] = []

        for source in snapshot.dataSources where source.objectValue?["id"]?.stringValue.map({ !excluded.contains($0) }) ?? true {
            guard let sourceObject = source.objectValue,
                  let sourceID = sourceObject["id"]?.stringValue else { continue }
            let sourceTitle = Self.title(sourceObject)
            guard let baseTarget = targets[sourceID] else {
                for rowValue in snapshot.rowsByDataSourceID[sourceID] ?? [] {
                    guard let object = rowValue.objectValue else { continue }
                    rows.append(.init(notionID: object["id"]?.stringValue ?? "", title: Self.title(object), target: "Review required", result: "skipped", recordID: nil, reason: "No target table mapping exists."))
                }
                continue
            }
            let sourceRows = (snapshot.rowsByDataSourceID[sourceID] ?? []).sorted { lhs, rhs in
                guard sourceTitle.lowercased().hasPrefix("budget") else { return false }
                let left = lhs.objectValue.map(Self.budgetTarget) ?? ExpenseTransaction.schema
                let right = rhs.objectValue.map(Self.budgetTarget) ?? ExpenseTransaction.schema
                let order = [ExpenseCategory.schema: 0, ExpenseSubcategory.schema: 1, ExpenseTransaction.schema: 2]
                return (order[left] ?? 3) < (order[right] ?? 3)
            }
            for rowValue in sourceRows {
                guard let object = rowValue.objectValue,
                      let notionID = object["id"]?.stringValue else { continue }
                let title = Self.title(object)
                let target = sourceTitle.lowercased().hasPrefix("budget")
                    ? Self.budgetTarget(for: object) : baseTarget
                if excluded.contains(notionID) {
                    rows.append(.init(notionID: notionID, title: title, target: target, result: "skipped", recordID: nil, reason: "Excluded in the approved import request."))
                    continue
                }
                do {
                    let schema: LiveSchemaTableResponse
                    if let prepared = tableMap[target] { schema = prepared }
                    else { schema = try await schemaTable(target) }
                    let earlier = try await existingReference(notionID, on: database)
                    if let earlier, try await !recordExists(earlier.recordID, in: schema) {
                        rows.append(.init(notionID: notionID, title: title, target: target, result: "skipped", recordID: earlier.recordID, reason: "This record was deleted in Gem Life after an earlier import."))
                        continue
                    }
                    let wasImported = earlier != nil
                    let recordID = try await importDatabaseRow(
                        object, targetTable: target, schema: schema
                    )
                    unmapped.append(contentsOf: try await importFiles(object, tableName: target, recordID: recordID, schema: schema))
                    if !options.rowsOnly {
                        try await importPresentation(object, tableName: target, recordID: recordID)
                        if contents.blocks[NotionBlockMapper.id(notionID)]?.isEmpty == false { rowsWithContents.append((object, target, recordID, !wasImported)) }
                        if contents.unreadable.contains(NotionBlockMapper.id(notionID)) {
                            unmapped.append("\(title): Notion doesn't share its page contents")
                        }
                    }
                    rows.append(.init(notionID: notionID, title: title, target: target, result: wasImported ? "updated" : "created", recordID: recordID, reason: nil))
                } catch {
                    rows.append(.init(notionID: notionID, title: title, target: target, result: "failed", recordID: nil, reason: Self.safeReason(error)))
                }
            }
        }

        unmapped.append(contentsOf: try await resolveRelationValues(snapshot, targets: targets))
        unmapped.append(contentsOf: try await installPropertyMetadata(snapshot, targets: targets))

        if !options.rowsOnly {
            let tables = snapshot.dataSources.compactMap { $0.objectValue?["id"]?.stringValue }.compactMap { id in
                targets[id].map { (sourceID: id, table: $0) }
            }
            try await placeTables(tables, domainIDs: domainIDs, tree: tree)
            for row in rowsWithContents {
                let notionID = row.object["id"]?.stringValue ?? ""
                do {
                    let target = try await writer.recordPage(for: row.object, notionID: notionID, tableName: row.tableName, recordID: row.recordID, isNewRecord: row.isNew)
                    pages.add(target, notionID: notionID, title: NotionPageWriter.title(row.object), notes: &unmapped)
                } catch { unmapped.append("\(Self.title(row.object)): its page contents failed: \(Self.safeReason(error))") }
            }
            try await writer.arrange(pages.new, pages: pages.byID, tree: tree)
            unmapped.append(contentsOf: try await importContents(contents, pages: pages, tables: tables, writer: writer, rows: &rows))
        }

        for object in pageObjects where NotionImportPreviewService.target(for: Self.title(object), object: "page", notionObject: object)
            == NotionImportPreviewService.hubPageTarget {
            let id = object["id"]?.stringValue ?? ""
            guard !excluded.contains(id) else { continue }
            rows.append(.init(notionID: id, title: Self.title(object), target: "Hub", result: "skipped", recordID: hubID, reason: "The authenticated Hub already exists; its name and account ownership are unchanged."))
            // A page that was renamed to this keeps the reference to its page.
            if try await existingReference(id, on: database)?.tableName != Page.schema {
                try await saveReference(notionID: id, tableName: Hub.schema, recordID: hubID, on: database)
            }
        }

        let counts = Dictionary(grouping: rows, by: \.result)
        for (target, targetRows) in Dictionary(grouping: rows, by: \.target).sorted(by: { $0.key < $1.key }) {
            let targetCounts = Dictionary(grouping: targetRows, by: \.result)
            print("Notion import \(target): created=\(targetCounts["created"]?.count ?? 0) updated=\(targetCounts["updated"]?.count ?? 0) skipped=\(targetCounts["skipped"]?.count ?? 0) failed=\(targetCounts["failed"]?.count ?? 0)")
        }
        for row in rows where row.result == "skipped" || row.result == "failed" {
            print("[WARNING] Notion import \(row.result) table=\(row.target) notionID=\(row.notionID) reason=\(row.reason ?? "unspecified")")
        }
        return NotionImportCommitResponse(
            status: "completed-with-report",
            backupFileName: backup.backupFileName,
            backupSizeBytes: backup.backupSizeBytes,
            created: counts["created"]?.count ?? 0,
            updated: counts["updated"]?.count ?? 0,
            skipped: counts["skipped"]?.count ?? 0,
            failed: counts["failed"]?.count ?? 0,
            unmappedProperties: unmapped,
            rows: rows
        )
    }

    /// Nil when the owner deleted the Domain an earlier import made.
    private func importDomain(_ object: [String: NotionJSONValue], hub: Hub) async throws -> String? {
        guard let notionID = object["id"]?.stringValue else { throw Abort(.badRequest, reason: "A Notion page ID is missing.") }
        return try await database.transaction { transaction in
            if let existing = try await existingReference(notionID, on: transaction) {
                return try await Domain.query(on: transaction).filter(\.$id == existing.recordID).filter(\.$hubID == hub.id).first()?.id
            }
            let title = Self.title(object)
            // Domains belong to a hub (#676): match and create only in the importing hub.
            let domain = try await Domain.query(on: transaction).filter(\.$title == title).filter(\.$hubID == hub.id).first()
                ?? Domain(id: "NOTION-\(notionID)", title: title, description: "Imported from Notion.")
            domain.hubID = hub.id
            try await domain.save(on: transaction)
            guard let recordID = domain.id else { throw Abort(.internalServerError, reason: "Domain ID was not generated.") }
            try await saveReference(notionID: notionID, tableName: Domain.schema, recordID: recordID, on: transaction)
            return recordID
        }
    }

    /// The pages this import makes or updates, by `NotionBlockMapper.id(_:)`.
    private struct ImportedPages {
        /// Every page something can link to.
        var byID: [String: Page] = [:]
        /// The ones whose contents come from Notion.
        var writable: [(notionID: String, title: String, page: Page, isNew: Bool)] = []
        var new: [(notionID: String, page: Page)] = []

        mutating func add(_ target: NotionPageWriter.Target, notionID: String, title: String, notes: inout [String]) {
            switch target {
            case .page(let page, let isNew):
                byID[NotionBlockMapper.id(notionID)] = page
                writable.append((notionID, title, page, isNew))
                if isNew, page.recordID == nil { new.append((notionID, page)) }
            case .kept(let page, let reason):
                byID[NotionBlockMapper.id(notionID)] = page
                notes.append("\(title): \(reason)")
            case .deleted:
                notes.append("\(title): \(NotionPageWriter.deletedReason)")
            }
        }
    }

    /// Makes or finds the page. A Domain or the Hub also has a page, for the text it holds in Notion.
    private func importPage(
        _ object: [String: NotionJSONValue], domainIDs: [String: String], tree: NotionPageTree, excluded: Set<String>,
        writer: NotionPageWriter, pages: inout ImportedPages, rows: inout [NotionImportRowResult]
    ) async throws {
        let id = object["id"]?.stringValue ?? ""
        let title = NotionPageWriter.title(object)
        func report(_ result: String, recordID: String? = nil, reason: String? = nil) {
            rows.append(.init(notionID: id, title: title, target: Page.schema, result: result, recordID: recordID, reason: reason))
        }
        guard !excluded.contains(id) else { return report("skipped", reason: "Excluded in the approved import request.") }
        let target = NotionImportPreviewService.target(for: title, object: "page", notionObject: object)
        do {
            let foundID = ([NotionBlockMapper.id(id)] + tree.ancestors(of: id)).lazy.compactMap { domainIDs[$0] }.first
            let page = try await writer.page(for: object, standsForRecord: target != NotionImportPreviewService.pageTarget) { transaction in
                let domainID: String
                if let foundID { domainID = foundID } else { domainID = try await ensureDefaultNotionDomain(on: transaction) }
                return try await writer.space(forDomain: domainID, on: transaction)
            }
            var ignored: [String] = []
            pages.add(page, notionID: id, title: title, notes: &ignored)
            switch page {
            case .page(let page, let isNew): report(isNew ? "created" : "updated", recordID: page.id)
            case .kept(let page, let reason): report("skipped", recordID: page?.id, reason: reason)
            case .deleted: report("skipped", reason: NotionPageWriter.deletedReason)
            }
        } catch { report("failed", reason: Self.safeReason(error)) }
    }

    /// Writes what is in each page, once every page has an ID that a mention or a link can use.
    private func importContents(
        _ contents: NotionImportContents, pages: ImportedPages, tables: [(sourceID: String, table: String)],
        writer: NotionPageWriter, rows: inout [NotionImportRowResult]
    ) async throws -> [String] {
        var notes: [String] = []
        let shown = Set(contents.dataSources.values.joined())
        var viewIDs: [String: String] = [:]
        for (sourceID, table) in tables where shown.contains(sourceID) { viewIDs[sourceID] = try await defaultViewID(table) }

        var mapper = NotionBlockMapper()
        mapper.pages = pages.byID.compactMapValues { page in page.id.map { .init(pageID: $0, title: page.title) } }
        mapper.dataSources = contents.dataSources.mapValues { $0.filter { viewIDs[$0] != nil } }
        for (notionID, title, page, isNew) in pages.writable {
            guard let blocks = contents.blocks[NotionBlockMapper.id(notionID)] else {
                if contents.unreadable.contains(NotionBlockMapper.id(notionID)) { notes.append("\(title): Notion doesn't share its page contents") }
                continue
            }
            let mapped = mapper.map(blocks)
            notes += mapped.skipped.map { "\(title): \($0.kind) was not imported\($0.count > 1 ? " (\($0.count) times)" : "")" }
            do {
                notes += try await writer.write(mapped.blocks, to: page, isNew: isNew, viewIDs: viewIDs).map { "\(title): \($0)" }
            } catch {
                let reason = Self.safeReason(error)
                if let index = rows.firstIndex(where: { $0.notionID == notionID && $0.target == Page.schema }) {
                    rows[index] = .init(notionID: notionID, title: title, target: Page.schema, result: "failed", recordID: page.id, reason: "The page is there, without its contents: \(reason)")
                } else {
                    notes.append("\(title): its page contents failed: \(reason)")
                }
            }
        }
        return notes
    }

    private func defaultViewID(_ table: String) async throws -> String? {
        _ = try? await SchemaPageService(database: database, hubID: hubID).createPage(tableName: table)
        let views = try await TableView.query(on: database).filter(\.$hubID == hubID).filter(\.$tableName == table).sort(\.$sortOrder).all()
        return (views.first(where: \.isDefault) ?? views.first)?.id
    }

    /// Registers the tables and gives each new one the life area of the Domain it is under in Notion, or
    /// else the area Notion. Built-in tables keep what they have.
    private func placeTables(_ tables: [(sourceID: String, table: String)], domainIDs: [String: String], tree: NotionPageTree) async throws {
        try await WorkspaceTableRegistry(hubID: hubID).sync(on: database)
        let placement = ImportedTablePlacement(hubID: hubID)
        for (sourceID, table) in tables where !HubOwnedCustomTablePolicy.migrationOwnedTables.contains(table) {
            let isUnplaced = try await WorkspaceTable.query(on: database)
                .filter(\.$hubID == hubID).filter(\.$physicalName == table).filter(\.$areaID == nil).first() != nil
            guard isUnplaced else { continue }
            var domainID = tree.ancestors(of: sourceID).lazy.compactMap { domainIDs[$0] }.first
            if domainID == nil { domainID = try await ensureDefaultNotionDomain(on: database) }
            guard let domain = try await DomainService(database: database, hubID: hubID).find(id: domainID ?? "") else { continue }
            try await placement.place(
                [table], inAreaNamed: domain.title, domainID: domain.id, newDomainDescription: domain.description, on: database
            )
        }
    }

    private func ensureDefaultNotionDomain(on database: any Database) async throws -> String {
        let stableID = "NOTION-DEFAULT-\(hubID)"
        let domain = try await Domain.find(stableID, on: database)
            ?? Domain(id: stableID, title: "Notion", description: "Default domain for imported Notion pages.")
        // Imports before #676 made it without a hub.
        if domain.hubID != hubID {
            domain.hubID = hubID
            try await domain.save(on: database)
        }
        return stableID
    }

    private func importDatabaseRow(
        _ object: [String: NotionJSONValue],
        targetTable: String,
        schema: LiveSchemaTableResponse
    ) async throws -> String {
        guard let notionID = object["id"]?.stringValue else { throw Abort(.badRequest, reason: "A Notion row ID is missing.") }
        return try await database.transaction { transaction in
            if let existing = try await existingReference(notionID, on: transaction) {
                try await updateRow(object, tableName: targetTable, schema: schema, recordID: existing.recordID, on: transaction)
                return existing.recordID
            }
            let recordID = try await insertRow(object, tableName: targetTable, schema: schema, on: transaction)
            try await saveReference(notionID: notionID, tableName: targetTable, recordID: recordID, on: transaction)
            return recordID
        }
    }

    private func insertRow(_ object: [String: NotionJSONValue], tableName: String, schema: LiveSchemaTableResponse, on database: any Database) async throws -> String {
        guard let sql = database as? SQLDatabase,
              let primaryKey = schema.columns.first(where: \.primaryKey) else { throw Abort(.serviceUnavailable) }
        var values = Self.mappedValues(object, schema: schema)
        if tableName == ExpenseSubcategory.schema || tableName == ExpenseTransaction.schema {
            values["CategoryID"] = .integer(try await resolveCategoryID(object, on: database))
        }
        values["HubID"] = .text(hubID)
        if primaryKey.dataType.uppercased().contains("INT") == false {
            values[primaryKey.name] = .text(UUID().uuidString)
        }
        try Self.validateRequired(values, schema: schema)
        let columns = schema.columns.filter { values[$0.name] != nil && !(primaryKey.dataType.uppercased().contains("INT") && $0.name == primaryKey.name) }
        var query = SQLQueryString("INSERT INTO \(ident: tableName) (")
        for (index, column) in columns.enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(ident: column.name)
        }
        query.appendInterpolation(unsafeRaw: ") VALUES (")
        for (index, column) in columns.enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            append(values[column.name]!, to: &query)
        }
        query.appendInterpolation(unsafeRaw: ")")
        try await sql.raw(query).run()
        if primaryKey.dataType.uppercased().contains("INT") {
            guard let row = try await sql.raw("SELECT last_insert_rowid() AS id").first() else { throw Abort(.internalServerError) }
            return String(try row.decode(column: "id", as: Int64.self))
        }
        return values[primaryKey.name]?.string ?? ""
    }

    private func updateRow(_ object: [String: NotionJSONValue], tableName: String, schema: LiveSchemaTableResponse, recordID: String, on database: any Database) async throws {
        guard let sql = database as? SQLDatabase, let primaryKey = schema.columns.first(where: \.primaryKey) else { throw Abort(.serviceUnavailable) }
        // Defaults are for new rows only: here they would replace what the owner chose since.
        var values = Self.mappedValues(object, schema: schema, fillsDefaults: false)
        if tableName == ExpenseSubcategory.schema || tableName == ExpenseTransaction.schema {
            values["CategoryID"] = .integer(try await resolveCategoryID(object, on: database))
        }
        guard !values.isEmpty else { return }
        var query = SQLQueryString("UPDATE \(ident: tableName) SET ")
        for (index, pair) in values.sorted(by: { $0.key < $1.key }).enumerated() {
            if index > 0 { query.appendInterpolation(unsafeRaw: ", ") }
            query.appendInterpolation(ident: pair.key)
            query.appendInterpolation(unsafeRaw: " = ")
            append(pair.value, to: &query)
        }
        query.appendInterpolation(unsafeRaw: " WHERE ")
        query.appendInterpolation(ident: primaryKey.name)
        query.appendInterpolation(unsafeRaw: " = ")
        append(primaryKey.dataType.uppercased().contains("INT") ? .integer(Int64(recordID) ?? -1) : .text(recordID), to: &query)
        if schema.columns.contains(where: { $0.name == "HubID" }) {
            query.appendInterpolation(unsafeRaw: " AND \"HubID\" = ")
            query.appendInterpolation(bind: hubID)
        }
        try await sql.raw(query).run()
    }

    static func mappedValues(_ object: [String: NotionJSONValue], schema: LiveSchemaTableResponse, fillsDefaults: Bool = true) -> [String: ImportScalar] {
        let columns = Dictionary(schema.columns.map { (Self.normalized($0.name), $0.name) }, uniquingKeysWith: { first, _ in first })
        var values: [String: ImportScalar] = [:]
        let title = Self.title(object)
        if let titleColumn = columns["title"] ?? columns["service"] ?? columns["item"]
            ?? columns["institutionname"] ?? columns["employername"] ?? columns["positiontitle"]
            ?? columns["subcategory"] ?? columns["category"] {
            values[titleColumn] = .text(title)
        }
        let properties = object["properties"]?.objectValue ?? [:]
        let importedNames = Self.normalizedPropertyNames(properties)
        let earlierNames = Self.normalizedPropertyNames(properties, reserving: Self.earlierReservedNames)
        for (name, property) in properties {
            let rawType = property.objectValue?["type"]?.stringValue ?? "unknown"
            if rawType == "relation" || rawType == "rollup" { continue }
            if rawType == "date", let split = Self.splitDate(name, property: property, properties: properties, columns: columns) {
                values.merge(split) { _, new in new }
                continue
            }
            let currentKey = Self.normalized(importedNames[name] ?? Self.normalizedColumn(name))
            // Tables imported before #564 didn't reserve CreatedAt and UpdatedAt, so a name could differ.
            let key = columns[currentKey] != nil ? currentKey : Self.normalized(earlierNames[name] ?? name)
            let scalar = Self.scalar(property, type: rawType)
            guard let scalar else { continue }
            if key == "duedate", case let .text(label) = scalar,
               let mapped = NotionImportValueMapper.dueDate(label) {
                if let due = columns["due"] { values[due] = .text(String(mapped.day)) }
                if let occurrence = columns["occurrence"] { values[occurrence] = .text(mapped.occurrence) }
                continue
            }
            let normalizedKey: String
            switch key {
            case "start": normalizedKey = "startdate"
            case "end": normalizedKey = "enddate"
            case "createdtime" where columns[key] == nil: normalizedKey = "createdat"
            case "lasteditedtime" where columns[key] == nil: normalizedKey = "updatedat"
            default: normalizedKey = key
            }
            guard let column = columns[normalizedKey], !schema.columns.first(where: { $0.name == column })!.primaryKey,
                  column != "HubID" else { continue }
            if NotionImportValueMapper.isAccountLike(name) || NotionImportValueMapper.isAccountLike(column) {
                guard let protected = NotionImportValueMapper.protectedAccountScalar(scalar) else { continue }
                values[column] = protected
            } else {
                values[column] = scalar
            }
        }
        // Every Notion page has both times, even when the database shows no property for them (#564).
        if !HubOwnedCustomTablePolicy.migrationOwnedTables.contains(schema.name) {
            for (key, field) in [("createdat", "created_time"), ("updatedat", "last_edited_time")] {
                if let column = columns[key], values[column] == nil, let time = object[field]?.stringValue { values[column] = .text(time) }
            }
        }
        if schema.columns.contains(where: { $0.name == "NotionPage" }), let url = object["url"]?.stringValue {
            values["NotionPage"] = .text(url)
        }
        if fillsDefaults { for (column, fallback) in [
            ("FirstReceiptItem", ImportScalar.bool(false)), ("Quantity", .number(1)),
            ("EmployerType", .text("Organization")), ("EmploymentType", .text("Employee")),
            ("EmploymentStatus", .text("Imported")), ("EducationType", .text("Education")),
            ("Status", .text("Imported")),
        ] where schema.columns.contains(where: { $0.name == column }) && values[column] == nil {
            values[column] = fallback
        } }
        let propertiesByName = Dictionary(object["properties"]?.objectValue?.map { (Self.normalized($0.key), $0.value) } ?? [], uniquingKeysWith: { first, _ in first })
        let displayFallbacks: [(String, [String])] = [
            ("Item", ["item", "title"]), ("Category", ["category", "title"]),
            ("Subcategory", ["subcategory", "title"]), ("InstitutionName", ["institutionname", "title"]),
            ("EmployerName", ["employername", "title"]), ("Service", ["service", "title"]),
            ("PositionTitle", ["positiontitle", "title"]),
        ]
        for (column, propertyNames) in displayFallbacks where schema.columns.contains(where: { $0.name == column }) && values[column] == nil {
            let supplied = propertyNames.contains { name in
                guard let property = propertiesByName[name] else { return false }
                return Self.scalar(property, type: property.objectValue?["type"]?.stringValue ?? "unknown") != nil
            }
            if !supplied { values[column] = .text(title) }
        }
        if schema.columns.contains(where: { $0.name == "EducationType" }) {
            let allowed = ["Education", "Certification", "Training", "Other"]
            if case let .text(value)? = values["EducationType"], !allowed.contains(value) { values["EducationType"] = .text("Education") }
            if fillsDefaults, values["EducationType"] == nil { values["EducationType"] = .text("Education") }
        }
        if schema.columns.contains(where: { $0.name == "EmploymentStatus" }) {
            // EmploymentStatus is free-form in the repository model; retain any
            // supplied Notion value and use the migration's safe default only when absent.
            if fillsDefaults, values["EmploymentStatus"] == nil { values["EmploymentStatus"] = .text("Imported") }
        }
        return values
    }

    static func validateRequired(_ values: [String: ImportScalar], schema: LiveSchemaTableResponse) throws {
        for column in schema.columns where !column.nullable && column.defaultValue == nil && !column.primaryKey {
            guard values[column.name] != nil else { throw Abort(.unprocessableEntity, reason: "Required target field \(column.name) is missing from the Notion row.") }
        }
    }

    private func resolveCategoryID(_ object: [String: NotionJSONValue], on database: any Database) async throws -> Int64 {
        let properties = object["properties"]?.objectValue ?? [:]
        let directCategory = properties.first(where: { Self.normalized($0.key) == "category" })?.value
        let parentCategory = Self.budgetCategoryProperty(in: properties)
        guard let categoryProperty = directCategory ?? parentCategory,
              let scalar = Self.scalar(categoryProperty, type: categoryProperty.objectValue?["type"]?.stringValue ?? "unknown"),
              case let .text(rawValue) = scalar, !rawValue.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "The Budget row has no resolvable Category value.")
        }
        if let reference = try await existingReference(rawValue, on: database),
           reference.tableName == ExpenseCategory.schema,
           let id = Int64(reference.recordID) { return id }

        if let existing = try await ExpenseCategory.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$name == rawValue).first(), let id = existing.id {
            return Int64(id)
        }
        let category = ExpenseCategory(name: rawValue)
        category.hubID = hubID
        try await category.save(on: database)
        guard let id = category.id else { throw Abort(.internalServerError, reason: "A Budget category ID was not generated.") }
        return Int64(id)
    }

    private func schemaTable(_ name: String) async throws -> LiveSchemaTableResponse {
        guard let table = try await LiveSchemaService(database: database).inspect().tables.first(where: { $0.name == name }) else {
            throw Abort(.unprocessableEntity, reason: "The target table \(name) is not available.")
        }
        return table
    }

    private func existingReference(_ notionID: String, on database: any Database) async throws -> NotionImportReference? {
        try await NotionImportReference.find(notionID, hubID: hubID, on: database)
    }

    private func saveReference(notionID: String, tableName: String, recordID: String, on database: any Database) async throws {
        try await NotionImportReference.save(notionID, tableName: tableName, recordID: recordID, hubID: hubID, on: database)
    }

    /// A row's icon and cover, which its record shows.
    private func importPresentation(_ object: [String: NotionJSONValue], tableName: String, recordID: String) async throws {
        guard let presentation = Self.presentationJSON(object) else { return }
        let model = try await RecordPresentation.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == tableName).filter(\.$recordID == recordID).first()
            ?? RecordPresentation(hubID: hubID, tableName: tableName, recordID: recordID, presentation: presentation)
        model.presentation = presentation
        try await model.save(on: database)
    }

    private func importFiles(
        _ object: [String: NotionJSONValue],
        tableName: String,
        recordID: String,
        schema: LiveSchemaTableResponse
    ) async throws -> [String] {
        let properties = object["properties"]?.objectValue ?? [:]
        let fileProperties = properties.filter { $0.value.objectValue?["type"]?.stringValue == "files" }
        guard !fileProperties.isEmpty else { return [] }
        let store = NotionImportFileStore(database: database, hubID: hubID)
        guard store.configuration.directory != nil else {
            throw Abort(.serviceUnavailable, reason: "ASSET_DIRECTORY must be configured to import Notion files.")
        }
        var unmapped: [String] = []
        for (propertyName, property) in fileProperties {
            let column = Self.column(for: propertyName, in: properties, schema: schema)
            let files = property.objectValue?["files"]?.arrayValue ?? []
            var fileIDs: [String] = []
            for file in files {
                guard let fileObject = file.objectValue,
                      fileObject["type"]?.stringValue == "file",
                      let hostedFile = fileObject["file"]?.objectValue,
                      let url = hostedFile["url"]?.stringValue else {
                    unmapped.append("\(Self.title(object)): \(propertyName) external attachment was not downloaded")
                    continue
                }
                let (data, mimeType) = try await api.downloadHostedFile(url: url, maximumBytes: store.configuration.maxBytes)
                let saved = try await store.save(
                    data, mimeType: mimeType, name: fileObject["name"]?.stringValue ?? "notion-attachment", fileKind: "notion-import",
                    ownerType: "NotionImport.\(tableName).\(propertyName)", ownerID: recordID
                )
                if let id = saved.file.id { fileIDs.append(id) }
            }
            if let column, !fileIDs.isEmpty {
                try await updateColumn(
                    tableName: tableName,
                    columnName: column.name,
                    recordID: recordID,
                    value: fileIDs.joined(separator: ";"),
                    schema: schema
                )
            } else if !fileIDs.isEmpty {
                unmapped.append("\(Self.title(object)): \(propertyName) has no matching GemLife file column")
            }
        }
        return unmapped
    }

    private func updateColumn(
        tableName: String,
        columnName: String,
        recordID: String,
        value: String,
        schema: LiveSchemaTableResponse
    ) async throws {
        guard let sql = database as? SQLDatabase,
              let primaryKey = schema.columns.first(where: \.primaryKey) else { throw Abort(.serviceUnavailable) }
        var query = SQLQueryString("UPDATE \(ident: tableName) SET \(ident: columnName) = \(bind: value) WHERE \(ident: primaryKey.name) = ")
        if primaryKey.dataType.uppercased().contains("INT") {
            guard let id = Int64(recordID) else { throw Abort(.unprocessableEntity, reason: "The target record ID is invalid.") }
            query.appendInterpolation(bind: id)
        } else { query.appendInterpolation(bind: recordID) }
        if schema.columns.contains(where: { $0.name == "HubID" }) {
            query.appendInterpolation(unsafeRaw: " AND \"HubID\" = ")
            query.appendInterpolation(bind: hubID)
        }
        try await sql.raw(query).run()
    }

    private func recordExists(_ recordID: String, in table: LiveSchemaTableResponse) async throws -> Bool {
        guard let sql = database as? SQLDatabase, let key = table.columns.first(where: \.primaryKey) else { return false }
        return try await sql.raw("""
            SELECT 1 AS found FROM \(ident: table.name)
            WHERE CAST(\(ident: key.name) AS TEXT) = \(bind: recordID) AND "HubID" = \(bind: hubID)
            """).first() != nil
    }

    private func resolveRelationValues(_ snapshot: NotionImportSnapshot, targets: [String: String]) async throws -> [String] {
        var unmapped: [String] = []
        for source in snapshot.dataSources {
            guard let sourceObject = source.objectValue,
                  let sourceID = sourceObject["id"]?.stringValue,
                  let tableName = targets[sourceID] else { continue }
            let sourceTitle = Self.title(sourceObject)
            let sourceRows = snapshot.rowsByDataSourceID[sourceID] ?? []
            for row in sourceRows {
                guard let object = row.objectValue,
                      let notionID = object["id"]?.stringValue,
                      let reference = try await existingReference(notionID, on: database) else { continue }
                let rowTable = sourceTitle.lowercased().hasPrefix("budget")
                    ? Self.budgetTarget(for: object) : tableName
                guard reference.tableName == rowTable,
                      let rowSchema = try? await schemaTable(rowTable) else { continue }
                let properties = object["properties"]?.objectValue ?? [:]
                for (propertyName, property) in properties where property.objectValue?["type"]?.stringValue == "relation" {
                    let ids = property.objectValue?["relation"]?.arrayValue?.compactMap { $0.objectValue?["id"]?.stringValue } ?? []
                    guard ids.count == 1,
                          let targetReference = try await existingReference(ids[0], on: database),
                          try await recordExists(targetReference.recordID, in: schemaTable(targetReference.tableName)),
                          let column = Self.column(for: propertyName, in: properties, schema: rowSchema) else {
                        unmapped.append("\(Self.title(object)): \(propertyName) relation needs review")
                        continue
                    }
                    try await updateColumn(tableName: rowTable, columnName: column.name, recordID: reference.recordID, value: targetReference.recordID, schema: rowSchema)
                }
            }
        }
        return unmapped
    }

    func installPropertyMetadata(_ snapshot: NotionImportSnapshot, targets: [String: String]) async throws -> [String] {
        var unmapped: [String] = []
        let tablesBySourceID = Dictionary(uniqueKeysWithValues: snapshot.dataSources.compactMap { value -> (String, String)? in
            guard let object = value.objectValue,
                  let id = object["id"]?.stringValue,
                  let table = targets[id] else { return nil }
            return (id, table)
        })
        for source in snapshot.dataSources {
            guard let sourceObject = source.objectValue,
                  let sourceTitle = sourceObject["title"]?.arrayValue?.compactMap({ $0.objectValue?["plain_text"]?.stringValue }).joined(),
                  let tableName = targets[sourceObject["id"]?.stringValue ?? ""],
                  let rawProperties = sourceObject["properties"]?.objectValue else { continue }
            let sourceSchema: LiveSchemaTableResponse
            do { sourceSchema = try await schemaTable(tableName) }
            catch { continue }

            for (propertyName, property) in rawProperties {
                let type = property.objectValue?["type"]?.stringValue ?? "unknown"
                guard let column = Self.column(for: propertyName, in: rawProperties, schema: sourceSchema) else { continue }
                if let columnType: TableColumnPropertyType = switch type {
                    case "select": .select
                    case "multi_select": .multiSelect
                    case "status": .status
                    default: nil
                } {
                    let optionContainer = property.objectValue?[type]?.objectValue ?? [:]
                    let options = optionContainer["options"]?.arrayValue?.compactMap { $0.objectValue?["name"]?.stringValue }
                        ?? optionContainer["groups"]?.arrayValue?.flatMap { $0.objectValue?["options"]?.arrayValue ?? [] }
                            .compactMap { $0.objectValue?["name"]?.stringValue }
                        ?? []
                    let service = TableColumnDefinitionService(database: database, hubID: hubID)
                    let existing = try await service.definition(tableName: tableName, columnName: column.name)
                    // A different type means the owner changed it since the last import. A built-in table's
                    // text columns got theirs from the backfill, so there only an option type counts.
                    if let existing, let type = TableColumnPropertyType(rawValue: existing.propertyType), type != columnType,
                       type.usesOptions || !HubOwnedCustomTablePolicy.migrationOwnedTables.contains(tableName) { continue }
                    let colors = Dictionary((try? existing?.options())?.map { ($0.value, $0.color) } ?? [], uniquingKeysWith: { first, _ in first })
                    let request = TableColumnDefinitionRequest(
                        propertyType: columnType,
                        options: options.map { TableColumnOption(value: $0, color: colors[$0] ?? nil) }
                    )
                    do { _ = try await service.save(tableName: tableName, columnName: column.name, input: request) }
                    catch { unmapped.append("\(sourceTitle): \(propertyName) options need review") }
                }
            }

            let relations = rawProperties.filter { $0.value.objectValue?["type"]?.stringValue == "relation" }
            guard !relations.isEmpty else { continue }
            do {
                _ = try await SchemaPageService(database: database, hubID: hubID).createPage(tableName: tableName)
                var requests = try await TablePropertyService(database: database, hubID: hubID).definitions(tableName: tableName).map { saved in
                    TablePropertyDefinitionRequest(
                        id: saved.id, name: saved.name, kind: saved.kind,
                        sourceColumnName: saved.sourceColumnName, targetTableName: saved.targetTableName,
                        targetKeyColumnName: saved.targetKeyColumnName, targetDisplayColumnName: saved.targetDisplayColumnName,
                        relationDefinitionID: saved.relationDefinitionID, targetColumnName: saved.targetColumnName,
                        filterByDefinitionID: saved.filterByDefinitionID, targetFilterColumnName: saved.targetFilterColumnName
                    )
                }
                var relationIDs: [String: String] = [:]
                for (name, property) in relations {
                    let relation = property.objectValue?["relation"]?.objectValue ?? [:]
                    let targetID = relation["data_source_id"]?.stringValue ?? relation["database_id"]?.stringValue
                    guard let targetID, let targetTable = tablesBySourceID[targetID],
                          let sourceColumn = Self.column(for: name, in: rawProperties, schema: sourceSchema),
                          let targetSchema = try? await schemaTable(targetTable),
                          let key = targetSchema.columns.first(where: \.primaryKey),
                          let display = Self.displayColumn(in: targetSchema) else {
                        unmapped.append("\(sourceTitle): \(name) relation target is not mapped")
                        continue
                    }
                    _ = try await SchemaPageService(database: database, hubID: hubID).createPage(tableName: targetTable)
                    // A repeat import keeps the saved relation, and any lookup that uses it.
                    if let saved = requests.first(where: { $0.kind == .relation && $0.sourceColumnName == sourceColumn.name }) {
                        relationIDs[name] = saved.id
                        continue
                    }
                    let id = UUID().uuidString
                    relationIDs[name] = id
                    requests.append(TablePropertyDefinitionRequest(
                        id: id, name: name, kind: .relation,
                        sourceColumnName: sourceColumn.name, targetTableName: targetTable,
                        targetKeyColumnName: key.name, targetDisplayColumnName: display.name,
                        relationDefinitionID: nil, targetColumnName: nil,
                        filterByDefinitionID: nil, targetFilterColumnName: nil
                    ))
                }
                for (name, property) in rawProperties where property.objectValue?["type"]?.stringValue == "rollup" {
                    if requests.contains(where: { $0.kind == .lookup && $0.name == name }) { continue }
                    let rollup = property.objectValue?["rollup"]?.objectValue ?? [:]
                    guard rollup["function"]?.stringValue == "show_original" else {
                        unmapped.append("\(sourceTitle): \(name) rollup aggregation is not supported by GemLife lookups")
                        continue
                    }
                    let relationName = rollup["relation_property_name"]?.stringValue
                    let targetColumn = rollup["rollup_property_name"]?.stringValue
                    guard let relationName, let relationID = relationIDs[relationName],
                          let targetColumn else {
                        unmapped.append("\(sourceTitle): \(name) rollup requires its relation to be imported")
                        continue
                    }
                    // The rolled-up property's own column, which a name alone can miss (Title, a split date).
                    let targetSourceID = relations[relationName]?.objectValue?["relation"]?.objectValue
                        .flatMap { $0["data_source_id"]?.stringValue ?? $0["database_id"]?.stringValue }
                    let targetProperties = snapshot.dataSources.compactMap(\.objectValue)
                        .first { $0["id"]?.stringValue == targetSourceID }?["properties"]?.objectValue ?? [:]
                    var targetColumnName = Self.normalizedColumn(targetColumn)
                    if let targetTable = targetSourceID.flatMap({ tablesBySourceID[$0] }), let targetSchema = try? await schemaTable(targetTable) {
                        let targetType = targetProperties[targetColumn]?.objectValue?["type"]?.stringValue
                        let candidate = targetType == "title"
                            ? Self.displayColumn(in: targetSchema)?.name
                            : Self.splitDateNames(targetProperties, names: Self.normalizedPropertyNames(targetProperties))[targetColumn]
                                .flatMap { split in targetSchema.columns.first { $0.name == split.start }?.name }
                                ?? Self.column(for: targetColumn, in: targetProperties, schema: targetSchema)?.name
                        targetColumnName = candidate ?? targetColumnName
                    }
                    requests.append(TablePropertyDefinitionRequest(
                        id: UUID().uuidString, name: name, kind: .lookup,
                        sourceColumnName: nil, targetTableName: nil,
                        targetKeyColumnName: nil, targetDisplayColumnName: nil,
                        relationDefinitionID: relationID, targetColumnName: targetColumnName,
                        filterByDefinitionID: nil, targetFilterColumnName: nil
                    ))
                }
                _ = try await TablePropertyService(database: database, hubID: hubID).replace(tableName: tableName, definitions: requests)
            } catch {
                unmapped.append("\(sourceTitle): relation definitions could not be installed")
            }
        }
        return unmapped
    }

    private static func displayColumn(in table: LiveSchemaTableResponse) -> LiveSchemaColumnResponse? {
        let columns = Dictionary(table.columns.map { (normalized($0.name), $0) }, uniquingKeysWith: { first, _ in first })
        return columns["title"] ?? columns["service"] ?? columns["category"] ?? columns["employername"]
            ?? columns["institutionname"] ?? columns["item"]
    }

    private func prepareCustomTables(_ snapshot: NotionImportSnapshot, targets: [String: String], excluding: Set<String>) async throws -> [String: LiveSchemaTableResponse] {
        guard let sqlDatabase = database as? SQLDatabase else { throw Abort(.internalServerError) }
        let sources = snapshot.dataSources
        let validator = TableBuilderContractService(columnLimit: TableBuilderContractService.maximumColumns * 2)
        var definitions: [(sourceID: String, target: String, definition: ValidatedTableDefinition, properties: [String: NotionJSONValue])] = []
        let existingTables = try await LiveSchemaService(database: database).inspect().tables
        let existingNames = Set(existingTables.map { $0.name.lowercased() })
        var result: [String: LiveSchemaTableResponse] = [:]
        for source in sources.sorted(by: { ($0.objectValue?["id"]?.stringValue ?? "") < ($1.objectValue?["id"]?.stringValue ?? "") }) {
            guard let object = source.objectValue,
                  let sourceID = object["id"]?.stringValue,
                  !excluding.contains(sourceID) else { continue }
            guard let target = targets[sourceID],
                  ![ServiceAccount.schema, ExpenseTransaction.schema, Employment.schema, Education.schema,
                    ExpenseCategory.schema, ExpenseSubcategory.schema].contains(target) else { continue }
            if let existing = existingTables.first(where: { $0.name == target }) {
                result[target] = existing
            } else {
                guard !existingNames.contains(target.lowercased()) else { throw Abort(.conflict) }
                let definition = try validator.validate(TableBuilderRequest(tableName: target, columns: Self.customColumns(from: object["properties"])))
                definitions.append((sourceID, target, definition, object["properties"]?.objectValue ?? [:]))
            }
        }
        // Every definition is validated before the first DDL or reference write.
        for (sourceID, target, definition, properties) in definitions {
            let foreignKeys = (options.foreignKeys[sourceID] ?? [:]).compactMapValues { targets[$0] }
            try await sqlDatabase.raw(SQLQueryString(UserTableCreationService.buildCreateTableSQL(for: definition, foreignKeys: foreignKeys))).run()
            try await RecordLinkTriggers.install(onTableNamed: target, database: database)
            let schema = try await LiveSchemaService(database: database).inspect()
            guard let table = schema.tables.first(where: { $0.name == target }) else { throw Abort(.internalServerError) }
            result[target] = table
            try await defineColumns(of: table, properties: properties, rows: snapshot.rowsByDataSourceID[sourceID] ?? [])
            if let backupConfiguration {
                try await LiveMigrationAuditService(database: database, databaseIdentity: backupConfiguration.databaseIdentity)
                    .record(migrationName: "notion-import-create-\(target)", result: "succeeded", backupFileName: backup.backupFileName)
            }
        }
        for source in sources.sorted(by: { ($0.objectValue?["id"]?.stringValue ?? "") < ($1.objectValue?["id"]?.stringValue ?? "") }) {
            guard let object = source.objectValue, let sourceID = object["id"]?.stringValue,
                  !excluding.contains(sourceID), let target = targets[sourceID], result[target] != nil,
                  ![ServiceAccount.schema, ExpenseTransaction.schema, Employment.schema, Education.schema,
                    ExpenseCategory.schema, ExpenseSubcategory.schema].contains(target) else { continue }
            _ = try await SchemaPageService(database: database, hubID: hubID).createPage(tableName: target)
            try await saveReference(notionID: sourceID, tableName: target, recordID: "__table__", on: database)
        }
        return result
    }

    /// Stores a type, and the name it had in Notion, for every column of a table the import created (#564).
    /// Options and relations are added once every row is in, by `installPropertyMetadata`.
    func defineColumns(of table: LiveSchemaTableResponse, properties: [String: NotionJSONValue], rows: [NotionJSONValue]) async throws {
        let imported = Dictionary(Self.importedColumns(properties).map { ($0.name, $0) }, uniquingKeysWith: { first, _ in first })
        let titleName = properties.first { $0.value.objectValue?["type"]?.stringValue == "title" }?.key
        let existing = Set(try await TableColumnDefinition.query(on: database)
            .filter(\.$hubID == hubID).filter(\.$tableName == table.name).all().map(\.columnName))
        for column in table.columns where !existing.contains(column.name) {
            var definition = ColumnTypeInference.storedType(for: column, in: table.name)
            var displayName: String?
            var includesTime: Bool?
            switch column.name {
            case "Title": (definition, displayName) = (.init(.title), titleName)
            case "CreatedAt": (definition, includesTime) = (.init(.createdTime), true)
            case "UpdatedAt": (definition, includesTime) = (.init(.lastEditedTime), true)
            default:
                guard let source = imported[column.name] else { break }
                definition = .init(source.type, source.numberFormat)
                displayName = source.displayName
                if source.type == .date {
                    includesTime = rows.contains { row in
                        let date = row.objectValue?["properties"]?.objectValue?[source.notionName]?.objectValue?["date"]?.objectValue
                        return date?["start"]?.stringValue?.contains("T") == true || date?["end"]?.stringValue?.contains("T") == true
                    }
                }
            }
            let row = try TableColumnDefinition(
                hubID: hubID, tableName: table.name, columnName: column.name, propertyType: definition.type, options: []
            )
            row.displayFormat = definition.numberFormat?.rawValue
            let name = displayName?.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespaces).prefix(100)
            if let name, !name.isEmpty, name != ColumnTypeInference.label(column.name) { row.displayName = String(name) }
            row.includesTime = includesTime
            try await row.create(on: database)
        }
    }

    private static func title(_ object: [String: NotionJSONValue]) -> String {
        if let title = object["title"]?.arrayValue?.compactMap({ $0.objectValue?["plain_text"]?.stringValue }).joined(), !title.isEmpty { return title }
        let properties = object["properties"]?.objectValue ?? [:]
        for property in properties.values where property.objectValue?["type"]?.stringValue == "title" {
            let value = property.objectValue?["title"]?.arrayValue?.compactMap { $0.objectValue?["plain_text"]?.stringValue }.joined() ?? ""
            if !value.isEmpty { return value }
        }
        return "Untitled"
    }

    static func budgetTarget(for object: [String: NotionJSONValue]) -> String {
        let properties = object["properties"]?.objectValue ?? [:]
        let names = Set(properties.keys.map(normalized))
        let transactionIndicators: Set<String> = ["item", "transactiondate", "quantity", "total", "paidprice", "regularprice", "merchant"]
        if !names.isDisjoint(with: transactionIndicators) { return ExpenseTransaction.schema }
        if names.contains("subcategory") || names.contains("subcategoryname") { return ExpenseSubcategory.schema }
        return ExpenseCategory.schema
    }

    static func budgetCategoryProperty(in properties: [String: NotionJSONValue]) -> NotionJSONValue? {
        properties.first(where: { ["parentcategory", "categoryname"].contains(normalized($0.key)) })?.value
    }

    /// One column the import creates, and the Notion property its values come from.
    struct ImportedColumn: Equatable, Sendable {
        let name: String
        let notionName: String
        let displayName: String
        let dataType: SQLiteColumnType
        let type: TableColumnPropertyType
        var numberFormat: ColumnDisplayFormat? = nil
    }

    static func customColumns(from value: NotionJSONValue?) throws -> [TableBuilderColumnRequest] {
        (importedColumns(value?.objectValue ?? [:]).map { ($0.name, $0.dataType) } + [("CreatedAt", .text), ("UpdatedAt", .text)])
            .sorted { $0.0 < $1.0 }
            .map { TableBuilderColumnRequest(name: $0.0, dataType: $0.1, nullable: true, defaultValue: nil, primaryKey: false, unique: false) }
    }

    /// The columns for a data source's own properties. `Title`, `CreatedAt` and `UpdatedAt` are added to every table.
    static func importedColumns(_ properties: [String: NotionJSONValue]) -> [ImportedColumn] {
        let names = normalizedPropertyNames(properties)
        let dates = splitDateNames(properties, names: names)
        return properties.sorted(by: { $0.key < $1.key }).flatMap { name, property -> [ImportedColumn] in
            let notionType = property.objectValue?["type"]?.stringValue ?? "unknown"
            if ["title", "rollup", "created_time", "last_edited_time", "people"].contains(notionType) { return [] }
            if let split = dates[name] {
                return [
                    ImportedColumn(name: split.start, notionName: name, displayName: "\(name) start", dataType: .text, type: .date),
                    ImportedColumn(name: split.end, notionName: name, displayName: "\(name) end", dataType: .text, type: .date),
                ]
            }
            let column = names[name] ?? normalizedColumn(name)
            switch notionType {
            case "number":
                // Notion stores 25% as 0.25 and Gem Life as 25, so a percent stays a plain number.
                let format = property.objectValue?["number"]?.objectValue?["format"]?.stringValue
                return [ImportedColumn(name: column, notionName: name, displayName: name, dataType: .real, type: .number,
                                       numberFormat: format == "dollar" ? .currency : nil)]
            case "unique_id":
                return [ImportedColumn(name: column, notionName: name, displayName: name, dataType: .integer, type: .number)]
            case "checkbox":
                return [ImportedColumn(name: column, notionName: name, displayName: name, dataType: .integer, type: .checkbox)]
            default:
                let types: [String: TableColumnPropertyType] = [
                    "url": .url, "email": .email, "phone_number": .phone, "files": .files,
                    "select": .select, "multi_select": .multiSelect, "status": .status,
                ]
                return [ImportedColumn(name: column, notionName: name, displayName: name, dataType: .text, type: types[notionType] ?? .text)]
            }
        }
    }

    /// The start and end columns of each date property, distinct from every other column.
    private static func splitDateNames(_ properties: [String: NotionJSONValue], names: [String: String]) -> [String: (start: String, end: String)] {
        let isDate = { (name: String) in properties[name]?.objectValue?["type"]?.stringValue == "date" }
        var used = Set(names.filter { !isDate($0.key) }.values.map { $0.lowercased() }).union(reservedNames)
        var result: [String: (start: String, end: String)] = [:]
        for name in names.keys.sorted() where isDate(name) {
            let base = String((names[name] ?? "Date").prefix(TableBuilderContractService.maximumIdentifierLength - 8))
            result[name] = (normalizedColumn(base + "Start", used: &used), normalizedColumn(base + "End", used: &used))
        }
        return result
    }

    /// A date property's values for a table that has its split columns, or nil for one that keeps it in a single column.
    private static func splitDate(
        _ name: String, property: NotionJSONValue, properties: [String: NotionJSONValue], columns: [String: String]
    ) -> [String: ImportScalar]? {
        let names = normalizedPropertyNames(properties)
        let splits = splitDateNames(properties, names: names)
        guard let split = splits[name],
              let start = columns[normalized(split.start)], let end = columns[normalized(split.end)] else { return nil }
        // An earlier import of "Trip", "Trip Start" and "Trip End" has those names as single columns, not as Trip's range.
        let isTaken = splits.contains { other, otherSplit in
            other != name && [start, end].map(normalized).contains(normalized(names[other] ?? other))
                && (columns[normalized(otherSplit.start)] == nil || columns[normalized(otherSplit.end)] == nil)
        }
        if isTaken, columns[normalized(names[name] ?? name)] != nil { return nil }
        let date = property.objectValue?["date"]?.objectValue
        return [
            start: (date?["start"]?.stringValue).map(ImportScalar.text) ?? .null,
            end: (date?["end"]?.stringValue).map(ImportScalar.text) ?? .null,
        ]
    }

    /// The column that holds a Notion property, in a table this or an earlier import created, or in a built-in table.
    private static func column(for name: String, in properties: [String: NotionJSONValue], schema: LiveSchemaTableResponse) -> LiveSchemaColumnResponse? {
        let candidates = [normalizedPropertyNames(properties)[name], normalizedPropertyNames(properties, reserving: earlierReservedNames)[name], name]
        for candidate in candidates.compactMap({ $0 }).map(normalized) {
            if let column = schema.columns.first(where: { normalized($0.name) == candidate }) { return column }
        }
        return nil
    }

    private static let earlierReservedNames: Set<String> = ["id", "hubid", "title"]
    private static let reservedNames = earlierReservedNames.union(["createdat", "updatedat"])

    private static func normalizedPropertyNames(_ properties: [String: NotionJSONValue], reserving reserved: Set<String>? = nil) -> [String: String] {
        var used = reserved ?? reservedNames
        return Dictionary(uniqueKeysWithValues: properties.keys.sorted().map { name in
            (name, normalizedColumn(name, used: &used))
        })
    }

    static func normalizedColumn(_ value: String, used: inout Set<String>) -> String {
        let folded = value.folding(options: [.diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        let parts = folded.split(whereSeparator: { !$0.isASCII || (!$0.isLetter && !$0.isNumber) })
        var base = parts.map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined()
        base = String(base.filter(\.isASCII).prefix(TableBuilderContractService.maximumIdentifierLength))
        if base.first?.isNumber == true { base = "Field" + String(base.prefix(TableBuilderContractService.maximumIdentifierLength - 5)) }
        if base.isEmpty { base = "Field" }
        let maxLength = TableBuilderContractService.maximumIdentifierLength
        var candidate = base
        var suffix = 2
        while !used.insert(candidate.lowercased()).inserted {
            let ending = String(suffix)
            candidate = String(base.prefix(maxLength - ending.count)) + ending
            suffix += 1
        }
        return candidate
    }

    private static func normalizedColumn(_ value: String) -> String {
        var reserved: Set<String> = ["id", "hubid", "title"]
        return normalizedColumn(value, used: &reserved)
    }

    private static func normalized(_ value: String) -> String {
        String(value.lowercased().filter { $0.isLetter || $0.isNumber })
    }

    private static func scalar(_ property: NotionJSONValue, type: String) -> ImportScalar? {
        guard let object = property.objectValue, let value = object[type] else { return nil }
        switch type {
        case "title", "rich_text":
            return .text(value.arrayValue?.compactMap { $0.objectValue?["plain_text"]?.stringValue }.joined() ?? "")
        case "number":
            if case .number(let number) = value { return .number(number) }
        case "select", "status": return .text(value.objectValue?["name"]?.stringValue ?? "")
        case "multi_select": return .text(value.arrayValue?.compactMap { $0.objectValue?["name"]?.stringValue }.joined(separator: ";") ?? "")
        case "date":
            let date = value.objectValue ?? [:]
            return .text([date["start"]?.stringValue, date["end"]?.stringValue].compactMap { $0 }.joined(separator: "/"))
        case "url", "email", "phone_number": return .text(value.stringValue ?? "")
        case "checkbox": if let checked = value.boolValue { return .bool(checked) }
        case "unique_id":
            let id = value.objectValue?["number"]
            if case .number(let number) = id { return .integer(Int64(number)) }
            if id == .null { return .null }
        case "created_time", "last_edited_time": return .text(value.stringValue ?? "")
        case "relation": return .text(value.arrayValue?.compactMap { $0.objectValue?["id"]?.stringValue }.joined(separator: ";") ?? "")
        case "formula":
            let formula = value.objectValue ?? [:]
            if let formulaType = formula["type"]?.stringValue { return scalar(.object([formulaType: formula[formulaType] ?? .null]), type: formulaType) }
        case "rollup": return .text(String(describing: value.foundationValue))
        default: break
        }
        return nil
    }

    private static func presentationJSON(_ object: [String: NotionJSONValue]) -> String? {
        var value: [String: Any] = [:]
        if let icon = object["icon"]?.foundationValue, !(icon is NSNull) { value["icon"] = icon }
        if let cover = object["cover"]?.foundationValue, !(cover is NSNull) { value["cover"] = cover }
        guard !value.isEmpty, JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private static func unmappedProperties(_ snapshot: NotionImportSnapshot) -> [String] {
        snapshot.dataSources.flatMap { source -> [String] in
            guard let object = source.objectValue else { return [] }
            let title = Self.title(object)
            return (object["properties"]?.objectValue ?? [:]).compactMap { name, property in
                let type = property.objectValue?["type"]?.stringValue ?? "unknown"
                guard NotionImportValueMapper.propertyType(type).requiresReview else { return nil }
                switch type {
                case "rollup": return "\(title): \(name) rollup requires review; only direct lookup values can be recreated"
                case "formula": return "\(title): \(name) formula result can be copied as text; its calculation needs review"
                case "checkbox": return "\(title): \(name) checkbox value can be stored as 0/1; presentation needs review"
                default: return "\(title): \(name) (\(type)) requires review and was not imported"
                }
            }
        }
    }

    private static func safeReason(_ error: Error) -> String {
        if let abort = error as? Abort { return abort.reason }
        return "The row could not be written. Review the target schema and required properties."
    }

    private func append(_ value: ImportScalar, to query: inout SQLQueryString) {
        switch value {
        case .text(let value): query.appendInterpolation(bind: value)
        case .number(let value): query.appendInterpolation(bind: value)
        case .integer(let value): query.appendInterpolation(bind: value)
        case .bool(let value): query.appendInterpolation(bind: value ? 1 : 0)
        case .null: query.appendInterpolation(unsafeRaw: "NULL")
        }
    }
}

