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
for console in ["http://127.0.0.1:4173/", "http://127.0.0.1:4173", "http://127.0.0.1:8180/app/"] {
    let address = GemLifeApp.avatar.address(from: URL(string: console)!)
    precondition(address.absoluteString.hasSuffix(console.contains("/app") ? ":8180/app/avatar/" : ":4173/avatar/"), "Wrong avatar address")
    precondition(HostPolicy(origin: address).trusts(URL(string: console)), "The avatar app's window can't open the Console")
}
precondition(GemLifeApp.console.address(from: policy.origin) == policy.origin)
print("Host policy: 19 assertions passed")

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

// The desktop widgets' cards (#772). Every file here is in a temporary folder, never the owner's own.
let cardText = """
{"id":"C1","dashboardID":"D1","dashboard":"This week","question":"Am I near a limit?","finding":"Eating out is near its limit.",
 "status":{"word":"Near the limit","tone":"watch"},"rows":[{"title":"Eating out","value":"91%","fraction":0.91}],"total":4}
"""
let card = WidgetCard.decode(cardText)!
precondition(card.status?.tone == .watch && card.rows[0].fraction == 0.91 && card.rows[0].status == nil && card.total == 4)
var draft = WidgetCardDraft()
precondition(draft.receive(["action": "done", "run": "", "count": "0"]) == nil, "A set nobody asked for was taken")
let old = draft.start(), run = draft.start()
precondition(draft.receive(["action": "card", "run": old, "card": cardText]) == nil)
precondition(draft.receive(["action": "card", "run": run, "card": cardText]) == nil)
precondition(draft.receive(["action": "done", "run": old, "count": "1"]) == nil, "An older refresh was taken")
precondition(draft.receive(["action": "done", "run": run, "count": "1"]) == [card])
precondition(draft.receive(["action": "done", "run": run, "count": "0"]) == nil, "A set was taken twice")
let short = draft.start()
precondition(draft.receive(["action": "card", "run": short, "card": "{}"]) == nil)
precondition(draft.receive(["action": "done", "run": short, "count": "1"]) == nil, "A set with an unreadable card was taken")

let folder = FileManager.default.temporaryDirectory.appending(path: "gem-life-widget-tests-\(UUID().uuidString)")
let file = folder.appending(path: "widgets/cards.json")
let saved = WidgetCards(updatedAt: Date(timeIntervalSinceReferenceDate: 1000), cards: [card])
try saved.write(to: file)
try saved.write(to: file)
precondition(WidgetCards.read(from: file) == saved)
let mode = try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int
precondition(mode == 0o600, "Other accounts can read the widget file")
WidgetCards.remove(at: file)
precondition(WidgetCards.read(from: file) == nil)
try FileManager.default.removeItem(at: folder)

precondition(WidgetLink.dashboardID(in: WidgetLink.url(dashboardID: "D-1_a")!) == "D-1_a")
for address in ["gemlife://page/", "gemlife://page/a/b", "gemlife://page/..%2Fx", "gemlife://page/D1?x=1", "gemlife://other/D1", "https://page/D1"] {
    precondition(WidgetLink.dashboardID(in: URL(string: address)!) == nil, "Opened \(address)")
}
print("Desktop widgets: 19 assertions passed")

for address in ["https://drive.google.com/file/d/abc/view", "http://example.com/a"] {
    precondition(HostPolicy.opensInBrowser(URL(string: address)!), "Kept \(address)")
}
for address in ["file:///etc/hosts", "javascript:alert(1)", "https://me:pw@example.com", "http://localhost:8080/app/", "gemlife://page/D1", "https:///a"] {
    precondition(!HostPolicy.opensInBrowser(URL(string: address)!), "Opened \(address)")
}
print("Links out: 8 assertions passed")
