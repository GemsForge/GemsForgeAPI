import Foundation

let policy = HostPolicy(origin: URL(string: "http://localhost:5173/")!)
for path in ["http://localhost:5173/", "http://localhost:5173/education"] {
    precondition(policy.trusts(URL(string: path)), "Trusted app route rejected")
}
for path in ["https://example.com", "file:///etc/passwd", "http://localhost:9999/", "http://localhost.evil.test:5173/", "http://user@localhost:5173/", "javascript:alert(1)"] {
    precondition(!policy.trusts(URL(string: path)), "Untrusted origin accepted")
}
precondition(HostPolicy.validRequestID("request-123"))
precondition(!HostPolicy.validRequestID("../file"))
precondition(!HostPolicy.validRequestID(nil))
precondition(!HostPolicy.validRequestID(String(repeating: "a", count: 65)))
print("Host policy: 12 assertions passed")

// The menu bar's summary (#677).
let ready = MenuBarSummary.decode("""
{"state":"ready","dashboards":[{"id":"D1","title":"This week"}],"dashboardID":"D1","tables":[],
 "needs":{"count":3,"text":"3 items need you."},"number":"Eating out: 91%","next":"Spanish at 3:00 PM",
 "status":{"needs":{"word":"Blocked","tone":"bad"},"number":{"word":"Near the limit","tone":"watch"}}}
""")!
precondition(ready.badge == "3")
precondition(ready.spokenLabel == "Gem Life. 3 items need you.")
precondition(ready.dashboardTitle == "This week")
precondition(ready.status?.needs?.tone == .bad && ready.status?.number?.word == "Near the limit" && ready.status?.next == nil)
let failed = MenuBarSummary.decode(#"{"state":"failed","message":"No answer.","dashboards":[],"tables":[]}"#)!
let kept = ready.updated(with: failed)
precondition(kept.state == .failed && kept.message == "No answer." && kept.number == ready.number && kept.status == ready.status, "A failed refresh lost the numbers")
precondition(kept.updated(with: ready) == ready, "A good refresh kept the old error")
let closed = MenuBarSummary.decode(#"{"state":"closed","dashboards":[],"tables":[]}"#)!
precondition(kept.updated(with: closed) == closed, "Signing out left numbers behind")
precondition(closed.updated(with: failed) == failed && closed.badge == nil && closed.spokenLabel == "Gem Life")
var many = ready
many.needs = .init(count: 120, text: "120 items need you.")
precondition(many.badge == "99+")
many.needs = .init(count: 0, text: "Nothing needs you right now")
precondition(many.badge == nil && many.spokenLabel == "Gem Life. Nothing needs you right now")
precondition(ready.updated(with: .failure("No answer.")) == kept)
precondition(MenuBarSummary.decode(nil) == nil && MenuBarSummary.decode("{}") == nil)
print("Menu bar summary: 13 assertions passed")
