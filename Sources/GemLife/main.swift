import Darwin
import Foundation

let repositoryRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let launcher = repositoryRoot.appendingPathComponent("Scripts/run-gem-life.sh")

guard FileManager.default.isExecutableFile(atPath: launcher.path) else {
    fputs("Gem Life launcher not found. Run this command from the GemsForgeAPI repository root.\n", stderr)
    exit(EXIT_FAILURE)
}

let process = Process()
process.executableURL = URL(fileURLWithPath: "/bin/bash")
process.arguments = [launcher.path]
process.environment = ProcessInfo.processInfo.environment

/// The stop signals passed on to the launcher script: Ctrl-C, `kill` and a closed terminal.
let forwardedSignals: [Int32] = [SIGINT, SIGTERM, SIGHUP]

/// Passes each stop signal on to the launcher script, whose cleanup stops the API, Console and host it started.
///
/// Foundation's `Process` starts the script in a process group of its own, so a terminal's Ctrl-C reaches only this
/// launcher (#724). The signals are ignored here only after the script has started: a signal ignored when bash starts
/// can't be trapped, and the script's cleanup would never run. The launcher then stays alive until the script ends.
func forwardStopSignals(to childPID: pid_t) -> [DispatchSourceSignal] {
    forwardedSignals.map { signalNumber in
        signal(signalNumber, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: signalNumber, queue: .global())
        source.setEventHandler {
            kill(childPID, signalNumber)
        }
        source.resume()
        return source
    }
}

do {
    try process.run()
    let signalSources = forwardStopSignals(to: process.processIdentifier)
    process.waitUntilExit()
    signalSources.forEach { $0.cancel() }
    // A script ended by a signal reports the signal number; exit as a shell would, with 128 plus that number.
    let status = process.terminationStatus
    exit(process.terminationReason == .uncaughtSignal ? 128 + status : status)
} catch {
    fputs("Unable to start Gem Life: \(error.localizedDescription)\n", stderr)
    exit(EXIT_FAILURE)
}
