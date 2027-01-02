import Foundation
import Vapor

@main
enum EntryPoint {
    static func main() async throws {
        let app = try await Application.make(.detect())

        // Xcode launches from DerivedData by default. Point Vapor back to the
        // project directory so the local testing UI in Public/ is discoverable.
        let projectDirectory = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .path
        app.directory = .init(workingDirectory: projectDirectory)
        app.middleware.use(
            FileMiddleware(
                publicDirectory: app.directory.publicDirectory,
                defaultFile: "index.html"
            )
        )

        do {
            try app.configureDatabase()
        } catch {
            // Report the configuration problem before stopping; otherwise Vapor's
            // shutdown assertion is the only output and the reason is lost.
            app.logger.critical("Database configuration error: \(error)")
            try? await app.asyncShutdown()
            throw error
        }
        app.asyncCommands.use(BootstrapLegacyDatabaseCommand(), as: "bootstrap-legacy-database")
        app.asyncCommands.use(WorkspaceMoveCommand(), as: "workspace-move")
        app.asyncCommands.use(BackupCommand(), as: "backup")
        app.asyncCommands.use(RecordLinkCheckCommand(), as: "record-link-check")
        app.middleware.use(SessionAuthenticationMiddleware())
        registerLocalAuthenticationRoutes(app)
        registerLocalDatabaseRoutes(app, configuration: .fromEnvironment())
        registerLiveSchemaRoutes(app)
        registerTableCSVImportRoutes(app)
        registerLiveMigrationRoutes(app, backupConfiguration: .fromEnvironment())
        registerLiveDatabaseBackupRoutes(app)
        registerNotionImportRoutes(app)
        registerSchemaBuilderGuidanceRoutes(app)
        registerSchemaPageRoutes(app)
        registerTablePropertyRoutes(app)
        registerTableColumnDefinitionRoutes(app)

        app.get("health") { _ async in
            "ok"
        }

        registerDomainRoutes(app)
        registerAddressRoutes(app)
        registerEducationRoutes(app)
        registerEmploymentRoutes(app)
        registerExpenseTransactionRoutes(app)
        registerExpenseCategoryRoutes(app)
        registerMerchantRoutes(app)
        registerExpenseSubcategoryRoutes(app)
        registerEmojiLabelDefinitionRoutes(app)
        registerFileMetadataRoutes(app)
        registerFileSourceRoutes(app)
        registerAttachmentReferenceRoutes(app)
        let imageConfiguration = LocalImageUploadConfiguration.fromEnvironment()
        registerLocalImageUploadRoutes(app, configuration: imageConfiguration)
        registerFileContentRoutes(app, configuration: imageConfiguration)
        registerLegacyAttachmentMigrationRoutes(app, configuration: imageConfiguration)
        registerHubOwnershipMigrationRoutes(app)
        registerServiceAccountRoutes(app)
        registerForgeKeeperRoutes(app)
        registerTableViewRoutes(app)
        registerRecordPresentationRoutes(app)
        registerRecordBodyRoutes(app)
        registerTrashRoutes(app)
        registerGemHueRoutes(app, imageConfiguration: imageConfiguration)
        registerHomeInventoryRoutes(app)
        registerHomeInventoryCSVRoutes(app)
        registerGemLifeProfileRoutes(app)
        registerClientTokenRoutes(app)
        registerNotebookRoutes(app)
        registerDashboardRoutes(app)
        registerWorkspaceRoutes(app)
        registerLifeAreaRoutes(app)
        registerRelationRoutes(app)
        registerPlaceRoutes(app)
        registerBudgetRoutes(app)
        registerFinancialAccountRoutes(app)
        registerBankImportRoutes(app)
        let bankLinks = BankLinkSetup.fromEnvironment(app)
        registerBankLinkRoutes(app, setup: bankLinks)
        app.lifecycle.use(BankUpdateSchedule(setup: bankLinks))
        registerChatRoutes(app)
        registerGemLifeAssetRoutes(app)

        do {
            try await app.execute()
        } catch {
            // Vapor has already logged the error. Stop cleanly, so a failed command ends with
            // exit code 1 instead of a crash report from Vapor's shutdown assertion (#579).
            try? await app.asyncShutdown()
            exit(EXIT_FAILURE)
        }
        try await app.asyncShutdown()
    }
}
