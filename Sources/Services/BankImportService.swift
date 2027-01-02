import Crypto
import Fluent
import Foundation
import SQLKit
import Vapor

/// Brings a bank's file into an account: a preview that saves nothing, one confirmation, and undo (#850).
///
/// The file itself is never kept. Confirming reads it again, so what is saved is what the preview showed, or
/// nothing at all when the entries it was compared with have changed.
struct BankImportService: Sendable {
    static let schema = "BankImports"
    static let entriesSchema = "BankImportEntries"
    /// How many days apart a line and an entry logged by hand can be and still be offered as the same one.
    /// Banks post a purchase up to a few days after it was made.
    static let matchDays = 5
    static let needsUpdate = Abort(
        .serviceUnavailable, reason: "This database needs its update before it can import bank files. Open Repository migrations."
    )
    static let changed = Abort(.conflict, reason: "Your entries changed since this preview, so nothing was imported. Check the new preview.")

    /// The names a transaction's look, text and Trash entry may be saved under: the Console uses another one than the table's.
    static var transactionNames: SQLQueryString {
        .init(stringLiteral: HubOwnedCustomTablePolicy.savedTableNames(for: ExpenseTransaction.schema).map { "'\($0)'" }.joined(separator: ", "))
    }

    let database: any Database
    let hubID: String

    private func sql() async throws -> any SQLDatabase {
        guard let sql = database as? any SQLDatabase,
              try await WorkspaceSchemaSQL.tableExists(Self.entriesSchema, on: sql)
        else { throw Self.needsUpdate }
        return sql
    }

    // MARK: Preview

    func preview(_ input: BankFileRequest) async throws -> BankFilePreview {
        try await read(.file(input)).preview
    }

    /// What a linked bank listed for an account that isn't here yet (#851).
    func previewWaiting(accountID: Int) async throws -> BankFilePreview {
        try await read(.bank(accountID)).preview
    }

    /// Where lines come from. Both are compared, decided about and undone in the same way.
    private enum Source {
        case file(BankFileRequest)
        case bank(Int)

        var accountID: Int {
            switch self {
            case .file(let input): input.accountID
            case .bank(let accountID): accountID
            }
        }

        var name: String {
            switch self {
            case .file(let input): input.fileName
            case .bank: BankImportService.bankName
            }
        }
    }

    /// What an import of a linked bank's entries is called, where a file has its name.
    static let bankName = "Bank update"

    private struct Reading {
        var preview: BankFilePreview
        let file: BankFile
        /// Lines whose words an earlier entry with a category had too.
        var familiar: Set<Int> = []
    }

    private func read(_ source: Source) async throws -> Reading {
        let sql = try await sql()
        let accounts = try await FinancialAccountService(database: database, hubID: hubID).list()
        guard let account = accounts.first(where: { $0.accountID == source.accountID }) else {
            throw Abort(.notFound, reason: "No account \(source.accountID).")
        }
        let file = switch source {
        case .file(let input):
            try await BankFile.read(input, kind: account.kind) { key in try await layout(for: key, accountID: account.accountID, on: sql) }
        case .bank:
            try await BankLineStore(database: database, hubID: hubID).waiting(accountID: account.accountID)
        }
        var preview = BankFilePreview(
            format: file.format, columns: file.columns, layout: file.layout, statements: file.statements, problem: file.problem,
            unread: file.unread, balance: file.balance
        )
        guard file.problem == nil else { return Reading(preview: preview, file: file) }

        let entries = try await entries(on: sql)
        let suggestions = try await suggestions(entries, on: sql)
        preview.lines = compare(
            file.lines, account: account, entries: entries, known: try await knownLines(on: sql), suggestions: suggestions, accounts: accounts
        )
        let seen = preview.lines.map { "\($0.line) \($0.status.rawValue) \($0.match?.transactionID ?? "") \($0.date) \($0.amount)" }
        preview.key = SHA256.hash(data: Data(seen.joined(separator: "\n").utf8)).map { String(format: "%02x", $0) }.joined()
        let familiar = preview.lines.filter { suggestions.byWords[Self.words($0.description).joined(separator: " ")]?.categoryID != nil }
        return Reading(preview: preview, file: file, familiar: Set(familiar.map(\.line)))
    }

    /// The columns used last time for a file like this one, in this account if it has had one.
    private func layout(for key: String, accountID: Int, on sql: any SQLDatabase) async throws -> BankFileLayout? {
        let saved = try await sql.raw("""
            SELECT "Layout" AS "layout" FROM "BankImports"
            WHERE "HubID" = \(bind: hubID) AND "LayoutKey" = \(bind: key) AND "AccountID" = \(bind: accountID) AND "Layout" IS NOT NULL
            ORDER BY "ImportID" DESC LIMIT 1
            """).first()?.decode(column: "layout", as: String.self)
        return saved.flatMap { try? JSONDecoder().decode(BankFileLayout.self, from: Data($0.utf8)) }
    }

    /// One saved transaction, as far as matching needs it.
    private struct Entry: Decodable {
        let id: String
        let date: String
        let item: String
        let amount: Double
        let categoryID: Int
        let category: String?
        let kind: String
        let accountID: Int?
        let serviceID: Int?
    }

    /// Every dated transaction that isn't in Trash, oldest first.
    private func entries(on sql: any SQLDatabase) async throws -> [Entry] {
        let links = RecordLinkService(database: database, hubID: hubID)
        let account = try await links.relationID(
            fromTable: ExpenseTransaction.schema, toTable: FinancialAccountService.schema, name: BudgetService.accountRelation)
        let service = try await links.relationID(fromTable: ExpenseTransaction.schema, toTable: ServiceAccount.schema, name: BudgetService.serviceRelation)
        func linked(_ relationID: String?) -> SQLQueryString {
            """
            (SELECT CAST(l."TargetRecordID" AS INTEGER) FROM "RecordLinks" l WHERE l."DefinitionID" = \(bind: relationID ?? "")
             AND l."SourceRecordID" = t."TransactionID" AND l."HubID" = t."HubID" ORDER BY l."SortOrder", l."LinkID" LIMIT 1)
            """
        }
        return try await sql.raw("""
            SELECT t."TransactionID" AS "id", substr(t."TransactionDate", 1, 10) AS "date", t."Item" AS "item",
                   CAST(COALESCE(t."Total", t."PaidPrice") AS REAL) AS "amount", t."CategoryID" AS "categoryID", c."Category" AS "category",
                   COALESCE(b."Kind", 'Expense') AS "kind", \(linked(account)) AS "accountID", \(linked(service)) AS "serviceID"
            FROM "Transactions" t
            LEFT JOIN "BudgetCategories" c ON c."CategoryID" = t."CategoryID" AND c."HubID" = t."HubID"
            LEFT JOIN "BudgetTargets" b ON b."CategoryID" = t."CategoryID" AND b."HubID" = t."HubID"
            WHERE t."HubID" = \(bind: hubID) AND COALESCE(t."Total", t."PaidPrice") IS NOT NULL
              AND t."TransactionDate" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*'
              AND NOT EXISTS (SELECT 1 FROM "TrashEntries" e WHERE e."HubID" = t."HubID" AND e."TableName" IN (\(Self.transactionNames))
                              AND e."RecordID" = t."TransactionID")
            ORDER BY t."TransactionDate", t."TransactionID"
            """).all(decoding: Entry.self)
    }

    /// A line that came in with an earlier file.
    private struct KnownLine: Decodable {
        let accountID: Int
        let key: String
        let description: String
        let transactionID: String
    }

    private func knownLines(on sql: any SQLDatabase) async throws -> [KnownLine] {
        try await sql.raw("""
            SELECT "AccountID" AS "accountID", "BankKey" AS "key", "Description" AS "description", "TransactionID" AS "transactionID"
            FROM "BankImportEntries" WHERE "HubID" = \(bind: hubID) ORDER BY "EntryID"
            """).all(decoding: KnownLine.self)
    }

    private func compare(
        _ lines: [BankFile.Line], account: FinancialAccountResponse, entries: [Entry], known: [KnownLine], suggestions: Suggestions,
        accounts: [FinancialAccountResponse]
    ) -> [BankLineResponse] {
        let mine = known.filter { $0.accountID == account.accountID }
        // Counted, not just found: of two lines that read the same, one import may have held only the first.
        var left = Dictionary(grouping: mine, by: \.key).mapValues(\.count)
        let imported = lines.map { line in
            guard let count = left[line.key], count > 0 else { return false }
            left[line.key] = count - 1
            return true
        }

        // Two different IDs of one kind are two entries. An ID of another kind, or no ID, can be the same entry.
        let taken = Dictionary(grouping: mine, by: \.transactionID).mapValues { Set($0.map { Self.keyKind($0.key) }) }
        let byAmount = Dictionary(grouping: entries) { abs(BankFile.hundredths($0.amount)) }
        var pairs: [(line: Int, entry: Entry, distance: Int)] = []
        for (index, line) in lines.enumerated() where !imported[index] {
            let day = Self.dayNumber(line.date)
            for entry in byAmount[abs(BankFile.hundredths(line.amount))] ?? [] {
                let apart = abs(Self.dayNumber(entry.date) - day)
                guard apart <= Self.matchDays, taken[entry.id]?.contains(Self.keyKind(line.key)) != true else { continue }
                let isOther = entry.accountID != nil && entry.accountID != account.accountID
                // In another account, only the other side of a transfer can be the same money.
                guard !isOther || entry.kind == BudgetKind.transfer.rawValue else { continue }
                pairs.append((index, entry, apart * 2 + (isOther ? 1 : 0)))
            }
        }
        // The closest dates first, and each entry for one line only, so a second real purchase stays new.
        var matches: [Int: Entry] = [:]
        var used = Set<String>()
        for pair in pairs.sorted(by: { ($0.distance, $0.line, $0.entry.id) < ($1.distance, $1.line, $1.entry.id) })
        where matches[pair.line] == nil && !used.contains(pair.entry.id) {
            matches[pair.line] = pair.entry
            used.insert(pair.entry.id)
        }

        return lines.enumerated().map { index, line in
            let suggestion = suggestions.find(line, kind: account.kind)
            return BankLineResponse(
                line: index, date: line.date, description: line.description, amount: line.amount,
                status: imported[index] ? .imported : matches[index] == nil ? .new : .possible,
                match: matches[index].map { entry in
                    .init(
                        transactionID: entry.id, item: entry.item, date: entry.date, amount: BudgetService.cents(entry.amount), category: entry.category,
                        otherAccount: entry.accountID == account.accountID ? nil : accounts.first { $0.accountID == entry.accountID }?.name
                    )
                },
                group: "\(line.amount < 0 ? "out" : "in") \(Self.words(line.description).joined(separator: " "))",
                categoryID: suggestion.categoryID, serviceID: suggestion.serviceID, looksLikeTransfer: suggestion.isTransfer
            )
        }
    }

    /// Who gave a line its key: a file's ID, no ID, or one linked login, which numbers its lines its own way.
    private static func keyKind(_ key: String) -> Substring { key.prefix { $0 != ":" } }

    private static func dayNumber(_ date: String) -> Int {
        let parts = date.split(separator: "-").compactMap { Int($0) }
        let days = Calendar(identifier: .gregorian).dateComponents(
            [.day], from: DateComponents(year: 1970, month: 1, day: 1), to: DateComponents(year: parts[0], month: parts[1], day: parts[2])
        ).day
        return days ?? 0
    }

    // MARK: Suggestions

    /// A description's words without store numbers, dates and codes. All of it when nothing else is left.
    static func words(_ text: String) -> [String] {
        let words = text.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" }.filter { !$0.contains(where: \.isNumber) }
        return words.isEmpty ? [text.lowercased()] : words.map(String.init)
    }

    /// What earlier entries say about a description. Plain lookups: the owner can change every one.
    private struct Suggestions {
        typealias Choice = (categoryID: Int?, serviceID: Int?)
        var byWords: [String: Choice] = [:]
        /// A service's name without spaces, and the category its newest entry has.
        var services: [(name: String, choice: Choice)] = []
        var transferCategory: Int?

        func find(_ line: BankFile.Line, kind: FinancialAccountKind) -> (categoryID: Int?, serviceID: Int?, isTransfer: Bool) {
            let words = BankImportService.words(line.description)
            let isTransfer = BankImportService.looksLikeTransfer(line.description, amount: line.amount, kind: kind)
            if let known = byWords[words.joined(separator: " ")] { return (known.categoryID, known.serviceID, isTransfer) }
            if isTransfer { return (transferCategory, nil, true) }
            // The name has to be whole words, so "Apple" is in "APPLE.COM/BILL" and not in "APPLEBEES".
            var joined = Set<String>()
            for start in words.indices {
                for end in start..<min(words.count, start + 4) { joined.insert(words[start...end].joined()) }
            }
            let service = services.first { joined.contains($0.name) }?.choice
            return (service?.categoryID, service?.serviceID, false)
        }
    }

    static func looksLikeTransfer(_ description: String, amount: Double, kind: FinancialAccountKind) -> Bool {
        let text = description.lowercased()
        // Money onto a card or loan is a payment from another account, unless it reads like a refund.
        if kind == .card || kind == .loan, amount > 0, text.contains(/\b(payment|autopay|pymt|pmt)\b/) { return true }
        return text.contains(/\btransfer (to|from)\b|\b(transfer|xfer) (chk|sav|checking|savings)\b|\bcredit (crd|card)\b|\bcard (payment|pymt|pmt|autopay)\b|\bpayment to .*\b(card|crd)\b/)
    }

    private struct ServiceRow: Decodable {
        let id: Int
        let name: String
    }

    private func suggestions(_ entries: [Entry], on sql: any SQLDatabase) async throws -> Suggestions {
        var found = Suggestions()
        let current = try await sql.raw("""
            SELECT c."CategoryID" AS "id" FROM "BudgetCategories" c WHERE c."HubID" = \(bind: hubID)
              AND NOT EXISTS (SELECT 1 FROM "TrashEntries" e WHERE e."HubID" = c."HubID" AND e."TableName" = 'BudgetCategories'
                              AND e."RecordID" = CAST(c."CategoryID" AS TEXT))
            """).all().map { try $0.decode(column: "id", as: Int.self) }
        let categories = Set(current)
        let services = try await sql.raw("""
            SELECT s."ServiceID" AS "id", s."Service" AS "name" FROM "Services" s WHERE s."HubID" = \(bind: hubID)
              AND NOT EXISTS (SELECT 1 FROM "TrashEntries" e WHERE e."HubID" = s."HubID" AND e."TableName" = 'Services'
                              AND e."RecordID" = CAST(s."ServiceID" AS TEXT))
            """).all(decoding: ServiceRow.self)
        let serviceIDs = Set(services.map(\.id))
        func choice(_ entry: Entry) -> Suggestions.Choice {
            (categories.contains(entry.categoryID) ? entry.categoryID : nil, entry.serviceID.flatMap { serviceIDs.contains($0) ? $0 : nil })
        }
        // Oldest first, so the newest entry has the last word.
        var byID: [String: Entry] = [:]
        var byService: [Int: Int] = [:]
        var transfers: [Int: Int] = [:]
        for entry in entries {
            byID[entry.id] = entry
            found.byWords[Self.words(entry.item).joined(separator: " ")] = choice(entry)
            if let service = entry.serviceID { byService[service] = choice(entry).categoryID }
            if entry.kind == BudgetKind.transfer.rawValue, categories.contains(entry.categoryID) { transfers[entry.categoryID, default: 0] += 1 }
        }
        // What the bank called an entry, which may be logged under a friendlier name.
        for line in try await knownLines(on: sql) {
            if let entry = byID[line.transactionID] { found.byWords[Self.words(line.description).joined(separator: " ")] = choice(entry) }
        }
        found.services = services.map { (Self.words($0.name).joined(), (byService[$0.id], $0.id)) }
            .filter { $0.0.count >= 4 }.sorted { $0.0.count > $1.0.count }
        found.transferCategory = transfers.max { ($0.value, $1.key) < ($1.value, $0.key) }?.key
        if found.transferCategory == nil {
            found.transferCategory = try await sql.raw("""
                SELECT "CategoryID" AS "id" FROM "BudgetTargets" WHERE "HubID" = \(bind: hubID) AND "Kind" = 'Transfer' ORDER BY "CategoryID"
                """).all().map { try $0.decode(column: "id", as: Int.self) }.first(where: categories.contains)
        }
        return found
    }

    // MARK: Confirm

    func confirm(_ input: BankImportRequest) async throws -> BankImportResponse {
        let hubID = hubID
        return try await database.transaction { database in
            try await BankImportService(database: database, hubID: hubID)
                .save(.file(input.file), key: input.key, decisions: input.decisions, balance: input.balance)
        }
    }

    /// Saves what the owner decided about a linked bank's waiting lines (#851). One left out isn't offered again.
    func confirmWaiting(accountID: Int, _ input: BankWaitingRequest) async throws {
        let hubID = hubID
        try await database.transaction { database in
            let service = BankImportService(database: database, hubID: hubID)
            let reading = try await service.read(.bank(accountID))
            guard reading.preview.key == input.key else { throw Self.changed }
            let left = input.decisions.filter { $0.action == .skip && reading.file.lines.indices.contains($0.line) }
            if left.count < input.decisions.count {
                _ = try await service.save(.bank(accountID), key: input.key, decisions: input.decisions, balance: nil)
            }
            try await BankLineStore(database: database, hubID: hubID).leaveOut(keys: left.map { reading.file.lines[$0.line].key })
        }
    }

    /// Adds the lines that need no decision: dated since the account was matched, nothing here that might be the
    /// same, and the category an earlier entry with the same words has. Every other line waits for the owner.
    func addFamiliar(accountID: Int, keys: Set<String>, since day: String) async throws -> Int {
        let hubID = hubID
        return try await database.transaction { database in
            let service = BankImportService(database: database, hubID: hubID)
            let reading = try await service.read(.bank(accountID))
            let kinds = try await service.categoryKinds(on: service.sql())
            let decisions = reading.preview.lines.filter { $0.status != .imported }.map { line in
                let isSure = line.status == .new && line.date >= day && keys.contains(reading.file.lines[line.line].key)
                    && reading.familiar.contains(line.line)
                    && (!line.looksLikeTransfer || line.categoryID.flatMap { kinds[$0] } == .transfer)
                return BankLineDecision(line: line.line, action: isSure ? .add : .skip, categoryID: isSure ? line.categoryID : nil)
            }
            guard decisions.contains(where: { $0.action == .add }) else { return 0 }
            return try await service.save(.bank(accountID), key: reading.preview.key, decisions: decisions, balance: nil).added
        }
    }

    private struct SavedLine {
        let line: BankLineResponse
        let key: String
        let transactionID: String
        let isAdded: Bool
        let linksAccount: Bool
    }

    private func save(_ source: Source, key: String, decisions chosen: [BankLineDecision], balance: Double?) async throws -> BankImportResponse {
        let sql = try await sql()
        let reading = try await read(source)
        let preview = reading.preview
        if let problem = preview.problem { throw Abort(.unprocessableEntity, reason: problem) }
        guard preview.key == key else { throw Self.changed }
        let open = preview.lines.filter { $0.status != .imported }
        let decisions = Dictionary(chosen.map { ($0.line, $0) }, uniquingKeysWith: { first, _ in first })
        guard decisions.count == chosen.count, Set(decisions.keys) == Set(open.map(\.line)) else {
            throw Abort(.unprocessableEntity, reason: "Decide about every line that isn't already imported.")
        }

        let kinds = try await categoryKinds(on: sql)
        var ids = try await BudgetService.nextIDs(on: database)
        var added: [ExpenseTransaction] = []
        var saved: [SavedLine] = []
        var serviceLinks: [(String, String)] = []
        let accountID = source.accountID
        for line in open {
            guard let decision = decisions[line.line] else { continue }
            let key = reading.file.lines[line.line].key
            switch decision.action {
            case .skip: continue
            case .same:
                guard let match = line.match else {
                    throw Abort(.unprocessableEntity, reason: "\(line.description) has no entry to be the same as.")
                }
                let hasAccount = try await accountLink(of: match.transactionID, on: sql) != nil
                saved.append(.init(line: line, key: key, transactionID: match.transactionID, isAdded: false, linksAccount: !hasAccount))
            case .add:
                guard let categoryID = decision.categoryID, let kind = kinds[categoryID] else {
                    throw Abort(.unprocessableEntity, reason: "Choose one of your budget categories for \(line.description).")
                }
                let id = ids.next()
                let total = kind.total(ofBankAmount: line.amount)
                let transaction = ExpenseTransaction(id: id, item: line.description, categoryID: categoryID, transactionDate: line.date, total: total)
                transaction.hubID = hubID
                added.append(transaction)
                if let serviceID = line.serviceID { serviceLinks.append((id, String(serviceID))) }
                saved.append(.init(line: line, key: key, transactionID: id, isAdded: true, linksAccount: true))
            }
        }
        let fileBalance = balance.flatMap { amount in preview.balance.map { BankFileBalance(date: $0.date, amount: BudgetService.cents(amount)) } }
        guard !saved.isEmpty || fileBalance != nil else {
            throw Abort(.unprocessableEntity, reason: "There is nothing to import. Every line is left out or already here.")
        }

        for start in stride(from: 0, to: added.count, by: 200) {
            try await added[start..<min(start + 200, added.count)].map { $0 }.create(on: database)
        }
        try await link(saved.filter(\.linksAccount).map { ($0.transactionID, String(accountID)) },
                       toTable: FinancialAccountService.schema, name: BudgetService.accountRelation)
        try await link(serviceLinks, toTable: ServiceAccount.schema, name: BudgetService.serviceRelation)

        var replaced: Double?
        if let fileBalance {
            replaced = try await self.balance(accountID: accountID, date: fileBalance.date, on: sql)
            try await FinancialAccountService(database: database, hubID: hubID)
                .setBalance(accountID: accountID, .init(date: fileBalance.date, amount: fileBalance.amount))
        }
        let layout = try reading.file.layout.map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) }
        guard let importID = try await sql.raw("""
            INSERT INTO "BankImports"
                ("HubID", "AccountID", "FileName", "ImportedAt", "LayoutKey", "Layout", "BalanceDate", "Balance", "ReplacedBalance")
            VALUES (\(bind: hubID), \(bind: accountID), \(bind: Self.safeName(source.name)), \(bind: Date().ISO8601Format()),
                    \(bind: reading.file.layoutKey), \(bind: layout), \(bind: fileBalance?.date), \(bind: fileBalance?.amount), \(bind: replaced))
            RETURNING "ImportID" AS "id"
            """).first()?.decode(column: "id", as: Int.self)
        else { throw Abort(.internalServerError) }
        for entry in saved {
            try await sql.raw("""
                INSERT INTO "BankImportEntries"
                    ("HubID", "ImportID", "AccountID", "BankKey", "EntryDate", "Description", "Amount", "TransactionID", "Added", "LinkedAccount")
                VALUES (\(bind: hubID), \(bind: importID), \(bind: accountID), \(bind: entry.key), \(bind: entry.line.date),
                        \(bind: entry.line.description), \(bind: entry.line.amount), \(bind: entry.transactionID),
                        \(bind: entry.isAdded ? 1 : 0), \(bind: entry.linksAccount ? 1 : 0))
                """).run()
        }
        guard let response = try await list().first(where: { $0.importID == importID }) else { throw Abort(.internalServerError) }
        return response
    }

    private struct KindRow: Decodable {
        let id: Int
        let kind: String
    }

    private func categoryKinds(on sql: any SQLDatabase) async throws -> [Int: BudgetKind] {
        let rows = try await sql.raw("""
            SELECT c."CategoryID" AS "id", COALESCE(b."Kind", 'Expense') AS "kind" FROM "BudgetCategories" c
            LEFT JOIN "BudgetTargets" b ON b."CategoryID" = c."CategoryID" AND b."HubID" = c."HubID"
            WHERE c."HubID" = \(bind: hubID)
            """).all(decoding: KindRow.self)
        return Dictionary(uniqueKeysWithValues: rows.map { ($0.id, BudgetKind(rawValue: $0.kind) ?? .expense) })
    }

    private func link(_ pairs: [(String, String)], toTable table: String, name: String) async throws {
        guard !pairs.isEmpty else { return }
        let links = RecordLinkService(database: database, hubID: hubID)
        let relation = try await links.relation(fromTableNamed: ExpenseTransaction.schema, toTable: table, name: name)
        try await links.addFirstLinks(relation.relationID, pairs)
    }

    private func accountLink(of transactionID: String, on sql: any SQLDatabase) async throws -> String? {
        guard let relationID = try await RecordLinkService(database: database, hubID: hubID)
            .relationID(fromTable: ExpenseTransaction.schema, toTable: FinancialAccountService.schema, name: BudgetService.accountRelation)
        else { return nil }
        return try await sql.raw("""
            SELECT "TargetRecordID" AS "id" FROM "RecordLinks"
            WHERE "DefinitionID" = \(bind: relationID) AND "HubID" = \(bind: hubID) AND "SourceRecordID" = \(bind: transactionID)
            """).first()?.decode(column: "id", as: String.self)
    }

    private func balance(accountID: Int, date: String, on sql: any SQLDatabase) async throws -> Double? {
        try await sql.raw("""
            SELECT CAST("Amount" AS REAL) AS "amount" FROM "AccountBalances"
            WHERE "HubID" = \(bind: hubID) AND "AccountID" = \(bind: accountID) AND "BalanceDate" = \(bind: date)
            """).first()?.decode(column: "amount", as: Double.self)
    }

    /// A downloaded file can be named after its account, so a long number keeps only its last four digits. Dates stay.
    static func safeName(_ name: String) -> String {
        let short = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        return short.isEmpty ? "Bank file" : short.replacing(/[0-9]{9,}/) { "…\($0.output.suffix(4))" }
    }

    // MARK: Past imports

    private struct ImportRow: Decodable {
        let id: Int
        let accountID: Int
        let account: String
        let fileName: String
        let importedAt: String
        let added: Int
        let matched: Int
        let from: String?
        let to: String?
        let balanceDate: String?
    }

    /// Every import, newest first.
    func list() async throws -> [BankImportResponse] {
        try await sql().raw("""
            SELECT i."ImportID" AS "id", i."AccountID" AS "accountID", a."Name" AS "account", i."FileName" AS "fileName",
                   i."ImportedAt" AS "importedAt", COALESCE(SUM(e."Added"), 0) AS "added", COALESCE(SUM(1 - e."Added"), 0) AS "matched",
                   MIN(e."EntryDate") AS "from", MAX(e."EntryDate") AS "to", i."BalanceDate" AS "balanceDate"
            FROM "BankImports" i
            JOIN "FinancialAccounts" a ON a."AccountID" = i."AccountID"
            LEFT JOIN "BankImportEntries" e ON e."ImportID" = i."ImportID"
            WHERE i."HubID" = \(bind: hubID)
            GROUP BY i."ImportID" ORDER BY i."ImportID" DESC
            """).all(decoding: ImportRow.self).map { row in
            let day = row.balanceDate ?? String(row.importedAt.prefix(10))
            return .init(
                importID: row.id, accountID: row.accountID, account: row.account, fileName: row.fileName,
                importedOn: String(row.importedAt.prefix(10)), added: row.added, matched: row.matched,
                from: row.from ?? day, to: row.to ?? day, balanceDate: row.balanceDate
            )
        }
    }

    // MARK: Undo

    private struct UndoEntry: Decodable {
        let transactionID: String
        let added: Int
        let linkedAccount: Int
    }

    private struct UndoImport: Decodable {
        let accountID: Int
        let balanceDate: String?
        let balance: Double?
        let replaced: Double?
    }

    /// Removes the entries an import added and puts back the balance it replaced. Entries it only matched stay.
    /// Another hub's import answers 404.
    func undo(_ importID: Int) async throws {
        _ = try await sql()
        let hubID = hubID
        try await database.transaction { database in
            try await BankImportService(database: database, hubID: hubID).remove(importID)
        }
    }

    private func remove(_ importID: Int) async throws {
        let sql = try await sql()
        guard let saved = try await sql.raw("""
            SELECT "AccountID" AS "accountID", "BalanceDate" AS "balanceDate", CAST("Balance" AS REAL) AS "balance",
                   CAST("ReplacedBalance" AS REAL) AS "replaced"
            FROM "BankImports" WHERE "ImportID" = \(bind: importID) AND "HubID" = \(bind: hubID)
            """).first(decoding: UndoImport.self)
        else { throw Abort(.notFound, reason: "No import \(importID).") }
        let entries = try await sql.raw("""
            SELECT "TransactionID" AS "transactionID", "Added" AS "added", "LinkedAccount" AS "linkedAccount"
            FROM "BankImportEntries" WHERE "ImportID" = \(bind: importID) AND "HubID" = \(bind: hubID)
            """).all(decoding: UndoEntry.self)

        let transactions = ExpenseTransactionService(database: database, hubID: hubID)
        for id in entries.filter({ $0.added == 1 }).map(\.transactionID) {
            try await transactions.delete(id: id)
            // Its number is used again, so nothing about it may be left for the next entry to pick up. A line
            // another file matched with it is no longer here either.
            for table in [RecordPresentation.schema, RecordBody.schema, TrashEntry.schema] {
                try await sql.raw("""
                    DELETE FROM \(ident: table)
                    WHERE "HubID" = \(bind: hubID) AND "TableName" IN (\(Self.transactionNames)) AND "RecordID" = \(bind: id)
                    """).run()
            }
            try await sql.raw(#"DELETE FROM "BankImportEntries" WHERE "HubID" = \#(bind: hubID) AND "TransactionID" = \#(bind: id)"#).run()
        }
        if let relationID = try await RecordLinkService(database: database, hubID: hubID)
            .relationID(fromTable: ExpenseTransaction.schema, toTable: FinancialAccountService.schema, name: BudgetService.accountRelation) {
            for entry in entries where entry.added == 0 && entry.linkedAccount == 1 {
                try await sql.raw("""
                    DELETE FROM "RecordLinks" WHERE "DefinitionID" = \(bind: relationID) AND "HubID" = \(bind: hubID)
                      AND "SourceRecordID" = \(bind: entry.transactionID) AND "TargetRecordID" = \(bind: String(saved.accountID))
                    """).run()
            }
        }
        // A balance changed by hand since then is the owner's, so it stays.
        if let date = saved.balanceDate, let amount = saved.balance,
           try await balance(accountID: saved.accountID, date: date, on: sql).map(BudgetService.cents) == BudgetService.cents(amount) {
            if let replaced = saved.replaced {
                try await FinancialAccountService(database: database, hubID: hubID)
                    .setBalance(accountID: saved.accountID, .init(date: date, amount: replaced))
            } else {
                try await sql.raw("""
                    DELETE FROM "AccountBalances"
                    WHERE "HubID" = \(bind: hubID) AND "AccountID" = \(bind: saved.accountID) AND "BalanceDate" = \(bind: date)
                    """).run()
            }
        }
        try await sql.raw(#"DELETE FROM "BankImportEntries" WHERE "ImportID" = \#(bind: importID)"#).run()
        try await sql.raw(#"DELETE FROM "BankImports" WHERE "ImportID" = \#(bind: importID) AND "HubID" = \#(bind: hubID)"#).run()
    }
}
