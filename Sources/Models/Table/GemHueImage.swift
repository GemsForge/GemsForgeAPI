import Foundation
import Fluent

/// The image associated with one Gem Hue.
///
/// The image itself is a file referenced through `FileMetadataID` (#676). Older rows may still have
/// their bytes in the optional `Image` column until the operator retires it; the model doesn't map that
/// column, so it works before and after retirement (`LegacyImageBlobReader` reads it). The model is
/// intentionally not `Content`; API responses use a purpose-built DTO or the image route.
final class GemHueImage: Model, @unchecked Sendable {
    // Matches the existing image table name in GemLife_DB_rebuild.sqlite.
    static let schema = "GemHueImages"

    @ID(custom: "ImageID")
    var id: Int?

    @OptionalField(key: "HubID")
    var hubID: String?

    @Parent(key: "HueID")
    var hue: GemHue

    @Field(key: "MimeType")
    var mimeType: String

    @OptionalField(key: "FileName")
    var fileName: String?

    @OptionalField(key: "FileSizeBytes")
    var fileSizeBytes: Int?

    /// New local-file reference populated by the legacy image migration.
    @OptionalField(key: "FileMetadataID")
    var fileMetadataID: String?

    @Timestamp(key: "DateCreated", on: .create, format: .legacyCompatible)
    var createdAt: Date?

    @Timestamp(key: "DateUpdated", on: .update, format: .legacyCompatible)
    var updatedAt: Date?

    init() {}
}
