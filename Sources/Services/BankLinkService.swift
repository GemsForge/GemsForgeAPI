import Fluent
import Foundation
import SQLKit
import Vapor

/// What linked banks need from outside the database (#851). Tests and the real app differ only in this.
struct BankLinkSetup: Sendable {
    let environment: PlaidEnvironment
    let address: String
    let secrets: any SecretStore
    let client: any Client
    let busy = BusyBankLinks()

    /// Only the everyday app asks real banks, unless `PLAID_ENVIRONMENT` says otherwise: a test copy of its
    /// database holds its links too, and unlinking there must never end a real one.
    static func fromEnvironment(_ app: Application) -> BankLinkSetup {
        let isProduction = switch Environment.get("PLAID_ENVIRONMENT")?.lowercased() {
        case "production": true
        case "sandbox": false
        default: (try? DatabaseEnvironment.fromEnvironment()) == .prod
        }
        let environment: PlaidEnvironment = isProduction ? .production : .sandbox
        // A stand-in for Plaid while testing. Only this computer, and never in place of real banks.
        let standIn = Environment.get("PLAID_TEST_PORT").flatMap(Int.init)
        let address = switch (environment, standIn) {
        case (.sandbox, let port?): "http://127.0.0.1:\(port)"
        case (.sandbox, nil): "https://sandbox.plaid.com"
        case (.production, _): "https://production.plaid.com"
        }
        return BankLinkSetup(environment: environment, address: address, secrets: KeychainSecrets(), client: app.client)
    }

    // MARK: Secrets

    static let clientID = SecretName(service: "gemsforge-plaid", account: "client id")
    var keyName: SecretName { .init(service: "gemsforge-plaid", account: "\(environment.rawValue.lowercased()) secret") }
    private static let banks = "gemsforge-plaid-banks"
    func tokenName(_ itemID: String) -> SecretName { .init(service: Self.banks, account: itemID) }
    func pageName(_ hubID: String) -> SecretName { .init(service: Self.banks, account: "open page \(environment.rawValue.lowercased()) \(hubID)") }
    /// Every real login ever linked from this Mac, whichever database it is in, because Plaid never gives one back.
    static let loginsName = SecretName(service: banks, account: "logins used")

    func plaid() async throws -> PlaidClient? {
        guard let clientID = try await secrets.read(Self.clientID), let secret = try await secrets.read(keyName) else { return nil }
        return PlaidClient(client: client, address: address, clientID: clientID, secret: secret)
    }
}

/// Which links are being brought up to date, so two updates never read the same lines at once.
actor BusyBankLinks {
    private var links: Set<Int> = []
    func begin(_ link: Int) -> Bool { links.insert(link).inserted }
    func end(_ link: Int) { links.remove(link) }
}

/// One hub's linked banks: linking, matching accounts, bringing them up to date and unlinking.
struct BankLinkService: Sendable {
    /// Plaid's free plan for real banks.
    static let loginLimit = 10
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can link banks. Open Repository migrations."
    )
    private static let needsKeys = Abort(.conflict, reason: "Save your Plaid keys on this Mac first.")
    private static let noKeychain = Abort(.conflict, reason: "Gem Life couldn't use this Mac's Keychain. Unlock it, then try again.")

    let database: any Database
    let hubID: String
    let setup: BankLinkSetup

    private func sql() async throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase, try await WorkspaceSchemaSQL.tableExists("BankLines", on: sql) else { throw Self.needsUpdate }
        return sql
    }

    /// Plaid and the Keychain, in words the owner can act on.
    private func plainly<Output>(_ work: () async throws -> Output) async throws -> Output {
        do { return try await work() } catch let failure as PlaidClient.Failure {
            throw Abort(.failedDependency, reason: failure.reason)
        } catch is SecretStoreFailure { throw Self.noKeychain }
    }

    private func plaid() async throws -> PlaidClient {
        guard let plaid = try await plainly({ try await setup.plaid() }) else { throw Self.needsKeys }
        return plaid
    }

    // MARK: Reading

    private struct LinkRow: Decodable {
        let id: Int
        let itemID: String
        let environment: String
        let institution: String
        let cursor: String?
        let updatedAt: String?
        let problem: String?
        let needsApproval: Int
        let approvalEndsOn: String?
    }

    private struct AccountRow: Decodable {
        let id: Int
        let bankLinkID: Int
        let providerID: String
        let name: String
        let kind: String
        let accountID: Int?
        let matchedOn: String?
        let waiting: Int
        let pending: Int
    }

    private func links(on sql: any SQLDatabase) async throws -> [LinkRow] {
        try await sql.raw("""
            SELECT "BankLinkID" AS "id", "ItemID" AS "itemID", "Environment" AS "environment", "Institution" AS "institution", "Cursor" AS "cursor",
                   "UpdatedAt" AS "updatedAt", "Problem" AS "problem", "NeedsApproval" AS "needsApproval", "ApprovalEndsOn" AS "approvalEndsOn"
            FROM "BankLinks" WHERE "HubID" = \(bind: hubID) AND "UnlinkedAt" IS NULL ORDER BY "Institution" COLLATE NOCASE, "BankLinkID"
            """).all(decoding: LinkRow.self)
    }

    private func accounts(on sql: any SQLDatabase) async throws -> [AccountRow] {
        try await sql.raw("""
            SELECT a."BankLinkAccountID" AS "id", a."BankLinkID" AS "bankLinkID", a."ProviderAccountID" AS "providerID", a."Name" AS "name",
                   a."Kind" AS "kind", a."AccountID" AS "accountID", a."MatchedOn" AS "matchedOn",
                   (SELECT COUNT(*) FROM "BankLines" l WHERE l."BankLinkAccountID" = a."BankLinkAccountID" AND l."IsPending" = 0 AND l."IsLeftOut" = 0
                    AND NOT EXISTS (SELECT 1 FROM "BankImportEntries" e WHERE e."HubID" = l."HubID" AND e."BankKey" = l."BankKey")) AS "waiting",
                   (SELECT COUNT(*) FROM "BankLines" l WHERE l."BankLinkAccountID" = a."BankLinkAccountID" AND l."IsPending" = 1) AS "pending"
            FROM "BankLinkAccounts" a WHERE a."HubID" = \(bind: hubID) ORDER BY a."Name" COLLATE NOCASE, a."BankLinkAccountID"
            """).all(decoding: AccountRow.self)
    }

    private func link(_ id: Int, on sql: any SQLDatabase) async throws -> LinkRow {
        guard let link = try await links(on: sql).first(where: { $0.id == id }) else { throw Abort(.notFound, reason: "No linked bank \(id).") }
        guard link.environment == setup.environment.rawValue else {
            throw Abort(.conflict, reason: "This bank was linked from another Gem Life on this Mac. Open that one to change it.")
        }
        return link
    }

    func list() async throws -> BankLinksResponse {
        let sql = try await sql()
        let accounts = Dictionary(grouping: try await accounts(on: sql), by: \.bankLinkID)
        var missing: String?
        var used = 0
        var hasPage = false
        do {
            if try await setup.plaid() == nil { missing = "Save your Plaid keys on this Mac to link a bank." }
            used = try await loginsUsed().count
            hasPage = try await setup.secrets.read(setup.pageName(hubID)) != nil
        } catch is SecretStoreFailure { missing = "Linking a bank needs the Keychain of the Mac that Gem Life runs on." }
        return BankLinksResponse(
            environment: setup.environment, missing: missing, loginsUsed: used, loginLimit: Self.loginLimit, hasOpenPage: hasPage,
            banks: try await links(on: sql).map { row in
                .init(
                    bankLinkID: row.id, institution: row.institution, environment: PlaidEnvironment(rawValue: row.environment) ?? .sandbox,
                    updatedAt: row.updatedAt, problem: row.problem, needsApproval: row.needsApproval == 1, approvalEndsOn: row.approvalEndsOn,
                    accounts: (accounts[row.id] ?? []).map {
                        .init(bankLinkAccountID: $0.id, name: $0.name, kind: FinancialAccountKind(rawValue: $0.kind) ?? .cash,
                              accountID: $0.accountID, waiting: $0.waiting, pending: $0.pending)
                    }
                )
            }
        )
    }

    private func loginsUsed() async throws -> [String] {
        try await setup.secrets.read(BankLinkSetup.loginsName)?.split(separator: ",").map(String.init) ?? []
    }

    // MARK: Linking

    /// Opens a page at Plaid for a new bank, or to approve one again. Its token is in the Keychain before the owner
    /// sees the page, so no login is used up when the Keychain can't keep what comes back.
    func openPage(_ input: BankLinkPageRequest) async throws -> BankLinkPageResponse {
        let sql = try await sql()
        let plaid = try await plaid()
        var accessToken: String?
        if let id = input.bankLinkID {
            let link = try await link(id, on: sql)
            accessToken = try await plainly { try await setup.secrets.read(setup.tokenName(link.itemID)) }
            guard accessToken != nil else { throw Abort(.conflict, reason: "This Mac no longer has the bank's permission. Unlink it, then link the bank again.") }
        }
        return try await plainly {
            let page = try await plaid.makePage(accessToken: accessToken)
            try await setup.secrets.write("\(input.bankLinkID ?? 0)|\(page.link_token)", as: setup.pageName(hubID))
            return .init(url: page.hosted_link_url)
        }
    }

    /// Asks Plaid how the owner's page went, and links what came of it.
    func finishPage() async throws -> BankLinkPageResult {
        let sql = try await sql()
        let plaid = try await plaid()
        guard let open = try await plainly({ try await setup.secrets.read(setup.pageName(hubID)) }) else { return .init(state: .stopped) }
        let parts = open.split(separator: "|", maxSplits: 1).map(String.init)
        let result: PlaidClient.PageResult
        do { result = try await plaid.pageResult(parts.last ?? "") } catch let failure as PlaidClient.Failure where failure.code == "INVALID_LINK_TOKEN" {
            try await plainly { try await setup.secrets.remove(setup.pageName(hubID)) }
            return .init(state: .stopped)
        } catch let failure as PlaidClient.Failure { throw Abort(.failedDependency, reason: failure.reason) }
        let sessions = result.link_sessions ?? []
        let publicTokens = sessions.flatMap { $0.results?.item_add_results ?? [] }.map(\.public_token)
        let isDone = sessions.contains { $0.finished_at != nil }
        guard isDone || !publicTokens.isEmpty else { return .init(state: .waiting) }

        if let id = parts.first.flatMap(Int.init), id != 0 {
            try await plainly { try await setup.secrets.remove(setup.pageName(hubID)) }
            _ = try await link(id, on: sql)
            try await update(id)
            return .init(state: .linked)
        }
        var added: [Int] = []
        for token in publicTokens {
            let login: PlaidClient.Login
            do { login = try await plaid.exchange(token) } catch let failure as PlaidClient.Failure where failure.code == "INVALID_PUBLIC_TOKEN" {
                continue // Collected earlier, or too old.
            } catch let failure as PlaidClient.Failure { throw Abort(.failedDependency, reason: failure.reason) }
            added.append(try await plainly { try await add(login, plaid: plaid, on: sql) })
        }
        try await plainly { try await setup.secrets.remove(setup.pageName(hubID)) }
        // The bank is linked even when its first update fails; the page then says what went wrong.
        for id in added { try? await update(id) }
        return .init(state: added.isEmpty ? .stopped : .linked)
    }

    private func add(_ login: PlaidClient.Login, plaid: PlaidClient, on sql: any SQLDatabase) async throws -> Int {
        try await setup.secrets.write(login.access_token, as: setup.tokenName(login.item_id))
        if setup.environment == .production {
            let used = try await loginsUsed()
            if !used.contains(login.item_id) { try await setup.secrets.write((used + [login.item_id]).joined(separator: ","), as: BankLinkSetup.loginsName) }
        }
        let institution = (try? await plaid.item(login.access_token))?.institution_name ?? "Your bank"
        guard let id = try await sql.raw("""
            INSERT INTO "BankLinks" ("HubID", "Environment", "ItemID", "Institution", "LinkedAt")
            VALUES (\(bind: hubID), \(bind: setup.environment.rawValue), \(bind: login.item_id), \(bind: String(institution.prefix(100))), \(bind: Date().ISO8601Format()))
            ON CONFLICT ("ItemID") DO UPDATE SET "UnlinkedAt" = NULL RETURNING "BankLinkID" AS "id"
            """).first()?.decode(column: "id", as: Int.self)
        else { throw Abort(.internalServerError) }
        return id
    }

    /// Chooses the Gem Life account that a bank's account fills. Entries already here stay where they are.
    func match(_ bankLinkAccountID: Int, _ input: BankLinkMatchRequest) async throws {
        let sql = try await sql()
        guard let account = try await accounts(on: sql).first(where: { $0.id == bankLinkAccountID }) else {
            throw Abort(.notFound, reason: "No account \(bankLinkAccountID) at a linked bank.")
        }
        let bank = try await link(account.bankLinkID, on: sql)
        let hubID = hubID
        try await database.transaction { database in
            guard let sql = database as? any SQLDatabase else { throw Self.needsUpdate }
            let accounts = FinancialAccountService(database: database, hubID: hubID)
            var chosen = input.accountID
            if input.isNew == true {
                chosen = try await accounts.create(.init(
                    name: account.name, institution: bank.institution, kind: FinancialAccountKind(rawValue: account.kind) ?? .cash
                )).accountID
            } else if let chosen {
                guard try await accounts.list().contains(where: { $0.accountID == chosen }) else { throw Abort(.notFound, reason: "No account \(chosen).") }
                let taken = try await sql.raw("""
                    SELECT "Name" AS "name" FROM "BankLinkAccounts" WHERE "AccountID" = \(bind: chosen) AND "BankLinkAccountID" <> \(bind: bankLinkAccountID)
                    """).first()?.decode(column: "name", as: String.self)
                if let taken { throw Abort(.conflict, reason: "\(taken) already fills that account.") }
            }
            guard chosen != account.accountID else { return }
            try await sql.raw("""
                UPDATE "BankLinkAccounts" SET "AccountID" = \(bind: chosen), "MatchedOn" = \(bind: chosen == nil ? nil : Self.today())
                WHERE "BankLinkAccountID" = \(bind: bankLinkAccountID) AND "HubID" = \(bind: hubID)
                """).run()
            try await BankLinkService.saveBalance(bankLinkAccountID, hubID: hubID, on: database)
        }
    }

    /// The Mac's own day.
    private static func today() -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private struct BalanceRow: Decodable {
        let accountID: Int
        let date: String
        let amount: Double
    }

    /// Gives a matched account the bank's newest balance, on its own day.
    private static func saveBalance(_ bankLinkAccountID: Int, hubID: String, on database: any Database) async throws {
        guard let sql = database as? any SQLDatabase, let balance = try await sql.raw("""
            SELECT "AccountID" AS "accountID", "BalanceDate" AS "date", CAST("Balance" AS REAL) AS "amount" FROM "BankLinkAccounts"
            WHERE "BankLinkAccountID" = \(bind: bankLinkAccountID) AND "HubID" = \(bind: hubID)
              AND "AccountID" IS NOT NULL AND "BalanceDate" IS NOT NULL AND "Balance" IS NOT NULL
            """).first(decoding: BalanceRow.self)
        else { return }
        try await FinancialAccountService(database: database, hubID: hubID)
            .setBalance(accountID: balance.accountID, .init(date: balance.date, amount: balance.amount))
    }

    // MARK: Unlinking

    /// Ends the bank's permission, then forgets what it listed. Accounts, balances and entries stay.
    func unlink(_ id: Int) async throws {
        let sql = try await sql()
        let link = try await link(id, on: sql)
        try await plainly {
            guard let token = try await setup.secrets.read(setup.tokenName(link.itemID)) else { return }
            guard let plaid = try await setup.plaid() else { throw Self.needsKeys }
            do { try await plaid.removeItem(token) } catch let failure as PlaidClient.Failure
            where ["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].contains(failure.code) { /* Plaid has already ended it. */ }
            try await setup.secrets.remove(setup.tokenName(link.itemID))
        }
        let hubID = hubID
        try await database.transaction { database in
            guard let sql = database as? any SQLDatabase else { throw Self.needsUpdate }
            try await sql.raw("""
                DELETE FROM "BankLines" WHERE "HubID" = \(bind: hubID)
                  AND "BankLinkAccountID" IN (SELECT "BankLinkAccountID" FROM "BankLinkAccounts" WHERE "BankLinkID" = \(bind: id))
                """).run()
            try await sql.raw(#"DELETE FROM "BankLinkAccounts" WHERE "HubID" = \#(bind: hubID) AND "BankLinkID" = \#(bind: id)"#).run()
            try await sql.raw("""
                UPDATE "BankLinks" SET "UnlinkedAt" = \(bind: Date().ISO8601Format()), "Cursor" = NULL, "HasHistory" = 0, "Problem" = NULL, "NeedsApproval" = 0
                WHERE "HubID" = \(bind: hubID) AND "BankLinkID" = \(bind: id)
                """).run()
        }
    }

    // MARK: Updating

    /// Asks the bank what changed. What went wrong is kept on the link, and the old data stays.
    func update(_ id: Int) async throws {
        let sql = try await sql()
        let link = try await link(id, on: sql)
        guard await setup.busy.begin(id) else { throw Abort(.conflict, reason: "\(link.institution) is being updated already.") }
        do {
            try await fetch(link)
            await setup.busy.end(id)
        } catch {
            await setup.busy.end(id)
            let (reason, needsApproval): (String, Bool) = switch error {
            case let failure as PlaidClient.Failure: (failure.reason, failure.needsApproval)
            case is SecretStoreFailure: (Self.noKeychain.reason, false)
            case let abort as Abort: (abort.reason, false)
            default: ("The update couldn't be saved.", false)
            }
            try await sql.raw("""
                UPDATE "BankLinks" SET "Problem" = \(bind: reason), "NeedsApproval" = \(bind: needsApproval ? 1 : 0), "CheckedAt" = \(bind: Date().ISO8601Format())
                WHERE "BankLinkID" = \(bind: id) AND "HubID" = \(bind: hubID)
                """).run()
            throw Abort(.failedDependency, reason: reason)
        }
    }

    private func fetch(_ link: LinkRow) async throws {
        guard let plaid = try await setup.plaid() else { throw Self.needsKeys }
        guard let token = try await setup.secrets.read(setup.tokenName(link.itemID)) else {
            throw Abort(.conflict, reason: "This Mac no longer has the bank's permission. Unlink it, then link the bank again.")
        }
        let accounts = try await plaid.accounts(token)
        let changes = try await plaid.changes(token, since: link.cursor)
        let item = try? await plaid.item(token)

        let hubID = hubID
        let arrived = try await database.transaction { database in
            try await BankLinkService(database: database, hubID: hubID, setup: setup).save(accounts, changes, item: item, link: link)
        }
        for (account, keys) in arrived {
            guard let accountID = account.accountID, let day = account.matchedOn, !keys.isEmpty else { continue }
            // They are saved either way. Without this step they wait for the owner.
            _ = try? await BankImportService(database: database, hubID: hubID).addFamiliar(accountID: accountID, keys: keys, since: day)
        }
    }

    /// Answers which settled lines are new, for each account.
    private func save(
        _ banks: [PlaidClient.Account], _ changes: PlaidClient.Changes, item: PlaidClient.Item?, link: LinkRow
    ) async throws -> [(AccountRow, Set<String>)] {
        let sql = try await sql()
        let today = Self.today()
        for bank in banks {
            let digits = bank.mask.map { " \($0.suffix(4))" } ?? ""
            let kind: FinancialAccountKind = switch bank.type {
            case "credit": .card
            case "loan": .loan
            case "investment", "brokerage": .investment
            default: .cash
            }
            let isDollars = bank.balances.iso_currency_code.map { $0 == "USD" } ?? true
            let balance = isDollars ? bank.balances.current.map(BudgetService.cents) : nil
            try await sql.raw("""
                INSERT INTO "BankLinkAccounts" ("HubID", "BankLinkID", "ProviderAccountID", "Name", "Kind", "Balance", "BalanceDate")
                VALUES (\(bind: hubID), \(bind: link.id), \(bind: bank.account_id), \(bind: String(bank.name.prefix(90)) + digits), \(bind: kind.rawValue),
                        \(bind: balance), \(bind: today))
                ON CONFLICT ("BankLinkID", "ProviderAccountID") DO UPDATE SET "Name" = excluded."Name", "Balance" = excluded."Balance",
                    "BalanceDate" = excluded."BalanceDate"
                """).run()
        }
        let accounts = try await accounts(on: sql).filter { $0.bankLinkID == link.id }
        let byProvider = Dictionary(accounts.map { ($0.providerID, $0) }, uniquingKeysWith: { first, _ in first })
        let store = BankLineStore(database: database, hubID: hubID)
        var arrived: [Int: Set<String>] = [:]
        for line in changes.lines {
            // Everything here is in dollars, and a line without an amount moves no money.
            guard let account = byProvider[line.account_id], line.iso_currency_code ?? "USD" == "USD", BudgetService.cents(line.amount) != 0,
                  BudgetService.isCalendarDate(line.date)
            else { continue }
            let words = (line.original_description ?? line.name ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
            let isNew = try await store.save(
                .init(id: line.transaction_id, date: line.date, description: words.isEmpty ? "No description" : String(words.prefix(240)),
                      amount: -BudgetService.cents(line.amount), isPending: line.pending, pendingID: line.pending_transaction_id),
                bankLinkID: link.id, bankLinkAccountID: account.id
            )
            if isNew { arrived[account.id, default: []].insert(BankLineStore.key(line.transaction_id, bankLinkID: link.id)) }
        }
        for id in changes.removed { try await store.remove(id, bankLinkID: link.id) }
        for account in accounts { try await Self.saveBalance(account.id, hubID: hubID, on: database) }

        let now = Date().ISO8601Format()
        let code = item?.error?.error_code.map { PlaidClient.Failure(code: $0) }
        try await sql.raw("""
            UPDATE "BankLinks" SET "Cursor" = \(bind: changes.cursor), "CheckedAt" = \(bind: now), "UpdatedAt" = \(bind: now),
                "HasHistory" = \(bind: changes.hasHistory ? 1 : 0), "Problem" = \(bind: code?.reason), "NeedsApproval" = \(bind: code?.needsApproval == true ? 1 : 0),
                "ApprovalEndsOn" = \(bind: item?.consent_expiration_time.map { String($0.prefix(10)) })
            WHERE "BankLinkID" = \(bind: link.id) AND "HubID" = \(bind: hubID)
            """).run()
        return accounts.map { ($0, arrived[$0.id] ?? []) }
    }
}

// MARK: - Every day

/// Brings linked banks up to date once a day while the app runs: shortly after it starts, then every 15 minutes it
/// looks for a bank whose last update is over a day old.
final class BankUpdateSchedule: LifecycleHandler, @unchecked Sendable {
    private let setup: BankLinkSetup
    private var work: Task<Void, Never>?

    init(setup: BankLinkSetup) { self.setup = setup }

    func didBootAsync(_ app: Application) async throws {
        // Commands such as a backup or a migration start the app too.
        guard ["serve", nil].contains(app.environment.arguments.dropFirst().first) else { return }
        let setup = setup
        work = Task {
            try? await Task.sleep(for: .seconds(20))
            while !Task.isCancelled {
                await Self.updateDue(on: app.db, setup: setup, logger: app.logger)
                try? await Task.sleep(for: .seconds(900))
            }
        }
    }

    func shutdownAsync(_ app: Application) async { work?.cancel() }

    private struct Due: Decodable {
        let id: Int
        let hubID: String
    }

    static func updateDue(on database: any Database, setup: BankLinkSetup, logger: Logger, now: Date = Date()) async {
        guard let sql = database as? any SQLDatabase, (try? await WorkspaceSchemaSQL.tableExists("BankLines", on: sql)) == true else { return }
        func ago(_ seconds: TimeInterval) -> String { now.addingTimeInterval(-seconds).ISO8601Format() }
        // A failed update is tried again in an hour. A new bank's history takes Plaid a few minutes to collect.
        let due = (try? await sql.raw("""
            SELECT "BankLinkID" AS "id", "HubID" AS "hubID" FROM "BankLinks"
            WHERE "UnlinkedAt" IS NULL AND "Environment" = \(bind: setup.environment.rawValue)
              AND ("CheckedAt" IS NULL OR "CheckedAt" < CASE
                    WHEN "NeedsApproval" = 1 THEN \(bind: ago(86_400)) WHEN "Problem" IS NOT NULL THEN \(bind: ago(3_600))
                    WHEN "HasHistory" = 0 THEN \(bind: ago(600)) ELSE \(bind: ago(86_400)) END)
            ORDER BY "BankLinkID"
            """).all(decoding: Due.self)) ?? []
        for link in due where !Task.isCancelled {
            do { try await BankLinkService(database: database, hubID: link.hubID, setup: setup).update(link.id) } catch {
                logger.warning("Linked bank \(link.id) wasn't updated. The Linked banks page says why.")
            }
        }
    }
}
