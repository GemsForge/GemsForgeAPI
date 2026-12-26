import Foundation

extension URL {
    /// Whether two file URLs name the same place.
    ///
    /// Compare places with this, not `==`. On Linux, `==` calls `/data` and `/data/` different, which let a
    /// backup be written into the database's own folder (#800).
    func isSamePlace(as other: URL) -> Bool {
        standardizedFileURL.path == other.standardizedFileURL.path
    }
}
