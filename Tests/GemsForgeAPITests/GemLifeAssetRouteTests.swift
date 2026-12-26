import Foundation
import XCTest
import VaporTesting
@testable import GemsForgeAPI

final class GemLifeAssetRouteTests: XCTestCase {
    func testMissingBundleHasActionableFallback() async throws {
        try await withApp(configure: { app in registerGemLifeAssetRoutes(app, directory: nil) }) { app in
            try await app.test(.GET, "app/") { response in
                XCTAssertEqual(response.status, .serviceUnavailable)
                XCTAssertTrue(response.body.string.contains("build-gem-life.mjs"))
                XCTAssertEqual(response.headers.first(name: "Cache-Control"), "no-store")
            }
        }
    }

    func testHTMLRoutesAssetsAndTraversal() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("gemlife-assets-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory.appendingPathComponent("assets"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try Data("<html>Gem Life</html>".utf8).write(to: directory.appendingPathComponent("index.html"))
        try FileManager.default.createDirectory(at: directory.appendingPathComponent("avatar"), withIntermediateDirectories: true)
        try Data("<html>Avatar app</html>".utf8).write(to: directory.appendingPathComponent("avatar/index.html"))
        try Data("console.log('bundle')".utf8).write(to: directory.appendingPathComponent("assets/index-test.js"))
        try FileManager.default.createDirectory(at: directory.appendingPathComponent("gem-life/avatar"), withIntermediateDirectories: true)
        try Data("{\"id\":\"sample-gem\"}".utf8).write(to: directory.appendingPathComponent("gem-life/avatar/avatar.json"))
        try Data("glTF".utf8).write(to: directory.appendingPathComponent("gem-life/avatar/sample.glb"))
        let outside = FileManager.default.temporaryDirectory.appendingPathComponent("gemlife-outside-\(UUID().uuidString).js")
        try Data("not a packaged asset".utf8).write(to: outside)
        defer { try? FileManager.default.removeItem(at: outside) }
        try FileManager.default.createSymbolicLink(at: directory.appendingPathComponent("assets/escape.js"), withDestinationURL: outside)
        try FileManager.default.createSymbolicLink(at: directory.appendingPathComponent("gem-life/escape.json"), withDestinationURL: outside)
        try await withApp(configure: { app in registerGemLifeAssetRoutes(app, directory: directory.path) }) { app in
            try await app.test(.GET, "app/education", beforeRequest: { request in request.headers.replaceOrAdd(name: "Accept", value: "text/html") }) { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertTrue(response.body.string.contains("Gem Life"))
                XCTAssertEqual(response.headers.first(name: "Cache-Control"), "no-cache")
                let policy = try XCTUnwrap(response.headers.first(name: "Content-Security-Policy"))
                XCTAssertTrue(policy.contains("connect-src 'self'"))
                XCTAssertFalse(policy.contains("*"))
            }
            for path in ["app/avatar", "app/avatar/", "app/avatar/my-space", "app/avatar/index.html"] {
                try await app.test(.GET, path, beforeRequest: { request in request.headers.replaceOrAdd(name: "Accept", value: "text/html") }) { response in
                    XCTAssertEqual(response.status, .ok)
                    XCTAssertTrue(response.body.string.contains("Avatar app"), path)
                    XCTAssertEqual(response.headers.first(name: "Cache-Control"), "no-cache")
                }
            }
            try await app.test(.GET, "app/avatar/missing.js") { response in XCTAssertEqual(response.status, .notFound) }
            try await app.test(.GET, "app/assets/index-test.js") { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(response.headers.first(name: "Cache-Control"), "public, max-age=31536000, immutable")
                XCTAssertEqual(response.headers.first(name: "X-Content-Type-Options"), "nosniff")
            }
            try await app.test(.GET, "app/gem-life/avatar/avatar.json") { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertTrue(response.body.string.contains("sample-gem"))
                XCTAssertEqual(response.headers.first(name: "Cache-Control"), "no-cache")
                XCTAssertEqual(response.headers.first(name: "X-Content-Type-Options"), "nosniff")
            }
            try await app.test(.GET, "app/gem-life/avatar/sample.glb") { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(response.headers.first(name: "Content-Type"), "model/gltf-binary")
            }
            for path in ["app/gem-life/missing.glb", "app/gem-life/avatar", "app/gem-life/%2e%2e/%2e%2e/private.txt", "app/gem-life/escape.json", "app/assets/missing.js", "app/assets/%2e%2e/%2e%2e/private.txt", "app/assets/escape.js", "app/private.txt"] {
                try await app.test(.GET, path) { response in XCTAssertEqual(response.status, .notFound) }
            }
        }
    }

    func testLocalAvatarFolderReplacesThePlaceholder() async throws {
        let parent = FileManager.default.temporaryDirectory.appendingPathComponent("gemlife-local-avatar-\(UUID().uuidString)")
        let bundle = parent.appendingPathComponent("bundle")
        let local = parent.appendingPathComponent("local")
        try FileManager.default.createDirectory(at: bundle.appendingPathComponent("gem-life/avatar"), withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: local, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: parent) }
        try Data("<html>Gem Life</html>".utf8).write(to: bundle.appendingPathComponent("index.html"))
        try Data("placeholder".utf8).write(to: bundle.appendingPathComponent("gem-life/avatar/avatar.json"))
        try Data("placeholder".utf8).write(to: bundle.appendingPathComponent("gem-life/avatar/cardigan.png"))
        try Data("local".utf8).write(to: local.appendingPathComponent("avatar.json"))
        try Data("local".utf8).write(to: local.appendingPathComponent("sample.glb"))
        try Data("private".utf8).write(to: local.appendingPathComponent("notes.txt"))
        try Data("private".utf8).write(to: local.appendingPathComponent(".hidden.json"))
        try Data("private".utf8).write(to: parent.appendingPathComponent("outside.json"))
        try FileManager.default.createSymbolicLink(at: local.appendingPathComponent("escape.json"), withDestinationURL: parent.appendingPathComponent("outside.json"))
        try FileManager.default.createSymbolicLink(at: local.appendingPathComponent("hidden-alias.json"), withDestinationURL: local.appendingPathComponent(".hidden.json"))
        try FileManager.default.createSymbolicLink(at: local.appendingPathComponent("typed-alias.json"), withDestinationURL: local.appendingPathComponent("notes.txt"))
        try FileManager.default.createSymbolicLink(at: local.appendingPathComponent("typed-alias.txt"), withDestinationURL: local.appendingPathComponent("avatar.json"))

        try await withApp(configure: { app in registerGemLifeAssetRoutes(app, directory: bundle.path, avatarDirectory: local.path) }) { app in
            try await app.test(.GET, "app/gem-life/avatar/avatar.json") { response in
                XCTAssertEqual(response.body.string, "local")
                XCTAssertEqual(response.headers.first(name: "Cache-Control"), "no-cache")
                XCTAssertEqual(response.headers.first(name: "X-Content-Type-Options"), "nosniff")
            }
            try await app.test(.GET, "app/gem-life/avatar/sample.glb") { response in
                XCTAssertEqual(response.status, .ok)
                XCTAssertEqual(response.headers.first(name: "Content-Type"), "model/gltf-binary")
            }
            try await app.test(.GET, "app/gem-life/avatar/cardigan.png") { response in
                XCTAssertEqual(response.body.string, "placeholder")
            }
            for path in ["notes.txt", ".hidden.json", "escape.json", "hidden-alias.json", "typed-alias.json", "typed-alias.txt", "%2e%2e/outside.json", "missing.glb"] {
                try await app.test(.GET, "app/gem-life/avatar/\(path)") { response in XCTAssertEqual(response.status, .notFound) }
            }
        }

        // A folder that doesn't exist, or a blank setting, keeps the placeholder.
        for setting in [parent.appendingPathComponent("missing").path, " "] {
            try await withApp(configure: { app in registerGemLifeAssetRoutes(app, directory: bundle.path, avatarDirectory: setting) }) { app in
                try await app.test(.GET, "app/gem-life/avatar/avatar.json") { response in
                    XCTAssertEqual(response.body.string, "placeholder")
                }
            }
        }
    }
}
