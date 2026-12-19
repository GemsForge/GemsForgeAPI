import Fluent

struct MerchantService: Sendable {
    private let database: any Database
    private let hubID: String?

    /// - Parameter hubID: the signed-in hub; nil only in isolated tests without authentication.
    init(database: any Database, hubID: String? = nil) {
        self.database = database
        self.hubID = hubID
    }

    /// Returns the hub's merchant definitions keyed by their merchant codes.
    func list() async throws -> [Merchant] {
        var query = Merchant.query(on: database)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        return try await query
            .sort(\.$name)
            .all()
    }

    /// Returns the hub's merchant with this code, if there is one.
    func find(code: String) async throws -> Merchant? {
        var query = Merchant.query(on: database).filter(\.$id == code)
        if let hubID { query = query.filter(\.$hubID == hubID) }
        return try await query.first()
    }
}
