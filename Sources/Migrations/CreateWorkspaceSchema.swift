import Fluent
import SQLKit

/// The workspace schema migrations (#665), in the order they must run.
enum WorkspaceSchemaMigrations {
    static var all: [any Migration] {
        [CreateWorkspaceSchema(), AddViewRevisionTwoFields(), AddWorkspaceTableReferences(), RegisterBuiltInWorkspaceTables()]
    }
}

/// Creates the revision 2 workspace tables (#665): Spaces, Tables, Pages, Blocks, BlockLinks,
/// ViewSources and SidebarPins. Purely additive: no existing table or row changes.
struct CreateWorkspaceSchema: AsyncMigration {
    func prepare(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }

        try await database.schema(Space.schema)
            .field("SpaceID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
            .field("Name", .string, .required)
            .field("Icon", .string)
            .field("HueToken", .string)
            .field("ParentSpaceID", .string, .references(Space.schema, "SpaceID", onDelete: .setNull, onUpdate: .cascade))
            .field("DomainID", .string, .references("Domains", "DomainID", onDelete: .setNull, onUpdate: .cascade))
            .field("SortOrder", .int, .required, .sql(.default(0)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .create()

        try await database.schema(WorkspaceTable.schema)
            .field("TableID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
            .field("PhysicalName", .string, .required)
            .field("Title", .string, .required)
            .field("Icon", .string)
            .field("SpaceID", .string, .references(Space.schema, "SpaceID", onDelete: .setNull, onUpdate: .cascade))
            .field("IsBuiltIn", .bool, .required, .sql(.default(false)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .unique(on: "HubID", "PhysicalName")
            .create()

        try await database.schema(Page.schema)
            .field("PageID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
            .field("SpaceID", .string, .references(Space.schema, "SpaceID", onDelete: .setNull, onUpdate: .cascade))
            .field("ParentPageID", .string, .references(Page.schema, "PageID", onDelete: .cascade, onUpdate: .cascade))
            .field("Title", .string, .required, .sql(.default("")))
            .field("Icon", .string)
            .field("Cover", .string)
            .field("Layout", .string, .required, .sql(.default("Document")),
                   .sql(.check(SQLRaw(#""Layout" IN ('Document', 'Dashboard')"#))))
            .field("RecordTableID", .string, .references(WorkspaceTable.schema, "TableID", onDelete: .cascade, onUpdate: .cascade))
            .field("RecordID", .string)
            .field("ForgeKeeperID", .int)
            .field("ShareMode", .string, .required, .sql(.default("Private")),
                   .sql(.check(SQLRaw(#""ShareMode" IN ('Private', 'Link')"#))))
            .field("ShareTokenHash", .string)
            .field("SortKey", .string, .required)
            .field("Version", .int, .required, .sql(.default(1)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .create()

        try await database.schema(Block.schema)
            .field("BlockID", .string, .identifier(auto: false))
            .field("PageID", .string, .required, .references(Page.schema, "PageID", onDelete: .cascade, onUpdate: .cascade))
            .field("ParentBlockID", .string, .references(Block.schema, "BlockID", onDelete: .cascade, onUpdate: .cascade))
            .field("Kind", .string, .required, .sql(.check(SQLRaw(
                #""Kind" IN ('Heading', 'Text', 'Todo', 'Toggle', 'Callout', 'Columns', 'Image', 'File', 'Divider', 'PageLink', 'View', 'Metric', 'Notebook')"#
            ))))
            .field("Content", .string, .required, .sql(.default("{}")))
            .field("Props", .string, .required, .sql(.default("{}")))
            .field("ViewID", .string, .references(TableView.schema, "ViewID", onDelete: .setNull, onUpdate: .cascade))
            .field("NotebookID", .string, .references(Notebook.schema, "NotebookID", onDelete: .setNull, onUpdate: .cascade))
            .field("SortKey", .string, .required)
            .field("Version", .int, .required, .sql(.default(1)))
            .field("CreatedAt", .datetime)
            .field("UpdatedAt", .datetime)
            .create()

        try await database.schema(BlockLink.schema)
            .field("BlockLinkID", .string, .identifier(auto: false))
            .field("BlockID", .string, .required, .references(Block.schema, "BlockID", onDelete: .cascade, onUpdate: .cascade))
            .field("SourcePageID", .string, .required, .references(Page.schema, "PageID", onDelete: .cascade, onUpdate: .cascade))
            .field("TargetPageID", .string, .required, .references(Page.schema, "PageID", onDelete: .cascade, onUpdate: .cascade))
            .unique(on: "BlockID", "TargetPageID")
            .create()

        try await database.schema(ViewSource.schema)
            .field("SourceID", .string, .identifier(auto: false))
            .field("ViewID", .string, .required, .references(TableView.schema, "ViewID", onDelete: .cascade, onUpdate: .cascade))
            .field("TableID", .string, .required, .references(WorkspaceTable.schema, "TableID", onDelete: .cascade, onUpdate: .cascade))
            .field("Alias", .string, .required)
            .field("FieldMap", .string, .required, .sql(.default("{}")))
            .field("SortOrder", .int, .required, .sql(.default(0)))
            .unique(on: "ViewID", "Alias")
            .create()

        try await database.schema(SidebarPin.schema)
            .field("PinID", .string, .identifier(auto: false))
            .field("HubID", .string, .required, .references(Hub.schema, "HubID", onDelete: .cascade, onUpdate: .cascade))
            .field("Section", .string, .required, .sql(.default("Favourites")),
                   .sql(.check(SQLRaw(#""Section" IN ('Favourites')"#))))
            .field("TargetKind", .string, .required, .sql(.check(SQLRaw(#""TargetKind" IN ('Space', 'Page', 'View')"#))))
            .field("TargetID", .string, .required)
            .field("SortOrder", .int, .required, .sql(.default(0)))
            .unique(on: "HubID", "Section", "TargetKind", "TargetID")
            .create()

        for statement in Self.indexes {
            try await sql.raw(SQLQueryString(stringLiteral: statement)).run()
        }
    }

    func revert(on database: any Database) async throws {
        guard let sql = database as? SQLDatabase else {
            throw WorkspaceSchemaMigrationError.sqliteDatabaseRequired
        }
        for name in Self.indexNames {
            try await sql.raw(SQLQueryString(stringLiteral: "DROP INDEX IF EXISTS \"\(name)\"")).run()
        }
        for schema in [SidebarPin.schema, ViewSource.schema, BlockLink.schema, Block.schema, Page.schema, WorkspaceTable.schema, Space.schema] {
            try await database.schema(schema).delete()
        }
    }

    static let indexNames = [
        "idx_Spaces_Hub_Parent", "uq_Spaces_HubDomain", "idx_Pages_Hub_Space", "idx_Pages_Parent",
        "uq_Pages_HubRecord", "uq_Pages_HubForgeKeeper", "uq_Pages_ShareTokenHash", "idx_Blocks_Page_Parent",
        "idx_BlockLinks_Target", "idx_ViewSources_Table",
    ]

    private static let indexes = [
        #"CREATE INDEX "idx_Spaces_Hub_Parent" ON "Spaces" ("HubID", "ParentSpaceID", "SortOrder")"#,
        // One Space per Domain and hub, so the data move can run again without duplicates.
        #"CREATE UNIQUE INDEX "uq_Spaces_HubDomain" ON "Spaces" ("HubID", "DomainID") WHERE "DomainID" IS NOT NULL"#,
        #"CREATE INDEX "idx_Pages_Hub_Space" ON "Pages" ("HubID", "SpaceID", "SortKey")"#,
        #"CREATE INDEX "idx_Pages_Parent" ON "Pages" ("ParentPageID", "SortKey")"#,
        // A record owns at most one page.
        #"CREATE UNIQUE INDEX "uq_Pages_HubRecord" ON "Pages" ("HubID", "RecordTableID", "RecordID") WHERE "RecordID" IS NOT NULL"#,
        #"CREATE UNIQUE INDEX "uq_Pages_HubForgeKeeper" ON "Pages" ("HubID", "ForgeKeeperID") WHERE "ForgeKeeperID" IS NOT NULL"#,
        #"CREATE UNIQUE INDEX "uq_Pages_ShareTokenHash" ON "Pages" ("ShareTokenHash") WHERE "ShareTokenHash" IS NOT NULL"#,
        #"CREATE INDEX "idx_Blocks_Page_Parent" ON "Blocks" ("PageID", "ParentBlockID", "SortKey")"#,
        #"CREATE INDEX "idx_BlockLinks_Target" ON "BlockLinks" ("TargetPageID")"#,
        #"CREATE INDEX "idx_ViewSources_Table" ON "ViewSources" ("TableID")"#,
    ]
}

enum WorkspaceSchemaMigrationError: Error {
    case sqliteDatabaseRequired
}
