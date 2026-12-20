import Fluent
import Vapor

/// The fields accepted when creating or replacing an expense transaction.
struct ExpenseTransactionRequest: Content {
    let id: String?
    let receiptID: String?
    let item: String
    let firstReceiptItem: Bool
    let categoryID: Int
    let subcategoryID: Int?
    let merchantCode: String?
    let transactionDate: String?
    let quantity: Double
    let regularPrice: Double?
    let paidPrice: Double?
    let total: Double?
    let discount: Double?
    let notes: String?
    let image: String?
}

/// Strict create payload; database managed fields are absent.
struct ExpenseTransactionCreateRequest: Content {
    let value: ExpenseTransactionRequest

    init(from decoder: Decoder) throws {
        try CreateContractValidation.rejectUnknownFields(in: decoder, allowed: [
            "id", "receiptID", "item", "firstReceiptItem", "categoryID", "subcategoryID",
            "merchantCode", "transactionDate", "quantity", "regularPrice", "paidPrice",
            "total", "discount", "notes", "image"
        ])
        value = try ExpenseTransactionRequest(from: decoder)
    }
}

struct ExpenseTransactionPatchRequest: Content {
    let item: String?
    let firstReceiptItem: Bool?
    let categoryID: Int?
    let subcategoryID: Int??
    let merchantCode: String??
    let quantity: Double?
    let regularPrice: Double?
    let total: Double?
    let notes: String?
    let image: String?

    enum CodingKeys: String, CodingKey {
        case item
        case firstReceiptItem
        case categoryID
        case subcategoryID
        case merchantCode
        case quantity
        case regularPrice
        case total
        case notes
        case image
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        item = try container.decodeIfPresent(String.self, forKey: .item)
        firstReceiptItem = try container.decodeIfPresent(Bool.self, forKey: .firstReceiptItem)
        categoryID = try container.decodeIfPresent(Int.self, forKey: .categoryID)
        subcategoryID = container.contains(.subcategoryID)
            ? .some(try container.decodeIfPresent(Int.self, forKey: .subcategoryID))
            : nil
        merchantCode = container.contains(.merchantCode)
            ? .some(try container.decodeIfPresent(String.self, forKey: .merchantCode))
            : nil
        quantity = try container.decodeIfPresent(Double.self, forKey: .quantity)
        regularPrice = try container.decodeIfPresent(Double.self, forKey: .regularPrice)
        total = try container.decodeIfPresent(Double.self, forKey: .total)
        notes = try container.decodeIfPresent(String.self, forKey: .notes)
        image = try container.decodeIfPresent(String.self, forKey: .image)
    }
}

private func validate(_ input: ExpenseTransactionRequest, requiresID: Bool = false) throws {
    guard !input.item.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        throw Abort(.badRequest, reason: "Transaction item is required.")
    }

    guard input.categoryID > 0 else {
        throw Abort(.badRequest, reason: "CategoryID must be greater than zero.")
    }

    guard input.quantity > 0 else {
        throw Abort(.badRequest, reason: "Quantity must be greater than zero.")
    }

    let prices = [input.regularPrice, input.paidPrice, input.total, input.discount]
    guard prices.compactMap({ $0 }).allSatisfy({ $0 >= 0 }) else {
        throw Abort(.badRequest, reason: "Transaction prices and discounts cannot be negative.")
    }

    if requiresID {
        guard let id = input.id?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else {
            throw Abort(.badRequest, reason: "TransactionID is required when creating a transaction.")
        }
    }

    if let image = input.image?.trimmingCharacters(in: .whitespacesAndNewlines), image.isEmpty {
        throw Abort(.badRequest, reason: "Image must be a valid FileMetadataID when provided.")
    }
}

private func validateCategoryReferences(_ input: ExpenseTransactionRequest, database: any Database, hubID: String?) async throws {
    guard try await ExpenseCategoryService(database: database, hubID: hubID).find(id: input.categoryID) != nil else {
        throw Abort(.unprocessableEntity, reason: "categoryID must reference an existing expense category.")
    }

    if let subcategoryID = input.subcategoryID {
        guard let subcategory = try await ExpenseSubcategoryService(database: database, hubID: hubID).find(id: subcategoryID) else {
            throw Abort(.unprocessableEntity, reason: "subcategoryID must reference an existing expense subcategory.")
        }
        guard subcategory.categoryID == input.categoryID else {
            throw Abort(.unprocessableEntity, reason: "subcategoryID must belong to categoryID.")
        }
    }
}

private func makeTransaction(from input: ExpenseTransactionRequest, id: String?) -> ExpenseTransaction {
    ExpenseTransaction(
        id: id,
        receiptID: input.receiptID,
        item: input.item,
        firstReceiptItem: input.firstReceiptItem,
        categoryID: input.categoryID,
        subcategoryID: input.subcategoryID,
        merchantCode: input.merchantCode,
        transactionDate: input.transactionDate,
        quantity: input.quantity,
        regularPrice: input.regularPrice,
        paidPrice: input.paidPrice,
        total: input.total,
        discount: input.discount,
        notes: input.notes,
        image: input.image?.trimmingCharacters(in: .whitespacesAndNewlines)
    )
}

/// Registers CRUD endpoints for the existing Transactions table.
func registerExpenseTransactionRoutes(_ app: Application) {
    let transactions = app.grouped("transactions")

    transactions.get { request async throws -> [ExpenseTransaction] in
        // List documented expenses without loading image data or future related records.
        try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).list()
    }

    transactions.post { request async throws -> ExpenseTransaction in
        let input = try request.content.decode(ExpenseTransactionCreateRequest.self).value
        try validate(input, requiresID: true)

        let id = input.id!.trimmingCharacters(in: .whitespacesAndNewlines)
        let service = ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID)
        if try await service.find(id: id) != nil {
            throw Abort(.conflict, reason: "A transaction with this ID already exists.")
        }

        try await validateCategoryReferences(input, database: request.db, hubID: request.authenticatedHubID)
        if let merchantCode = input.merchantCode,
           try await MerchantService(database: request.db, hubID: request.authenticatedHubID).find(code: merchantCode) == nil {
            throw Abort(.unprocessableEntity, reason: "merchantCode must reference an existing merchant in this Hub.")
        }

        let transaction = makeTransaction(from: input, id: id)
        _ = try await AttachmentReferenceService(database: request.db, hubID: request.authenticatedHubID).attach(metadataID: transaction.image, ownerType: "ExpenseTransaction", ownerID: id)
        try await service.save(transaction)
        return transaction
    }

    transactions.get(":id") { request async throws -> ExpenseTransaction in
        let (_, transaction) = try await requireRouteRecord(request.parameters.get("id")) {
            try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).find(id: $0)
        }

        // Return one documented expense by its stable TransactionID.
        return transaction
    }

    transactions.patch(":id") { request async throws -> ExpenseTransaction in
        let (id, transaction) = try await requireRouteRecord(request.parameters.get("id")) {
            try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).find(id: $0)
        }
        try PropertyPatchValidation.requireKnownJSONProperties(
            request,
            allowed: ["item", "firstReceiptItem", "categoryID", "subcategoryID", "merchantCode", "quantity", "regularPrice", "total", "notes", "image"],
            requireNonEmpty: true,
            emptyReason: "At least one editable field is required."
        )
        let patchValues = try request.content.decode([String: PatchJSONValue].self)
        let input = try request.content.decode(ExpenseTransactionPatchRequest.self)
        let item = input.item ?? transaction.item
        guard !item.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw Abort(.unprocessableEntity, reason: "Transaction item cannot be empty.") }
        let categoryID = input.categoryID ?? transaction.categoryID
        guard categoryID > 0 else { throw Abort(.unprocessableEntity, reason: "CategoryID must be greater than zero.") }
        guard try await ExpenseCategoryService(database: request.db, hubID: request.authenticatedHubID).find(id: categoryID) != nil else {
            throw Abort(.unprocessableEntity, reason: "categoryID must reference an existing expense category in this Hub.")
        }
        let subcategoryID = input.subcategoryID ?? transaction.subcategoryID
        if let subcategoryID {
            guard let subcategory = try await ExpenseSubcategoryService(database: request.db, hubID: request.authenticatedHubID).find(id: subcategoryID),
                  subcategory.categoryID == categoryID
            else { throw Abort(.unprocessableEntity, reason: "subcategoryID must belong to categoryID.") }
        }
        let merchantCode = input.merchantCode ?? transaction.merchantCode
        // Only a merchant the request sets is checked, so edits to other fields keep working (#676).
        if case .some(.some(let merchantCode)) = input.merchantCode {
            guard try await MerchantService(database: request.db, hubID: request.authenticatedHubID).find(code: merchantCode) != nil else {
                throw Abort(.unprocessableEntity, reason: "merchantCode must reference an existing merchant in this Hub.")
            }
        }
        let quantity = input.quantity ?? transaction.quantity
        guard quantity > 0 else { throw Abort(.unprocessableEntity, reason: "Quantity must be greater than zero.") }
        let total = input.total ?? transaction.total
        if let total, total < 0 { throw Abort(.unprocessableEntity, reason: "Transaction total cannot be negative.") }
        let image = input.image ?? transaction.image
        try await AttachmentReferenceService(database: request.db, hubID: request.authenticatedHubID).replace(oldMetadataID: transaction.image, newMetadataID: image, ownerType: "ExpenseTransaction", ownerID: id)
        transaction.item = item
        if let firstReceiptItem = input.firstReceiptItem { transaction.firstReceiptItem = firstReceiptItem }
        transaction.categoryID = categoryID
        transaction.subcategoryID = subcategoryID
        transaction.merchantCode = merchantCode
        transaction.quantity = quantity
        transaction.regularPrice = input.regularPrice ?? transaction.regularPrice
        transaction.total = total
        if patchValues["notes"] != nil { transaction.notes = try patchValues["notes"]?.string() }
        transaction.image = image
        transaction.updatedAt = RecordTimestamp.now()
        try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).save(transaction)
        return transaction
    }

    transactions.put(":id") { request async throws -> ExpenseTransaction in
        let (id, transaction) = try await requireRouteRecord(request.parameters.get("id")) {
            try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).find(id: $0)
        }

        let input = try request.content.decode(ExpenseTransactionRequest.self)
        try validate(input)
        try await validateCategoryReferences(input, database: request.db, hubID: request.authenticatedHubID)
        let replacement = makeTransaction(from: input, id: id)
        try await AttachmentReferenceService(database: request.db, hubID: request.authenticatedHubID).replace(oldMetadataID: transaction.image, newMetadataID: replacement.image, ownerType: "ExpenseTransaction", ownerID: id)
        transaction.receiptID = replacement.receiptID
        transaction.item = replacement.item
        transaction.firstReceiptItem = replacement.firstReceiptItem
        transaction.categoryID = replacement.categoryID
        transaction.subcategoryID = replacement.subcategoryID
        transaction.merchantCode = replacement.merchantCode
        transaction.transactionDate = replacement.transactionDate
        transaction.quantity = replacement.quantity
        transaction.regularPrice = replacement.regularPrice
        transaction.paidPrice = replacement.paidPrice
        transaction.total = replacement.total
        transaction.discount = replacement.discount
        transaction.notes = replacement.notes
        transaction.image = replacement.image
        try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).save(transaction)
        return transaction
    }

    transactions.get(":id", "image") { request async throws -> FileMetadata in
        let (_, transaction) = try await requireRouteRecord(request.parameters.get("id")) {
            try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).find(id: $0)
        }

        guard let imageID = transaction.image,
              let metadata = try await FileMetadataService(database: request.db, hubID: request.authenticatedHubID).find(id: imageID)
        else {
            throw Abort(.notFound)
        }

        // FileMetadata exposes only a portable relative path, never raw image bytes.
        return metadata
    }

    transactions.delete(":id") { request async throws -> HTTPStatus in
        let (id, _) = try await requireRouteRecord(request.parameters.get("id")) {
            try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).find(id: $0)
        }

        try await ExpenseTransactionService(database: request.db, hubID: request.authenticatedHubID).delete(id: id)
        return .noContent
    }
}
