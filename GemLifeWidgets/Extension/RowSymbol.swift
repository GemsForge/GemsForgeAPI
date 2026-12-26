import Foundation

/// The icon beside a widget's row (#772). Records have no icon of their own, so it follows the words in the
/// row's title, such as a cart for Groceries. A title with no match takes its status's icon.
enum RowSymbol {
    /// The first line that has one of the title's words wins, so put the more particular words higher.
    /// Words are singular here; a title's plain plural matches too. "Book" and "run" are left out: they are
    /// more often verbs, as in "Book the boiler".
    private static let symbols: [(symbol: String, words: Set<String>)] = [
        ("cart.fill", ["grocery", "groceries", "supermarket", "shopping"]),
        ("fork.knife", ["eating", "restaurant", "dining", "food", "lunch", "dinner", "breakfast", "meal", "takeaway", "cooking", "recipe"]),
        ("cup.and.saucer.fill", ["coffee", "cafe", "tea"]),
        ("airplane", ["travel", "flight", "trip", "holiday", "vacation"]),
        ("fuelpump.fill", ["fuel", "gas", "petrol"]),
        ("car.fill", ["car", "transport", "transportation", "taxi", "parking", "driving"]),
        ("tram.fill", ["train", "bus", "commute", "transit"]),
        ("book.fill", ["books", "reading", "library"]),
        ("graduationcap.fill", ["education", "school", "study", "course", "class", "lesson", "exam", "homework", "degree", "tuition"]),
        ("character.bubble.fill", ["spanish", "french", "german", "italian", "language"]),
        ("house.fill", ["home", "house", "rent", "mortgage", "housing", "boiler"]),
        ("bolt.fill", ["utility", "utilities", "electric", "electricity", "energy", "power"]),
        ("drop.fill", ["water"]),
        ("wifi", ["internet", "wifi", "broadband"]),
        ("phone.fill", ["phone", "call", "mobile"]),
        ("cross.case.fill", ["health", "medical", "doctor", "dentist", "pharmacy", "medicine"]),
        ("dumbbell.fill", ["fitness", "gym", "workout", "exercise"]),
        ("figure.run", ["running", "walk", "walking", "sport"]),
        ("bed.double.fill", ["sleep", "bed", "hotel"]),
        ("tshirt.fill", ["clothes", "clothing", "laundry"]),
        ("scissors", ["hair", "beauty", "haircut"]),
        ("pawprint.fill", ["pet", "dog", "cat", "vet"]),
        ("figure.2.and.child.holdinghands", ["family", "child", "children", "kid", "childcare"]),
        ("gift.fill", ["gift", "birthday", "donation"]),
        ("film.fill", ["film", "movie", "cinema", "entertainment", "tv"]),
        ("gamecontroller.fill", ["game", "gaming"]),
        ("music.note", ["music", "concert", "piano", "guitar"]),
        ("paintbrush.fill", ["art", "paint", "painting", "design", "craft"]),
        ("arrow.triangle.2.circlepath", ["subscription", "renew", "renewal", "membership"]),
        ("shield.fill", ["insurance", "security", "warranty"]),
        ("banknote.fill", ["income", "salary", "pay", "saving", "budget", "cash", "tax", "taxes"]),
        ("creditcard.fill", ["bill", "debt", "loan", "invoice", "card", "payment"]),
        ("person.2.fill", ["meeting", "team", "friend", "client", "interview"]),
        ("envelope.fill", ["email", "mail", "letter", "reply"]),
        ("globe", ["website", "domain", "web", "site"]),
        ("briefcase.fill", ["work", "job", "office", "career", "business", "project"]),
        ("wrench.and.screwdriver.fill", ["repair", "fix", "maintenance", "tool"]),
        ("leaf.fill", ["garden", "plant"]),
        ("calendar", ["appointment", "event"]),
    ]

    static func name(title: String, status: CardStatus?) -> String {
        let words = Set(title.lowercased().split { !$0.isLetter }.map(String.init).flatMap { [$0, $0.hasSuffix("s") ? String($0.dropLast()) : $0] })
        if let match = symbols.first(where: { !$0.words.isDisjoint(with: words) }) { return match.symbol }
        switch status?.tone {
        case .bad: return "exclamationmark.circle.fill"
        case .watch: return "clock.fill"
        case .ok: return "checkmark.circle.fill"
        case .neutral, nil: return "circle.fill"
        }
    }

    /// Every symbol a row can show, for the check that this Mac's system has each one.
    static var all: [String] { symbols.map(\.symbol) + ["exclamationmark.circle.fill", "clock.fill", "checkmark.circle.fill", "circle.fill"] }
}
