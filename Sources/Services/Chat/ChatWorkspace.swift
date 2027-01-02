import Fluent
import Foundation
import SQLKit

/// What an agent on the Chat page can do in Gem Life itself: look at one hub's own tables (#873), and find, read and
/// add pages (#869, in `ChatWorkspacePages.swift`). It can't change or delete anything.
///
/// Names, fields, counts and pages are given at once. The records of a table are given only after the owner said yes to
/// that table, and a page or text is added only after a yes to exactly that one. Make a new one for each answer, so a
/// yes never lasts longer than that.
actor ChatWorkspace {
    static let app = "Gem Life"
    static let listTables = "list_tables"
    static let describeTable = "describe_table"
    static let readRecords = "read_records"

    static let maximumRecords = 200
    /// Characters in one answer, and in one value. An agent can ask for the rest.
    static let maximumText = 40_000
    static let maximumValue = 2_000

    struct Tool: Sendable {
        let name: String
        let description: String
        let input: WorkspaceJSON
        /// False when it adds something.
        var onlyReads = true
    }

    /// Something the agent did wrong, in words for it.
    struct Refusal: Error, Equatable {
        let message: String
    }

    static let tools = tableTools + pageTools

    private static let tableTools: [Tool] = [
        Tool(
            name: listTables,
            description: "List the tables in the owner's Gem Life, with how many fields and records each one has.",
            input: schema([:])
        ),
        Tool(
            name: describeTable,
            description: "Describe one Gem Life table without its records: each field's name and type, how many records leave it empty, "
                + "how many different values it has, and the tables it links to.",
            input: schema(["table": text("The table's `table` name from \(listTables).")], required: ["table"])
        ),
        Tool(
            name: readRecords,
            description: "Read the records of one Gem Life table. Gem Life asks the owner first, once for each table. "
                + "Use \(describeTable) when names and counts are enough.",
            input: schema([
                "table": text("The table's `table` name from \(listTables)."),
                "limit": number("How many records, up to \(maximumRecords). 50 when left out."),
                "offset": number("How many records to skip. 0 when left out."),
            ], required: ["table"])
        ),
    ]

    static func schema(_ properties: [String: WorkspaceJSON], required: [String] = []) -> WorkspaceJSON {
        .object([
            "type": .string("object"), "properties": .object(properties), "required": .array(required.map { .string($0) }),
            "additionalProperties": .bool(false),
        ])
    }

    static func text(_ description: String) -> WorkspaceJSON {
        .object(["type": .string("string"), "description": .string(description)])
    }

    static func number(_ description: String) -> WorkspaceJSON {
        .object(["type": .string("integer"), "minimum": .number(0), "description": .string(description)])
    }

    let database: any Database
    let hubID: String
    /// The tables whose records the owner said yes to.
    private var allowed: Set<String> = []
    /// What the owner said yes to adding, and isn't added yet.
    var allowedAdditions: [(tool: String, input: WorkspaceJSON)] = []

    init(database: any Database, hubID: String) {
        self.database = database
        self.hubID = hubID
    }

    // MARK: Asking first

    /// What to ask the owner before this call, or nil when it needs no yes or can't be answered anyway.
    func question(id: String, tool: String, input: WorkspaceJSON) async -> ChatChange? {
        if Self.addingTools.contains(tool) { return await additionQuestion(id: id, tool: tool, input: input) }
        guard tool == Self.readRecords, let (table, _) = try? await readable(input), !allowed.contains(table.physicalName) else { return nil }
        let count = (try? await self.count(table.physicalName)) ?? 0
        return ChatChange(
            id: id, app: Self.app, action: "Read records", summary: "Read records: \(table.title)",
            details: [
                .init(label: "Table", value: table.title),
                .init(label: "Records", value: "\(count)"),
                .init(label: "Fields", value: table.fields.compactMap { field in
                    field.columnName.map { Self.shownName(field.name, Self.rule(for: $0, in: table.physicalName)) }
                }.joined(separator: ", ")),
            ],
            isLookup: true
        )
    }

    /// The card says which values stay hidden after a yes.
    private static func shownName(_ name: String, _ rule: BackupCSVRedaction.Rule) -> String {
        switch rule {
        case .keep: name
        case .mask: "\(name) (last digits only)"
        case .withhold: "\(name) (stays hidden)"
        }
    }

    /// The owner said yes to this call.
    func allow(_ tool: String, _ input: WorkspaceJSON) async {
        if Self.addingTools.contains(tool) { return allowedAdditions.append((tool, input)) }
        if let (table, _) = try? await readable(input) { allowed.insert(table.physicalName) }
    }

    // MARK: Answering

    /// The tool's answer as JSON text.
    func call(_ tool: String, _ input: WorkspaceJSON) async throws -> String {
        switch tool {
        case Self.listTables: try await list()
        case Self.describeTable: try await describe(try await table(input))
        case Self.readRecords: try await read(input)
        case Self.listSpaces: try await spaces()
        case Self.findPages: try await find(input)
        case Self.readPage: try await readPage(input)
        case Self.createPage, Self.addToPage: try await add(tool, input)
        default: throw Refusal(message: "Gem Life has no tool with this name.")
        }
    }

    static func json(_ value: WorkspaceJSON) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }

    private func sql() throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase else { throw Refusal(message: "Gem Life's tables can't be read now.") }
        return sql
    }

    /// The tables of the Databases map: the owner's, and those a page of Gem Life looks after. Never a system table.
    private func map() async throws -> SchemaMapResponse {
        try await SchemaMapService(database: database, hubID: hubID).map()
    }

    private func table(_ input: WorkspaceJSON) async throws -> (table: SchemaMapTableResponse, map: SchemaMapResponse) {
        guard case .object(let fields) = input, case .string(let name)? = fields["table"] else {
            throw Refusal(message: "Say which table, with its name from \(Self.listTables).")
        }
        let map = try await map()
        guard let table = map.tables.first(where: { $0.physicalName == name })
            ?? map.tables.first(where: { $0.title.lowercased() == name.lowercased() })
        else { throw Refusal(message: "Gem Life has no table with this name. Look it up with \(Self.listTables).") }
        return (table, map)
    }

    /// A table whose records are open to general tools, and its columns as they are in the database.
    private func readable(_ input: WorkspaceJSON) async throws -> (table: SchemaMapTableResponse, columns: [LiveSchemaColumnResponse]) {
        let table = try await table(input).table
        let live = try await LiveSchemaService(database: database).inspect().tables.first { $0.name == table.physicalName }
        guard let live, HubOwnedCustomTablePolicy.isEligible(live) else {
            throw Refusal(message: "Only the \(table.managedBy ?? "app's own") page shows the records of this table. Tell the owner to look there.")
        }
        return (table, live.columns)
    }

    private func count(_ table: String) async throws -> Int {
        try await sql().raw("SELECT COUNT(*) AS total FROM \(ident: table) WHERE \(ident: "HubID") = \(bind: hubID)")
            .first()?.decode(column: "total", as: Int.self) ?? 0
    }

    private func list() async throws -> String {
        var tables: [WorkspaceJSON] = []
        for table in try await map().tables {
            var fields: [String: WorkspaceJSON] = [
                "table": .string(table.physicalName), "name": .string(table.title), "fields": .number(Double(table.fields.count)),
                "records": .number(Double(try await count(table.physicalName))),
                "madeBy": .string(table.isBuiltIn ? "Gem Life" : "owner"),
            ]
            if let page = table.managedBy { fields["shownOnlyOnPage"] = .string(page) }
            tables.append(.object(fields))
        }
        return try Self.json(.object(["tables": .array(tables)]))
    }

    private func describe(_ found: (table: SchemaMapTableResponse, map: SchemaMapResponse)) async throws -> String {
        let (table, map) = found
        let total = try await count(table.physicalName)
        var fields: [WorkspaceJSON] = []
        for field in table.fields {
            var facts: [String: WorkspaceJSON] = ["name": .string(field.name), "type": .string(field.type.rawValue)]
            if field.isKey { facts["isKey"] = .bool(true) }
            if field.isRequired { facts["isRequired"] = .bool(true) }
            if let column = field.columnName {
                facts["column"] = .string(column)
                let counts = try await sql().raw("""
                    SELECT SUM(CASE WHEN \(ident: column) IS NULL OR TRIM(CAST(\(ident: column) AS TEXT)) = '' THEN 1 ELSE 0 END) AS empty,
                        COUNT(DISTINCT \(ident: column)) AS different
                    FROM \(ident: table.physicalName) WHERE \(ident: "HubID") = \(bind: hubID)
                    """).first()
                facts["empty"] = .number(Double(try counts?.decode(column: "empty", as: Int?.self) ?? 0))
                facts["different"] = .number(Double(try counts?.decode(column: "different", as: Int.self) ?? 0))
                if Self.rule(for: column, in: table.physicalName) != .keep { facts["isHidden"] = .bool(true) }
            }
            if let link = map.links.first(where: { $0.sourceTableID == table.tableID && ($0.columnName ?? $0.id) == field.key }) {
                facts["linksTo"] = .string(map.tables.first { $0.tableID == link.targetTableID }?.title ?? "a file")
            }
            fields.append(.object(facts))
        }
        return try Self.json(.object([
            "title": .string(table.title), "table": .string(table.physicalName), "records": .number(Double(total)), "fields": .array(fields),
        ]))
    }

    private static func rule(for column: String, in table: String) -> BackupCSVRedaction.Rule {
        SensitiveFieldMask.maskedColumns[table]?.contains(column) == true ? .mask : BackupCSVRedaction.rule(for: column)
    }

    private func read(_ input: WorkspaceJSON) async throws -> String {
        let (table, columns) = try await readable(input)
        // The owner's answer counts here, not what the agent says about it.
        guard allowed.contains(table.physicalName) else { throw Refusal(message: "The owner hasn't said yes to reading this table.") }
        let limit = min(max(Self.whole(input, "limit") ?? 50, 1), Self.maximumRecords)
        let offset = max(Self.whole(input, "offset") ?? 0, 0)
        let shown = columns.filter { $0.name != "HubID" }

        var query = SQLQueryString("SELECT ")
        for (index, column) in shown.enumerated() {
            if index > 0 { query += ", " }
            query += "CASE WHEN typeof(\(ident: column.name)) = 'blob' THEN '[Binary data]' ELSE CAST(\(ident: column.name) AS TEXT) END AS \(ident: column.name)"
        }
        query += " FROM \(ident: table.physicalName) WHERE \(ident: "HubID") = \(bind: hubID)"
        for (index, key) in columns.filter(\.primaryKey).enumerated() { query += "\(unsafeRaw: index == 0 ? " ORDER BY " : ", ")\(ident: key.name)" }
        query += " LIMIT \(bind: limit) OFFSET \(bind: offset)"

        var records: [WorkspaceJSON] = []
        var size = 0
        for row in try await sql().raw(query).all() {
            var values: [String: WorkspaceJSON] = [:]
            for column in shown {
                guard let value = try row.decode(column: column.name, as: String?.self), !value.isEmpty else { continue }
                values[column.name] = .string(Self.safe(value, column: column.name, table: table.physicalName))
            }
            size += try Self.json(.object(values)).count
            guard records.isEmpty || size <= Self.maximumText else { break }
            records.append(.object(values))
        }
        let total = try await count(table.physicalName)
        var answer: [String: WorkspaceJSON] = [
            "title": .string(table.title), "table": .string(table.physicalName), "total": .number(Double(total)),
            "offset": .number(Double(offset)), "records": .array(records),
        ]
        let next = offset + records.count
        if !records.isEmpty, next < total { answer["nextOffset"] = .number(Double(next)) }
        return try Self.json(.object(answer))
    }

    private static func safe(_ value: String, column: String, table: String) -> String {
        let rule = rule(for: column, in: table)
        let text = rule == .keep ? BackupCSVRedaction.redactingJSON(value) : BackupCSVRedaction.apply(rule, to: value)
        return text.count > maximumValue ? "\(text.prefix(maximumValue))… [cut]" : text
    }

    static func whole(_ input: WorkspaceJSON, _ key: String) -> Int? {
        guard case .object(let fields) = input, case .number(let value)? = fields[key] else { return nil }
        return Int(exactly: value.rounded())
    }
}
