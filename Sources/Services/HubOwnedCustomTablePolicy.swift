/// Central rules for exposing Hub-scoped record tables to generic tools.
enum HubOwnedCustomTablePolicy {
    /// Existing product tables whose rows belong to a Hub and can use the shared records UI.
    /// Blob stores and service metadata stay behind their dedicated workflows.
    static let liveRecordTables: Set<String> = [
        "Addresses", "Education", "Employment", "Transactions", "BudgetCategories",
        "BudgetSubcategories", "ForgeKeeper", "GemHues", "GemHueImages", "HomeInventory",
        "Services", "ServiceLogoAssets", "LifePlaces", "FinancialAccounts",
    ]

    /// Live tables already represented by a purpose-built Wireframe collection.
    /// Keep these available to CSV import while preventing duplicate generic pages.
    static let tablesWithDedicatedCollections: Set<String> = ["Transactions"]

    /// Columns that only their own workflow writes, because it checks rules the generic record tools
    /// don't (#699): a budget category's life area must be an active area in the same Hub.
    /// A place's nesting, files, pin and room object are checked the same way (#709).
    static let workflowOwnedColumns: [String: Set<String>] = [
        "BudgetCategories": ["AreaID"],
        "LifePlaces": [
            "ParentPlaceID", "Kind", "ImageFileMetadataID", "FloorPlanFileMetadataID", "PinX", "PinY", "SceneID", "SceneObjectID",
        ],
        // An account number must never be saved in one (#859).
        "FinancialAccounts": ["Name", "Institution", "Kind", "ClosedOn"],
    ]

    /// The Console page that sets a table's workflow-owned columns.
    static func workflowPage(for table: String) -> String {
        switch table {
        case "LifePlaces": "Places"
        case "FinancialAccounts": "Accounts"
        default: "Life areas"
        }
    }

    /// Whether the generic record page and CSV import must leave this column alone.
    static func isWorkflowOwned(column: String, in table: String) -> Bool {
        workflowOwnedColumns[table]?.contains(column) ?? false
    }

    /// Saved table names the Console uses in place of a physical table's name (#693). Views,
    /// presentations and definitions may be saved under the alias; the data lives in the table.
    static let savedTableNameAliases: [String: String] = ["ExpenseTransaction": "Transactions"]

    /// The physical SQLite table a saved table name refers to: the alias's table, or the name itself.
    static func physicalTableName(for savedName: String) -> String {
        savedTableNameAliases[savedName] ?? savedName
    }

    /// Every name rows may be saved under for a physical table: its own name, then its aliases.
    static func savedTableNames(for physicalName: String) -> [String] {
        [physicalName] + savedTableNameAliases.filter { $0.value == physicalName }.keys.sorted()
    }

    static let protectedTables: Set<String> = [
        "Hubs", "Accounts", "AccountIdentities", "AuthenticationSessions", "AppleAccounts",
        "AppleAuthChallenges", "TableViews", "ViewColumnConfigurations", "ViewQueryConfigurations",
        "TablePropertyDefinitions", "TableColumnDefinitions",
        "RecordPresentations", "FileMetadata", "SchemaMigrationAudits", "Domains",
        "EmojiLabelDefinitions", "TrashEntries", "NotionImportReferences",
        "GemLifeProfiles", "GemLifeLooks", "GemLifeCompanions",
        // Token digests and notebook rows stay behind their own routes (#656).
        "ClientTokens", "Notebooks", "NotebookSlots", "NotebookItems",
        // The workspace schema has its own routes (#665).
        "Spaces", "Tables", "Pages", "Blocks", "BlockLinks", "ViewSources", "SidebarPins",
        // Life areas have their own routes (#699).
        "LifeAreas", "RecordLinks",
        // Paths on the owner's Mac, shown only by the file's own routes (#708).
        "FileSources",
        // Where a paper original is kept, shown by the file and its place (#709).
        "FilePlaces",
        // Budget targets have their own routes (#846).
        "BudgetTargets",
        // Balances are kept by the Accounts page (#859).
        "AccountBalances",
        // Imports have their own routes, which undo them (#850), and so do linked banks (#851).
        "BankImports", "BankImportEntries", "BankLinks", "BankLinkAccounts", "BankLines",
        // Chats have their own routes, for the operator only (#862).
        "ChatConversations", "ChatMessages",
    ]

    /// Tables created by repository migrations are never user-owned tables,
    /// even when they contain the same ID/HubID shape as a custom table.
    static let migrationOwnedTables: Set<String> = [
        "Accounts", "AccountIdentities", "AuthenticationSessions", "AppleAccounts", "AppleAuthChallenges",
        "Hubs", "Addresses", "Domains", "Education", "Employment", "Transactions", "HomeInventory",
        "BudgetCategories", "BudgetSubcategories", "EmojiLabelDefinitions", "FileMetadata",
        "Services", "ServiceLogoAssets", "ForgeKeeper", "GemHues", "GemHueImages",
        "TableViews", "ViewColumnConfigurations", "ViewQueryConfigurations",
        "TablePropertyDefinitions", "TableColumnDefinitions", "RecordPresentations", "RecordBodies",
        "TrashEntries", "SchemaMigrationAudits", "NotionImportReferences",
        "GemLifeProfiles", "GemLifeLooks", "GemLifeCompanions",
        "ClientTokens", "Notebooks", "NotebookSlots", "NotebookItems",
        "Spaces", "Tables", "Pages", "Blocks", "BlockLinks", "ViewSources", "SidebarPins",
        "LifeAreas", "RecordLinks", "FileSources", "LifePlaces", "FilePlaces", "BudgetTargets",
        "FinancialAccounts", "AccountBalances", "ChatConversations", "ChatMessages",
        "BankImports", "BankImportEntries", "BankLinks", "BankLinkAccounts", "BankLines",
    ]

    static func isEligible(_ table: LiveSchemaTableResponse) -> Bool {
        guard !protectedTables.contains(table.name),
              let hubColumn = table.columns.first(where: { $0.name == "HubID" }),
              !hubColumn.primaryKey
        else { return false }
        let type = hubColumn.dataType.uppercased()
        guard type.contains("TEXT") || type.contains("CHAR") || type.contains("CLOB") else { return false }
        return liveRecordTables.contains(table.name) || !hubColumn.nullable
    }

    /// Product tables whose records can go to Trash. The other product tables are left out because
    /// records depend on them (budget categories, logos) or their own workflow deletes them.
    static let trashableProductTables: Set<String> = [
        "Addresses", "Education", "Employment", "Transactions", "Services", "GemHues", "HomeInventory",
    ]

    /// Whether this table's records can be moved to Trash and permanently deleted from it:
    /// a trashable product table, or a table the owner created.
    static func supportsTrash(_ table: LiveSchemaTableResponse) -> Bool {
        guard isEligible(table), table.columns.filter(\.primaryKey).count == 1 else { return false }
        return trashableProductTables.contains(table.name) || !migrationOwnedTables.contains(table.name)
    }

    static func isDropEligible(_ table: LiveSchemaTableResponse) -> Bool {
        guard isEligible(table),
              !migrationOwnedTables.contains(table.name),
              !protectedTables.contains(table.name),
              table.columns.filter(\.primaryKey).count == 1
        else { return false }
        return true
    }
}
