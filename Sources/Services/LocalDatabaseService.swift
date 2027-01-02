import Fluent
import FluentSQLiteDriver
import Vapor

enum LocalDatabaseProfile: String, Codable, CaseIterable, Sendable {
    case gemLifeDevelopment = "gem-life-development"

    var displayName: String {
        switch self {
        case .gemLifeDevelopment:
            return "Gem Life development database"
        }
    }

    var migrationNames: [String] {
        [
            "CreateAuthenticationSchema",
            "CreateHubs",
            "CreateAddresses",
            "AllowSchoolAddressType",
            "CreateDomains",
            "CreateEducation",
            "CreateEmployment",
            "CreateBudgetCategories",
            "CreateBudgetSubcategories",
            "CreateExpenseTransactions",
            "AddTransactionImage",
            "CreateEmojiLabelDefinitions",
            "CreateFileMetadata",
            "CreateServiceAccounts",
            "CreateServiceLogoAssets",
            "CreateForgeKeeper",
            "CreateGemHues",
            "CreateGemHueImages",
            "AddGemHueImageFileMetadataReference",
            "AddServiceLogoFileMetadataReference",
            "CreateHomeInventory",
            "AddAddressAttachmentReference",
            "AddServiceAccountAttachmentReference",
            "MakeServiceAccountEmailUpdatedBoolean",
            "NormalizeServiceAccountEmailUpdatedValues",
            "AddEducationAttachmentReference",
            "AddHomeInventoryAttachmentReference",
            "AddFileMetadataForeignKeys",
            "AddHubOwnershipFields",
            "BackfillServiceAccountLogoFileMetadata",
            "MakeAuthenticationProviderAgnostic",
            "CreateTableViews",
            "CreateViewColumnConfigurations",
            "CreateViewQueryConfigurations",
            "AddTableViewWorkspaceState",
            "CreateRecordPresentations",
            "CreateTrashEntries",
            "CreateTablePropertyDefinitions",
            "CreateTableColumnDefinitions",
            "CreateRecordBodies",
            "CreateNotionImportReferences",
            "NormalizeLegacyTextTimestamps",
            "CreateGemLifeProfileTables",
            "AddGemLifeProfilePreferencesAndConstraints",
            "RepairAddressForeignKeys",
            "CreateClientTokens",
            "CreateNotebooks",
            "AddHubOwnershipToReferenceTables",
            "MakeLegacyImageBlobsOptional",
            "CreateWorkspaceSchema",
            "AddViewRevisionTwoFields",
            "AddWorkspaceTableReferences",
            "RegisterBuiltInWorkspaceTables",
            "CreateLifeAreas",
            "AddPropertyTypesToColumnDefinitions",
            "BackfillTableColumnDefinitions",
            "AddBasicEditorBlockKinds",
            "CreateRecordLinks",
            "AddCanvasPages",
            "AddSimpleTables",
            "CreateFileSources",
            "CreatePlaces",
            "CreateBudgetTargets",
            "CreateFinancialAccounts",
            "CreateChat",
            "CreateBankImports",
            "CreateBankLinks"
        ]
    }

    func registerMigrations(on app: Application) {
        switch self {
        case .gemLifeDevelopment:
            // Ownership targets must exist before any hub-owned table is created.
            app.migrations.add(CreateAuthenticationSchema())
            app.migrations.add(CreateHubs())
            app.migrations.add(CreateAddresses())
            app.migrations.add(AddAddressUpdatedAt())
            app.migrations.add(AllowSchoolAddressType())
            app.migrations.add(CreateDomains())
            app.migrations.add(CreateEducation())
            app.migrations.add(AddEducationUpdatedAt())
            app.migrations.add(CreateEmployment())
            app.migrations.add(AddEmploymentUpdatedAt())
            app.migrations.add(CreateBudgetCategories())
            app.migrations.add(CreateBudgetSubcategories())
            app.migrations.add(CreateExpenseTransactions())
            app.migrations.add(AddTransactionImage())
            app.migrations.add(CreateEmojiLabelDefinitions())
            app.migrations.add(CreateFileMetadata())
            app.migrations.add(CreateServiceAccounts())
            app.migrations.add(CreateServiceLogoAssets())
            app.migrations.add(AddServiceLogoFileMetadataReference())
            app.migrations.add(CreateForgeKeeper())
            app.migrations.add(CreateGemHues())
            app.migrations.add(CreateGemHueImages())
            app.migrations.add(AddGemHueImageFileMetadataReference())
            app.migrations.add(CreateHomeInventory())
            app.migrations.add(AddAddressAttachmentReference())
            app.migrations.add(AddServiceAccountAttachmentReference())
            app.migrations.add(MakeServiceAccountEmailUpdatedBoolean())
            app.migrations.add(NormalizeServiceAccountEmailUpdatedValues())
            app.migrations.add(AddEducationAttachmentReference())
            app.migrations.add(AddHomeInventoryAttachmentReference())
            app.migrations.add(AddFileMetadataForeignKeys())
            app.migrations.add(AddHubOwnershipFields())
            app.migrations.add(BackfillServiceAccountLogoFileMetadata())
            app.migrations.add(MakeAuthenticationProviderAgnostic())
            // View metadata is additive and must follow the finalized Hub
            // schema. Child configuration tables follow their parent view.
            app.migrations.add(CreateTableViews())
            app.migrations.add(CreateViewColumnConfigurations())
            app.migrations.add(CreateViewQueryConfigurations())
            app.migrations.add(AddTableViewWorkspaceState())
            app.migrations.add(CreateRecordPresentations())
            app.migrations.add(CreateTrashEntries())
            app.migrations.add(CreateTablePropertyDefinitions())
            app.migrations.add(CreateTableColumnDefinitions())
            app.migrations.add(CreateRecordBodies())
            app.migrations.add(CreateNotionImportReferences())
            app.migrations.add(NormalizeLegacyTextTimestamps())
            app.migrations.add(CreateGemLifeProfileTables())
            app.migrations.add(AddGemLifeProfilePreferencesAndConstraints())
            // Needs Education and Employment, so it runs after them (#646).
            app.migrations.add(RepairAddressForeignKeys())
            // Hub-owned and additive (#656).
            app.migrations.add(CreateClientTokens())
            app.migrations.add(CreateNotebooks())
            // Schema review fixes (#676): additive, and safe to run more than once.
            app.migrations.add(AddHubOwnershipToReferenceTables())
            app.migrations.add(MakeLegacyImageBlobsOptional())
            // Workspace schema revision 2 (#665): additive tables first, then the columns that
            // reference them, then the table registry.
            app.migrations.add(WorkspaceSchemaMigrations.all)
            // Life areas (#699): additive, after the Tables registry it links to.
            app.migrations.add(CreateLifeAreas())
            // Property types (#564): the wider definition table first, then a type for every column.
            app.migrations.add(AddPropertyTypesToColumnDefinitions())
            app.migrations.add(BackfillTableColumnDefinitions())
            // Page editor block kinds (#701): a wider check on Blocks.Kind only.
            app.migrations.add(AddBasicEditorBlockKinds())
            // Flexible relations (#700): additive, and last so every record table gets its trigger.
            app.migrations.add(CreateRecordLinks())
            app.migrations.add(AddCanvasPages())
            app.migrations.add(AddSimpleTables())
            // Where files come from (#708): additive, one new table.
            app.migrations.add(CreateFileSources())
            // Places and where a paper original is kept (#709): additive, two new tables.
            app.migrations.add(CreatePlaces())
            // Monthly budget targets (#846): additive, one new table.
            app.migrations.add(CreateBudgetTargets())
            // Accounts and their balances (#859): additive, two new tables.
            app.migrations.add(CreateFinancialAccounts())
            // Saved chats (#862): additive, two new tables.
            app.migrations.add(CreateChat())
            // Bank files brought into an account (#850): additive, two new tables.
            app.migrations.add(CreateBankImports())
            // Banks linked through Plaid (#851): additive, three new tables.
            app.migrations.add(CreateBankLinks())
        }
    }
}

struct LocalDatabaseCreationRequest: Content {
    let databaseName: String
    let profile: String
    let confirmCreation: Bool
}

struct LocalDatabaseProfileResponse: Content {
    let id: String
    let name: String
    let migrations: [String]
}

struct LocalDatabaseCapabilitiesResponse: Content {
    let enabled: Bool
    let ready: Bool
    let profiles: [LocalDatabaseProfileResponse]
    let safetyRules: [String]
}

struct LocalDatabaseCreationResponse: Content {
    let databaseName: String
    let profile: String
    let migrationCount: Int
    let status: String
}

struct LocalDatabaseSummaryResponse: Content {
    let databaseName: String
    let fileSizeBytes: Int
}

/// Creates isolated local SQLite databases and applies only approved migrations.
struct LocalDatabaseService: Sendable {
    private let configuration: LocalDatabaseConfiguration

    init(configuration: LocalDatabaseConfiguration) {
        self.configuration = configuration
    }

    func capabilities() -> LocalDatabaseCapabilitiesResponse {
        LocalDatabaseCapabilitiesResponse(
            enabled: configuration.enabled,
            ready: configuration.isReady,
            profiles: LocalDatabaseProfile.allCases.map {
                LocalDatabaseProfileResponse(id: $0.rawValue, name: $0.displayName, migrations: $0.migrationNames)
            },
            safetyRules: [
                "Only simple .sqlite filenames are accepted.",
                "Existing files cannot be replaced.",
                "The configured personal database path is protected.",
                "Only approved migration profiles can be applied.",
                "This feature is disabled unless explicitly enabled for local development."
            ]
        )
    }

    func listExisting() throws -> [LocalDatabaseSummaryResponse] {
        guard configuration.isReady, let rootDirectory = configuration.rootDirectory else {
            throw LocalDatabaseError.disabled
        }

        return try FileManager.default.contentsOfDirectory(
            at: rootDirectory.standardizedFileURL,
            includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
        )
        .compactMap { url in
            let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard values.isRegularFile == true,
                  values.isSymbolicLink != true,
                  url.pathExtension.lowercased() == "sqlite",
                  url.deletingLastPathComponent().isSamePlace(as: rootDirectory),
                  configuration.protectedDatabaseURL.map({ url.isSamePlace(as: $0) }) != true
            else { return nil }

            return LocalDatabaseSummaryResponse(
                databaseName: url.lastPathComponent,
                fileSizeBytes: values.fileSize ?? 0
            )
        }
        .sorted { $0.databaseName.localizedCaseInsensitiveCompare($1.databaseName) == .orderedAscending }
    }

    func create(request: LocalDatabaseCreationRequest) async throws -> LocalDatabaseCreationResponse {
        guard request.confirmCreation else {
            throw LocalDatabaseError.confirmationRequired
        }

        guard let profile = LocalDatabaseProfile(rawValue: request.profile) else {
            throw LocalDatabaseError.unsupportedProfile
        }

        let targetURL = try configuration.targetURL(for: request.databaseName)
        guard FileManager.default.createFile(atPath: targetURL.path, contents: nil) else {
            throw LocalDatabaseError.databaseAlreadyExists
        }

        let databaseApp = try await Application.make(.testing)
        databaseApp.databases.use(.sqlite(.file(targetURL.path)), as: .sqlite)
        profile.registerMigrations(on: databaseApp)

        do {
            try await databaseApp.autoMigrate()
            try await databaseApp.asyncShutdown()
        } catch {
            try? await databaseApp.asyncShutdown()
            throw LocalDatabaseError.migrationFailed(error.localizedDescription)
        }

        return LocalDatabaseCreationResponse(
            databaseName: targetURL.lastPathComponent,
            profile: profile.rawValue,
            migrationCount: profile.migrationNames.count,
            status: "created-and-migrated"
        )
    }
}
