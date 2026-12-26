import Vapor

struct LocalImageUploadForm: Content {
    let file: File
    let fileKind: String?
    let ownerType: String?
    let ownerID: String?
    /// Where the Mac app's own picker found the file. A browser never knows it.
    var sourcePath: String? = nil
}

/// Registers the local image upload workflow. Files are written to the
/// configured asset directory and represented in SQLite by FileMetadata.
func registerLocalImageUploadRoutes(
    _ app: Application,
    configuration: LocalImageUploadConfiguration
) {
    app.on(.POST, "file-uploads", body: .collect(maxSize: ByteCount(value: configuration.maxBytes + 64 * 1024))) { request async throws -> FileMetadata in
        let form = try request.content.decode(LocalImageUploadForm.self)
        let metadata = try await LocalImageUploadService(
            configuration: configuration,
            database: request.db,
            hubID: request.authenticatedHubID
        ).upload(
            file: form.file,
            fileKind: form.fileKind ?? "image",
            ownerType: form.ownerType,
            ownerID: form.ownerID,
            fileIO: request.fileio
        )
        await noteOriginal(of: metadata, at: form.sourcePath, request: request)
        return metadata
    }
}

/// Saves where the uploaded file's original is (#708). Only the operator's word is taken for a path on the
/// Mac, and the upload stands whatever comes of this.
private func noteOriginal(of metadata: FileMetadata, at path: String?, request: Request) async {
    guard let path, request.isOperator, let hubID = request.authenticatedHubID, let id = metadata.id,
          let location = try? FileSourceLocation(path), location.kind == .mac
    else { return }
    let service = FileSourceService(database: request.db, hubID: hubID)
    do {
        try await service.save(location, for: id, lastSeenAt: Date())
        // Keeps the bookmark that lets a later check follow the file.
        _ = try await service.check(id)
    } catch {
        request.logger.warning("An uploaded file's original could not be saved or checked.")
    }
}
