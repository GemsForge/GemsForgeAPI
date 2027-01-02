import Foundation
import Vapor

/// The few Plaid calls Gem Life makes (#851). Nothing here is logged: requests hold keys and answers hold tokens.
struct PlaidClient: Sendable {
    /// Plaid said no. Only its code is kept, never its text or the request.
    struct Failure: Error, Equatable {
        let code: String

        /// The owner can fix these by approving the same login again.
        var needsApproval: Bool {
            [
                "ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "PENDING_DISCONNECT", "INVALID_CREDENTIALS", "INVALID_MFA", "ITEM_LOCKED",
                "INVALID_UPDATED_USERNAME", "USER_SETUP_REQUIRED", "INSUFFICIENT_CREDENTIALS", "ACCESS_NOT_GRANTED", "NO_ACCOUNTS",
            ].contains(code)
        }

        var reason: String {
            switch code {
            case _ where needsApproval: "The bank wants you to approve again."
            case "INVALID_API_KEYS", "INVALID_SECRET", "INVALID_CLIENT_ID": "Plaid didn't accept your keys. Save them again."
            case "INVALID_ACCESS_TOKEN", "ITEM_NOT_FOUND", "USER_PERMISSION_REVOKED", "INSTITUTION_NO_LONGER_SUPPORTED":
                "The bank ended this link (\(code)). Unlink it, then link the bank again."
            case "INSTITUTION_DOWN", "INSTITUTION_NOT_RESPONDING", "INSTITUTION_NOT_AVAILABLE": "The bank isn't answering Plaid right now."
            case Self.noAnswer: "Plaid didn't answer. Check your internet connection."
            default: "Plaid couldn't do this (\(code))."
            }
        }

        static let noAnswer = "NO_ANSWER"
    }

    private struct Problem: Decodable { let error_code: String }

    let client: any Client
    let address: String
    let clientID: String
    let secret: String

    private func call<Input: Encodable, Output: Decodable>(_ path: String, _ input: Input, as type: Output.Type = Output.self) async throws -> Output {
        var request = ClientRequest(method: .POST, url: URI(string: address + path))
        request.headers.contentType = .json
        request.headers.replaceOrAdd(name: "PLAID-CLIENT-ID", value: clientID)
        request.headers.replaceOrAdd(name: "PLAID-SECRET", value: secret)
        request.headers.replaceOrAdd(name: "Plaid-Version", value: "2020-09-14")
        request.body = ByteBuffer(data: try JSONEncoder().encode(input))
        request.timeout = .seconds(60)
        let response: ClientResponse
        do { response = try await client.send(request) } catch { throw Failure(code: Failure.noAnswer) }
        let data = response.body.map { Data(buffer: $0) } ?? Data()
        guard response.status == .ok else {
            let code = (try? JSONDecoder().decode(Problem.self, from: data))?.error_code ?? "HTTP_\(response.status.code)"
            throw Failure(code: String(code.prefix(60)))
        }
        do { return try JSONDecoder().decode(Output.self, from: data) } catch { throw Failure(code: "UNREADABLE_ANSWER") }
    }

    // MARK: Plaid's own page

    struct Page: Decodable { let link_token: String; let hosted_link_url: String }

    /// A page on Plaid's site. `accessToken` approves a login again, which doesn't use up another one.
    func makePage(accessToken: String?) async throws -> Page {
        struct User: Encodable { let client_user_id = "gem-life-owner" }
        struct Transactions: Encodable { let days_requested = 730 }
        struct Hosted: Encodable { let url_lifetime_seconds = 1800 }
        struct Input: Encodable {
            let client_name = "Gem Life"
            let language = "en"
            let country_codes = ["US"]
            let user = User()
            let hosted_link = Hosted()
            let products: [String]?
            let transactions: Transactions?
            let access_token: String?
        }
        let page: Page = try await call("/link/token/create", Input(
            products: accessToken == nil ? ["transactions"] : nil, transactions: accessToken == nil ? Transactions() : nil, access_token: accessToken
        ))
        guard page.hosted_link_url.hasPrefix("https://") || address.hasPrefix("http://127.0.0.1:") else { throw Failure(code: "UNREADABLE_ANSWER") }
        return page
    }

    struct PageResult: Decodable {
        struct Session: Decodable {
            struct Results: Decodable {
                struct Added: Decodable { let public_token: String }
                let item_add_results: [Added]?
            }
            let finished_at: String?
            let results: Results?
        }
        let link_sessions: [Session]?
    }

    func pageResult(_ token: String) async throws -> PageResult {
        try await call("/link/token/get", ["link_token": token])
    }

    struct Login: Decodable { let access_token: String; let item_id: String }

    func exchange(_ publicToken: String) async throws -> Login {
        try await call("/item/public_token/exchange", ["public_token": publicToken])
    }

    // MARK: One login

    struct Item: Decodable {
        let institution_name: String?
        let consent_expiration_time: String?
        struct Problem: Decodable { let error_code: String? }
        let error: Problem?
    }

    func item(_ token: String) async throws -> Item {
        struct Output: Decodable { let item: Item }
        return try await call("/item/get", ["access_token": token], as: Output.self).item
    }

    func removeItem(_ token: String) async throws {
        struct Output: Decodable {}
        _ = try await call("/item/remove", ["access_token": token], as: Output.self)
    }

    struct Account: Decodable {
        struct Balances: Decodable { let current: Double?; let iso_currency_code: String? }
        let account_id: String
        let name: String
        let mask: String?
        let type: String
        let balances: Balances
    }

    func accounts(_ token: String) async throws -> [Account] {
        struct Output: Decodable { let accounts: [Account] }
        return try await call("/accounts/get", ["access_token": token], as: Output.self).accounts
    }

    struct Line: Decodable, Sendable {
        let transaction_id: String
        let account_id: String
        /// Above zero is money out.
        let amount: Double
        let date: String
        let name: String?
        let original_description: String?
        let pending: Bool
        let pending_transaction_id: String?
        let iso_currency_code: String?
    }

    /// Everything that changed since a cursor.
    struct Changes: Sendable {
        /// Added and changed lines, in the order the bank made them.
        var lines: [Line] = []
        var removed: [String] = []
        var cursor: String?
        /// Plaid has fetched all of the history it was asked for.
        var hasHistory = false
    }

    func changes(_ token: String, since cursor: String?) async throws -> Changes {
        struct Options: Encodable { let include_original_description = true }
        struct Input: Encodable { let access_token: String; let cursor: String?; let count = 500; let options = Options() }
        struct Removed: Decodable { let transaction_id: String }
        struct Output: Decodable {
            let added: [Line]
            let modified: [Line]
            let removed: [Removed]
            let next_cursor: String
            let has_more: Bool
            let transactions_update_status: String?
        }
        var attempt = 1
        while true {
            do {
                var changes = Changes(cursor: cursor)
                var hasMore = true
                while hasMore {
                    let page: Output = try await call("/transactions/sync", Input(access_token: token, cursor: changes.cursor))
                    changes.lines += page.added + page.modified
                    changes.removed += page.removed.map(\.transaction_id)
                    changes.cursor = page.next_cursor.isEmpty ? changes.cursor : page.next_cursor
                    changes.hasHistory = page.transactions_update_status == "HISTORICAL_UPDATE_COMPLETE"
                    hasMore = page.has_more
                }
                return changes
            } catch let failure as Failure where failure.code == "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 3 {
                // The bank changed something between two pages, so Plaid asks to begin again.
                attempt += 1
            }
        }
    }
}
