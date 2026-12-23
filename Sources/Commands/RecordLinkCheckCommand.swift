import Vapor

/// `swift run GemsForgeAPI record-link-check` (#700).
///
/// Lists every flexible link whose record is missing, by ID only, and changes nothing. It exits
/// with an error when it finds one, so a script can tell. See `docs/Database-Relationship-Integrity.md`.
struct RecordLinkCheckCommand: AsyncCommand {
    struct Signature: CommandSignature {
        init() {}
    }

    let help = "Lists links between records whose record is missing. Reads only."

    func run(using context: CommandContext, signature: Signature) async throws {
        let missing = try await RecordLinkCheck.missingRecords(on: context.application.db)
        guard !missing.isEmpty else {
            context.console.print("Every record link points at a record.")
            return
        }
        for link in missing {
            context.console.warning("Link \(link.linkID): \(link.side.rawValue) record \(link.recordID) is missing from \(link.tableName) (relation \(link.relationID), hub \(link.hubID)).")
        }
        throw RecordLinkCheckError.missingRecords(missing.count)
    }
}

enum RecordLinkCheckError: Error, CustomStringConvertible, Equatable {
    case missingRecords(Int)

    var description: String {
        switch self {
        case .missingRecords(let count): return "\(count) record link end(s) point at a missing record. Nothing was changed."
        }
    }
}
