import Vapor

/// Importing a bank's file into an account (#850). See `docs/Bank-Imports.md`.

/// Which column of a CSV file holds what, by position from zero. An amount is one column, or one for money
/// out and one for money in.
struct BankFileLayout: Content, Sendable, Equatable {
    var date: Int? = nil
    var description: Int? = nil
    var amount: Int? = nil
    var moneyOut: Int? = nil
    var moneyIn: Int? = nil
    /// A column that says debit or credit beside an amount without a sign.
    var direction: Int? = nil
    var balance: Int? = nil
    /// Money out is written above zero, as some card companies do.
    var flipsSigns: Bool = false
}

/// A file to read. The server keeps its name and its lines once they are confirmed, never the file.
struct BankFileRequest: Content, Sendable {
    let accountID: Int
    let fileName: String
    let text: String
    /// Columns chosen by hand. Without it, the ones used last time for the same columns, or a guess.
    var layout: BankFileLayout? = nil
    /// Which account in the file, when it holds more than one.
    var statement: Int? = nil
}

struct BankFileColumn: Content, Sendable, Equatable {
    let index: Int
    let name: String
    /// The first value in it, to recognize it by.
    let sample: String
}

/// One of the accounts a QFX or OFX file holds.
struct BankFileStatement: Content, Sendable, Equatable {
    let index: Int
    /// The kind and the last four digits, never the whole number.
    let name: String
    let lines: Int
}

enum BankLineStatus: String, Codable, Sendable {
    case new = "New"
    /// This line came in with an earlier file.
    case imported = "Imported"
    /// An entry that may be the same one.
    case possible = "Possible"
}

/// An entry that may be the same as a line in the file.
struct BankLineMatch: Content, Sendable, Equatable {
    let transactionID: String
    let item: String
    let date: String
    let amount: Double
    let category: String?
    /// The account it is in, when that is another one: the other side of a transfer.
    let otherAccount: String?
}

struct BankLineResponse: Content, Sendable, Equatable {
    /// Its place in the file, from zero.
    let line: Int
    let date: String
    let description: String
    /// Below zero is money out of the account.
    let amount: Double
    let status: BankLineStatus
    var match: BankLineMatch? = nil
    /// The same for lines that read alike, so one category can be chosen for all of them.
    let group: String
    var categoryID: Int? = nil
    var serviceID: Int? = nil
    /// Reads like money moved between accounts or a card payment.
    var looksLikeTransfer: Bool = false
}

/// The account's balance that the file ends with.
struct BankFileBalance: Content, Sendable, Equatable {
    let date: String
    let amount: Double
}

struct BankFilePreview: Content, Sendable {
    /// `CSV` or `OFX`, which QFX files are too.
    let format: String
    var columns: [BankFileColumn] = []
    var layout: BankFileLayout? = nil
    var statements: [BankFileStatement] = []
    /// What to choose before the lines can be read.
    var problem: String? = nil
    var lines: [BankLineResponse] = []
    /// Lines that were left out, and why.
    var unread: [String] = []
    var balance: BankFileBalance? = nil
    /// Send it back to confirm. It changes when the entries this preview compared with change.
    var key: String = ""
}

enum BankLineAction: String, Codable, Sendable {
    /// Saves a new entry.
    case add = "Add"
    /// It is the entry it was matched with, so nothing is added.
    case same = "Same"
    /// Leaves it out. The next file that holds it offers it again.
    case skip = "Skip"
}

struct BankLineDecision: Content, Sendable {
    let line: Int
    let action: BankLineAction
    var categoryID: Int? = nil
}

struct BankImportRequest: Content, Sendable {
    let file: BankFileRequest
    let key: String
    /// One for every line that isn't already imported.
    let decisions: [BankLineDecision]
    /// The balance to save on the file's date. Without it, the account's balances stay as they are.
    var balance: Double? = nil
}

struct BankImportResponse: Content, Sendable, Equatable {
    let importID: Int
    let accountID: Int
    let account: String
    let fileName: String
    /// `YYYY-MM-DD`.
    let importedOn: String
    let added: Int
    let matched: Int
    /// The first and last day of its lines.
    let from: String
    let to: String
    /// The day of the balance it saved, if it did.
    let balanceDate: String?
}
