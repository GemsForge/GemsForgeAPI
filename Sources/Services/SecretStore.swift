import Foundation

/// A secret's place in the macOS Keychain. The keychain-tokens helper's `plaid/client id` is service `gemsforge-plaid`, account `client id`.
struct SecretName: Sendable, Hashable {
    let service: String
    let account: String
}

/// Where keys and bank tokens are kept (#851). Never the database, a log or a page.
protocol SecretStore: Sendable {
    func read(_ name: SecretName) async throws -> String?
    /// Saves it and reads it back, so nothing goes on without the secret being safe.
    func write(_ value: String, as name: SecretName) async throws
    func remove(_ name: SecretName) async throws
}

enum SecretStoreFailure: Error {
    /// Not a Mac, or the Keychain is locked or didn't answer.
    case unavailable
}

/// The login Keychain, through macOS's own `security` tool. Items it makes stay readable after a new build of
/// this program, which the Keychain would otherwise ask about each time.
struct KeychainSecrets: SecretStore {
    private static let program = "/usr/bin/security"
    /// How `security` says that there is no such item.
    private static let notFound: Int32 = 44

    func read(_ name: SecretName) async throws -> String? {
        let result = try await Self.run(["find-generic-password", "-s", name.service, "-a", name.account, "-w"])
        if result.status == Self.notFound { return nil }
        guard result.status == 0 else { throw SecretStoreFailure.unavailable }
        let value = result.output.trimmingCharacters(in: .newlines)
        return value.isEmpty ? nil : value
    }

    func write(_ value: String, as name: SecretName) async throws {
        // The value goes in on stdin, because other programs can see a command's arguments.
        guard [value, name.service, name.account].allSatisfy({ $0.wholeMatch(of: /[A-Za-z0-9 _.,:|\/@=+\-]+/) != nil }) else {
            throw SecretStoreFailure.unavailable
        }
        let command = "add-generic-password -U -s \"\(name.service)\" -a \"\(name.account)\" -w \"\(value)\"\n"
        _ = try await Self.run(["-i"], input: command)
        guard try await read(name) == value else { throw SecretStoreFailure.unavailable }
    }

    func remove(_ name: SecretName) async throws {
        let result = try await Self.run(["delete-generic-password", "-s", name.service, "-a", name.account])
        guard result.status == 0 || result.status == Self.notFound else { throw SecretStoreFailure.unavailable }
    }

    private static func run(_ arguments: [String], input: String = "") async throws -> (status: Int32, output: String) {
        guard FileManager.default.isExecutableFile(atPath: program) else { throw SecretStoreFailure.unavailable }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: program)
        process.arguments = arguments
        let (stdin, stdout) = (Pipe(), Pipe())
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = FileHandle.nullDevice
        // A locked Keychain asks on the screen. Nobody may be there to answer, so don't wait for ever.
        let running = UncheckedProcess(process)
        let limit = Task { try await Task.sleep(for: .seconds(30)); running.stop() }
        defer { limit.cancel() }
        let status: Int32 = try await withCheckedThrowingContinuation { done in
            process.terminationHandler = { done.resume(returning: $0.terminationStatus) }
            do {
                try process.run()
                try stdin.fileHandleForWriting.write(contentsOf: Data(input.utf8))
                try stdin.fileHandleForWriting.close()
            } catch {
                // Started or not decides who answers: the handler only runs for a program that started.
                if process.isRunning { process.terminate() } else if process.processIdentifier == 0 { done.resume(throwing: SecretStoreFailure.unavailable) }
            }
        }
        // Keys are short, so they always fit the pipe and nothing waits for a reader.
        let output = try stdout.fileHandleForReading.readToEnd() ?? Data()
        return (status, String(decoding: output, as: UTF8.self))
    }

    private final class UncheckedProcess: @unchecked Sendable {
        private let process: Process
        init(_ process: Process) { self.process = process }
        func stop() { if process.isRunning { process.terminate() } }
    }
}
