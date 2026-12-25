import Foundation
import Vapor

/// Serves only the generated, packaged UI. API routes remain at the root.
/// `assets/` holds hashed bundles, cached for good. `gem-life/` holds the avatar and room files,
/// whose names stay the same when their content changes, so browsers revalidate them.
/// `avatarDirectory` is an optional local folder with the owner's own avatar (#763). Its files replace
/// the bundled placeholder's under `gem-life/avatar/`, so a personal model never enters Git or the build.
func registerGemLifeAssetRoutes(
    _ app: Application,
    directory: String? = Environment.get("GEM_LIFE_ASSETS_DIRECTORY"),
    avatarDirectory: String? = Environment.get("GEM_LIFE_AVATAR_DIRECTORY")
) {
    let root = directory.map { URL(fileURLWithPath: $0, isDirectory: true).resolvingSymlinksInPath().standardizedFileURL }
    let handler: @Sendable (Request) async throws -> Response = { request in
        guard let root, FileManager.default.fileExists(atPath: root.appendingPathComponent("index.html").path) else {
            return Response(status: .serviceUnavailable, headers: ["Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store"], body: .init(string: "Gem Life assets are unavailable. Run node Scripts/build-gem-life.mjs, then restart the production launcher."))
        }
        let parts = request.parameters.getCatchall();
        guard !parts.contains(where: { $0 == ".." || $0 == "." || $0.contains("\\") || $0.contains("\0") }) else { throw Abort(.notFound) }
        let relative = parts.joined(separator: "/")
        let requested = root.appendingPathComponent(relative).resolvingSymlinksInPath().standardizedFileURL
        guard requested.path == root.path || requested.path.hasPrefix(root.path + "/") else { throw Abort(.notFound) }
        let isAsset = relative.hasPrefix("assets/")
        let isGemLifeFile = relative.hasPrefix("gem-life/")
        let file: URL
        if parts.count == 3, parts[0] == "gem-life", parts[1] == "avatar",
           let localFile = localAvatarFile(parts[2], in: avatarDirectory) {
            file = localFile
        } else if isAsset || isGemLifeFile {
            file = requested
        } else if relative.isEmpty || relative == "index.html" || request.headers.first(name: .accept)?.contains("text/html") == true {
            // Two apps share the build (#675): the avatar app has its own page, the Console has the rest.
            file = root.appendingPathComponent(parts.first == "avatar" ? "avatar/index.html" : "index.html")
        } else { throw Abort(.notFound) }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue else { throw Abort(.notFound) }
        let response = try await request.fileio.asyncStreamFile(at: file.path)
        response.headers.replaceOrAdd(name: .cacheControl, value: isAsset ? "public, max-age=31536000, immutable" : "no-cache")
        // Vapor has no type for GLB, and nosniff would leave the browser without one.
        if file.pathExtension == "glb" {
            response.headers.replaceOrAdd(name: .contentType, value: "model/gltf-binary")
        }
        response.headers.replaceOrAdd(name: "X-Content-Type-Options", value: "nosniff")
        response.headers.replaceOrAdd(name: "Content-Security-Policy", value: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob:; font-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
        return response
    }
    app.get("app", use: handler)
    app.get("app", .catchall, use: handler)
}

/// Finds an avatar file (`avatar.json`, a GLB or a still) directly inside the owner's local folder (#763).
/// Returns nil for anything else, so the caller falls back to the bundled placeholder.
/// Keep the file types in step with `localAvatarFile` in Console/vite/localAvatar.ts.
func localAvatarFile(_ name: String, in directory: String?) -> URL? {
    guard let path = directory?.trimmingCharacters(in: .whitespacesAndNewlines), !path.isEmpty,
          !name.isEmpty, !name.hasPrefix("."), !name.contains("/"), !name.contains("\\"), !name.contains("\0") else { return nil }
    let root = URL(fileURLWithPath: NSString(string: path).expandingTildeInPath, isDirectory: true)
        .resolvingSymlinksInPath().standardizedFileURL
    let file = root.appendingPathComponent(name).resolvingSymlinksInPath().standardizedFileURL
    var isDirectory: ObjCBool = false
    // A visible alias must not expose a hidden file or a different file type.
    guard file.deletingLastPathComponent().path == root.path, !file.lastPathComponent.hasPrefix("."),
          file.pathExtension.lowercased() == URL(fileURLWithPath: name).pathExtension.lowercased(),
          ["json", "glb", "png", "jpg", "jpeg", "webp"].contains(file.pathExtension.lowercased()),
          FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue else { return nil }
    return file
}
