import Darwin
import Foundation
import os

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

/// Whether this process was started with the signal ignored, as `nohup` does with SIGHUP.
func isIgnored(_ signalNumber: Int32) -> Bool {
    var action = sigaction()
    guard sigaction(signalNumber, nil, &action) == 0 else { return false }
    // SIG_IGN is the address 1; Swift can't compare C function pointers directly.
    return unsafeBitCast(action.__sigaction_u.__sa_handler, to: Int.self) == 1
}

/// The stop signals passed on to the launcher script: Ctrl-C, `kill` and a closed terminal. A closed terminal is left
/// out when SIGHUP was already ignored, so a launcher started with `nohup` keeps running (#737).
let forwardedSignals: [Int32] = isIgnored(SIGHUP) ? [SIGINT, SIGTERM] : [SIGINT, SIGTERM, SIGHUP]

/// The script's pid once it has started, and a stop signal that arrived before then.
struct ForwardingState {
    var childPID: pid_t = 0
    var pendingSignal: Int32 = 0
}

let forwarding = OSAllocatedUnfairLock(initialState: ForwardingState())

/// Passes each stop signal on to the launcher script, whose cleanup stops the API, Console and host it started.
///
/// Foundation's `Process` starts the script in a process group of its own, so a terminal's Ctrl-C reaches only this
/// launcher (#724). The forwarding is in place before the script starts, so no signal can end the launcher and orphan
/// the script; one that arrives first is sent once the script runs. `Process` resets signal dispositions in the
/// child, so ignoring them here doesn't stop bash from trapping them.
func forwardStopSignals() -> [DispatchSourceSignal] {
    forwardedSignals.map { signalNumber in
        signal(signalNumber, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: signalNumber, queue: .global())
        source.setEventHandler {
            forwarding.withLock { state in
                if state.childPID > 0 {
                    kill(state.childPID, signalNumber)
                } else {
                    state.pendingSignal = signalNumber
                }
            }
        }
        source.resume()
        return source
    }
}

let signalSources = forwardStopSignals()
do {
    try process.run()
    let childPID = process.processIdentifier
    forwarding.withLock { state in
        state.childPID = childPID
        if state.pendingSignal != 0 { kill(childPID, state.pendingSignal) }
    }
    process.waitUntilExit()
    signalSources.forEach { $0.cancel() }
    // A script ended by a signal reports the signal number; exit as a shell would, with 128 plus that number.
    let status = process.terminationStatus
    exit(process.terminationReason == .uncaughtSignal ? 128 + status : status)
} catch {
    fputs("Unable to start Gem Life: \(error.localizedDescription)\n", stderr)
    exit(EXIT_FAILURE)
}
