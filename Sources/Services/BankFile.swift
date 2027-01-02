import Foundation
import Vapor

/// Reads a bank's CSV, QFX or OFX file (#850). It only reads text: it saves nothing and asks nothing outside.
struct BankFile: Sendable {
    struct Line: Sendable, Equatable {
        /// `YYYY-MM-DD`.
        let date: String
        let description: String
        /// Below zero is money out of the account.
        let amount: Double
        /// The same each time the bank lists this line. A CSV line has no ID, so it is known by what it says.
        let key: String
    }

    static let largestText = 4_000_000
    static let mostLines = 2_000

    var format = "CSV"
    var columns: [BankFileColumn] = []
    /// The names of a CSV file's columns, to recognize the next file by.
    var layoutKey: String?
    var layout: BankFileLayout?
    var statements: [BankFileStatement] = []
    var problem: String?
    var lines: [Line] = []
    var unread: [String] = []
    var balance: BankFileBalance?

    /// `remembered` answers with the layout used before for these columns.
    static func read(
        _ input: BankFileRequest, kind: FinancialAccountKind, remembered: (String) async throws -> BankFileLayout?
    ) async throws -> BankFile {
        let text = input.text.replacingOccurrences(of: "\u{feff}", with: "")
        guard text.utf8.count <= largestText else {
            throw Abort(.payloadTooLarge, reason: "That file is over 4 MB. Download a shorter range of dates.")
        }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw Abort(.unprocessableEntity, reason: "That file is empty.")
        }
        var file = text.range(of: "<OFX>", options: .caseInsensitive) != nil
            ? try readOFX(text, statement: input.statement)
            : try await readCSV(text, chosen: input.layout, kind: kind, remembered: remembered)
        guard file.lines.count <= mostLines else {
            throw Abort(.unprocessableEntity, reason: "That file has over \(mostLines) lines. Download a shorter range of dates.")
        }
        // A card or loan keeps what is owed as a plain amount, and banks write it with either sign.
        if let balance = file.balance, kind == .card || kind == .loan {
            file.balance = .init(date: balance.date, amount: abs(balance.amount))
        }
        return file
    }

    // MARK: OFX and QFX

    /// The value after each tag. OFX 1 leaves out closing tags, so a value ends at the next tag or line.
    private static func value(_ tag: String, in text: Substring) -> String? {
        guard let start = text.range(of: "<\(tag)>", options: .caseInsensitive) else { return nil }
        let value = text[start.upperBound...].prefix { $0 != "<" && !$0.isNewline }
        let plain = decode(String(value)).trimmingCharacters(in: .whitespaces)
        return plain.isEmpty ? nil : plain
    }

    private static func decode(_ text: String) -> String {
        var text = text
        for (entity, character) in [("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&apos;", "'"), ("&#39;", "'"), ("&nbsp;", " "), ("&amp;", "&")] {
            text = text.replacingOccurrences(of: entity, with: character, options: .caseInsensitive)
        }
        return text
    }

    /// The text from each opening tag up to the next one.
    private static func blocks(_ tag: String, in text: Substring) -> [Substring] {
        var blocks: [Substring] = []
        var rest = text
        while let start = rest.range(of: "<\(tag)>", options: .caseInsensitive) {
            let after = rest[start.upperBound...]
            let end = [after.range(of: "</\(tag)>", options: .caseInsensitive), after.range(of: "<\(tag)>", options: .caseInsensitive)]
                .compactMap { $0?.lowerBound }.min() ?? after.endIndex
            blocks.append(after[..<end])
            rest = after[end...]
        }
        return blocks
    }

    private static func readOFX(_ text: String, statement chosen: Int?) throws -> BankFile {
        var file = BankFile()
        file.format = "OFX"
        let all = blocks("STMTRS", in: text[...]).map { ($0, "Account") } + blocks("CCSTMTRS", in: text[...]).map { ($0, "Card") }
        guard !all.isEmpty else {
            throw Abort(.unprocessableEntity, reason: "That file has no bank or card transactions in it.")
        }
        file.statements = all.enumerated().map { index, statement in
            let kind = value("ACCTTYPE", in: statement.0)?.capitalized ?? statement.1
            let digits = value("ACCTID", in: statement.0)?.filter(\.isNumber).suffix(4) ?? ""
            return .init(
                index: index, name: digits.isEmpty ? kind : "\(kind) ending \(digits)", lines: blocks("STMTTRN", in: statement.0).count
            )
        }
        guard all.count == 1 || chosen != nil else {
            file.problem = "This file holds more than one account. Choose the one to import."
            return file
        }
        guard all.indices.contains(chosen ?? 0) else { throw Abort(.unprocessableEntity, reason: "Choose one of the accounts in the file.") }
        let statement = all[chosen ?? 0].0
        var seen = Set<String>()
        for (index, block) in blocks("STMTTRN", in: statement).enumerated() {
            let name = value("NAME", in: block) ?? value("PAYEE", in: block) ?? ""
            let memo = value("MEMO", in: block) ?? ""
            // A name is cut at 32 characters, and the memo then often holds all of it.
            let longer = name.isEmpty || (memo.count > name.count && memo.lowercased().hasPrefix(name.lowercased()))
            let description = tidy(longer ? memo : name)
            guard let date = value("DTPOSTED", in: block).flatMap({ day(String($0.prefix(8)), dayFirst: false) }) else {
                file.unread.append("Transaction \(index + 1): no date.")
                continue
            }
            guard let amount = value("TRNAMT", in: block).flatMap(amount), amount != 0 else {
                file.unread.append("Transaction \(index + 1), \(date): no amount.")
                continue
            }
            var key = lineKey(date, amount, description)
            if let id = value("FITID", in: block) {
                // Some banks use an ID again on another day, so the day and the amount are part of it.
                key = "id:\(id)|\(date)|\(hundredths(amount))"
                guard seen.insert(key).inserted else {
                    file.unread.append("Transaction \(index + 1), \(date): the bank lists it twice under one ID.")
                    continue
                }
            }
            file.lines.append(.init(date: date, description: description.isEmpty ? "No description" : description, amount: amount, key: key))
        }
        if let ledger = blocks("LEDGERBAL", in: statement).first, let amount = value("BALAMT", in: ledger).flatMap(amount),
           let date = value("DTASOF", in: ledger).flatMap({ day(String($0.prefix(8)), dayFirst: false) }) {
            file.balance = .init(date: date, amount: amount)
        }
        return file
    }

    // MARK: CSV

    private static func readCSV(
        _ text: String, chosen: BankFileLayout?, kind: FinancialAccountKind, remembered: (String) async throws -> BankFileLayout?
    ) async throws -> BankFile {
        let all: [[String]]
        do { all = try TableCSVImportApprovals.parseCSV(text) } catch let error as TableCSVImportError {
            throw Abort(.unprocessableEntity, reason: error.description)
        }
        let rows = all.map { $0.map { $0.trimmingCharacters(in: .whitespaces) } }.filter { $0.contains { !$0.isEmpty } }
        // The names are on the last line before the first one that holds a date. Some banks put a few lines above them.
        guard let first = rows.firstIndex(where: { $0.count > 1 && $0.contains { looksLikeDay($0) } }) else {
            throw Abort(.unprocessableEntity, reason: "That file has no lines with a date. Choose the CSV, QFX or OFX file your bank gave you.")
        }
        let data = Array(rows[first...])
        let width = data.map(\.count).max() ?? 0
        let header = first > 0 && rows[first - 1].count > 1 ? rows[first - 1] : []

        var file = BankFile()
        file.columns = (0..<width).compactMap { index in
            let name = index < header.count ? header[index] : ""
            let sample = data.lazy.compactMap { index < $0.count && !$0[index].isEmpty ? $0[index] : nil }.first ?? ""
            // A comma at the end of every line makes a column with nothing in it.
            guard !name.isEmpty || !sample.isEmpty else { return nil }
            return .init(index: index, name: name.isEmpty ? "Column \(index + 1)" : name, sample: String(sample.prefix(60)))
        }
        let key = header.isEmpty ? "\(width) columns" : header.map { $0.lowercased() }.joined(separator: "|")
        file.layoutKey = key
        let layout: BankFileLayout
        if let chosen { layout = chosen } else if let known = try await remembered(key) { layout = known } else {
            layout = guess(header: header, data: data, width: width, kind: kind)
        }
        file.layout = layout
        let used = [layout.date, layout.description, layout.amount, layout.moneyOut, layout.moneyIn, layout.direction, layout.balance]
        guard used.allSatisfy({ $0.map { (0..<width).contains($0) } ?? true }) else {
            throw Abort(.unprocessableEntity, reason: "Choose columns that are in the file.")
        }
        guard let dateColumn = layout.date, let descriptionColumn = layout.description,
              layout.amount != nil || layout.moneyOut != nil || layout.moneyIn != nil
        else {
            file.problem = "Choose the columns that hold the date, the description and the amount."
            return file
        }

        func cell(_ row: [String], _ column: Int?) -> String { column.flatMap { $0 < row.count ? row[$0] : nil } ?? "" }
        // A day above 12 in first place means the day comes before the month.
        let dayFirst = data.contains { day(cell($0, dateColumn), dayFirst: false) == nil && day(cell($0, dateColumn), dayFirst: true) != nil }
            && data.allSatisfy { day(cell($0, dateColumn), dayFirst: false) == nil || day(cell($0, dateColumn), dayFirst: true) != nil }
        var balances: [(date: String, amount: Double, balance: Double)] = []
        for (index, row) in data.enumerated() {
            let place = "Line \(first + index + 1)"
            guard let date = day(cell(row, dateColumn), dayFirst: dayFirst) else {
                file.unread.append("\(place): no date.")
                continue
            }
            var value: Double?
            if let column = layout.amount {
                value = amount(cell(row, column))
                if let amount = value, let direction = layout.direction {
                    value = out.contains(cell(row, direction).lowercased()) ? -abs(amount) : abs(amount)
                }
            } else {
                let (gone, came) = (amount(cell(row, layout.moneyOut)) ?? 0, amount(cell(row, layout.moneyIn)) ?? 0)
                value = abs(came) - abs(gone)
            }
            guard var value, value != 0 else {
                file.unread.append("\(place), \(date): no amount.")
                continue
            }
            value = BudgetService.cents(layout.flipsSigns ? -value : value)
            let description = tidy(cell(row, descriptionColumn))
            file.lines.append(.init(
                date: date, description: description.isEmpty ? "No description" : description, amount: value, key: lineKey(date, value, description)
            ))
            if let balance = amount(cell(row, layout.balance)) { balances.append((date, value, balance)) }
        }
        file.balance = latest(balances)
        return file
    }

    /// The balance after the newest line. Files run from either end, so lines of one day are put in order by what adds up.
    private static func latest(_ balances: [(date: String, amount: Double, balance: Double)]) -> BankFileBalance? {
        guard let first = balances.first, let last = balances.last else { return nil }
        let newestFirst: Bool
        if first.date != last.date { newestFirst = first.date > last.date } else if balances.count == 1 { newestFirst = true } else {
            newestFirst = BudgetService.cents(balances[1].balance + first.amount) == BudgetService.cents(first.balance)
        }
        let newest = newestFirst ? first : last
        return .init(date: newest.date, amount: BudgetService.cents(newest.balance))
    }

    private static let out: Set<String> = ["debit", "dr", "withdrawal", "d"]
    private static let into: Set<String> = ["credit", "cr", "deposit", "c"]

    private static func guess(header: [String], data: [[String]], width: Int, kind: FinancialAccountKind) -> BankFileLayout {
        let names = header.map { $0.lowercased() }
        func values(_ column: Int) -> [String] { data.compactMap { column < $0.count && !$0[column].isEmpty ? $0[column] : nil } }
        func named(_ choices: [String], not: [String] = []) -> Int? {
            let fits = { (name: String) in !not.contains { name.contains($0) } }
            for choice in choices { if let index = names.firstIndex(of: choice) { return index } }
            for choice in choices { if let index = names.firstIndex(where: { $0.contains(choice) && fits($0) }) { return index } }
            return nil
        }
        var layout = BankFileLayout()
        layout.date = named(["transaction date", "trans date", "trans. date", "date", "posting date", "posted date"])
        layout.description = named(["description", "payee", "merchant", "name", "memo", "details"], not: ["account"])
        layout.amount = named(["amount", "transaction amount"], not: ["debit", "credit", "balance"])
        layout.balance = named(["balance", "running bal"])
        if layout.amount == nil {
            layout.moneyOut = named(["debit", "withdrawal", "money out", "paid out"], not: ["card", "indicator"])
            layout.moneyIn = named(["credit", "deposit", "money in", "paid in"], not: ["card", "indicator"])
        }
        // With no names to go by, go by what the columns hold.
        if layout.date == nil { layout.date = (0..<width).first { !values($0).isEmpty && values($0).allSatisfy(looksLikeDay) } }
        if layout.amount == nil, layout.moneyOut == nil, layout.moneyIn == nil {
            layout.amount = (0..<width).first { column in
                column != layout.date && !values(column).isEmpty && values(column).allSatisfy { amount($0) != nil && $0.contains(".") }
            }
        }
        if layout.description == nil {
            func letters(_ column: Int) -> Int { values(column).reduce(0) { $0 + $1.filter(\.isLetter).count } }
            layout.description = (0..<width).filter { letters($0) > 0 }.max { letters($0) < letters($1) }
        }
        if let column = layout.amount {
            let amounts = values(column).compactMap(amount)
            if amounts.allSatisfy({ $0 >= 0 }) {
                layout.direction = (0..<width).first { column in
                    let words = Set(values(column).map { $0.lowercased() })
                    return !words.isEmpty && words.isSubset(of: out.union(into))
                }
            }
            // A card's file is mostly purchases, so mostly above zero means they are written that way.
            if kind == .card, layout.direction == nil { layout.flipsSigns = amounts.count { $0 > 0 } > amounts.count { $0 < 0 } }
        }
        return layout
    }

    // MARK: Values

    private static func lineKey(_ date: String, _ amount: Double, _ description: String) -> String {
        "line:\(date)|\(hundredths(amount))|\(description.lowercased())"
    }

    static func hundredths(_ amount: Double) -> Int { Int((amount * 100).rounded()) }

    private static func tidy(_ text: String) -> String {
        String(text.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(200))
    }

    /// An amount such as `-12.50`, `$1,200.00`, `(12.50)` or `12.50-`.
    static func amount(_ text: String) -> Double? {
        var plain = text.replacingOccurrences(of: "\u{2212}", with: "-").filter { !$0.isWhitespace && $0 != "$" && $0 != "+" }
        var sign = 1.0
        if plain.hasPrefix("("), plain.hasSuffix(")") { (sign, plain) = (-1, String(plain.dropFirst().dropLast())) }
        if plain.hasSuffix("-") { (sign, plain) = (-1, String(plain.dropLast())) }
        if plain.hasPrefix("-") { (sign, plain) = (-sign, String(plain.dropFirst())) }
        guard plain.wholeMatch(of: /[0-9]{1,3}(,[0-9]{3})+(\.[0-9]+)?|[0-9]+\.?[0-9]*|\.[0-9]+/) != nil,
              let value = Double(plain.replacingOccurrences(of: ",", with: "")), value <= BudgetService.largestAmount
        else { return nil }
        return BudgetService.cents(sign * value)
    }

    private static func looksLikeDay(_ text: String) -> Bool {
        day(text, dayFirst: false) != nil || day(text, dayFirst: true) != nil
    }

    /// `YYYY-MM-DD` from a date such as `3/9/2031`, `03-09-31`, `2031-03-09` or `20310309`. A time after it is left off.
    static func day(_ text: String, dayFirst: Bool) -> String? {
        let text = text.split(whereSeparator: { $0 == " " || $0 == "T" }).first.map(String.init) ?? ""
        var year = 0, month = 0, day = 0
        if let parts = text.wholeMatch(of: /([0-9]{4})[\-\/.]?([0-9]{1,2})[\-\/.]?([0-9]{1,2})/), text.count >= 8 {
            (year, month, day) = (Int(parts.1)!, Int(parts.2)!, Int(parts.3)!)
        } else if let parts = text.wholeMatch(of: /([0-9]{1,2})[\-\/.]([0-9]{1,2})[\-\/.]([0-9]{4}|[0-9]{2})/) {
            (month, day, year) = (Int(parts.1)!, Int(parts.2)!, Int(parts.3)!)
            if dayFirst { swap(&month, &day) }
            if year < 100 { year += 2000 }
        }
        let written = String(format: "%04d-%02d-%02d", year, month, day)
        return (1970...2100).contains(year) && BudgetService.isCalendarDate(written) ? written : nil
    }
}
