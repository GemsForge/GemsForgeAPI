import Foundation
import Fluent

/// Maps a retained legacy catalog row for logo-reference backfill. The logo is a file referenced through
/// `FileMetadataID`; the optional legacy `Logo` bytes column is not mapped (#676).
final class ServiceLogoAsset: Model, @unchecked Sendable {
    static let schema = "ServiceLogoAssets"

    @ID(custom: "LogoAssetID")
    var id: Int?

    @OptionalField(key: "HubID")
    var hubID: String?

    @Field(key: "MimeType")
    var mimeType: String

    @OptionalField(key: "FileName")
    var fileName: String?

    @OptionalField(key: "FileSizeBytes")
    var fileSizeBytes: Int?

    @Timestamp(key: "DateCreated", on: .create, format: .legacyCompatible)
    var createdAt: Date?

    @Timestamp(key: "DateUpdated", on: .update, format: .legacyCompatible)
    var updatedAt: Date?

    @OptionalField(key: "LogoKey")
    var logoKey: String?

    /// New local-file reference populated by the legacy logo migration.
    @OptionalField(key: "FileMetadataID")
    var fileMetadataID: String?

    init() {}
}
