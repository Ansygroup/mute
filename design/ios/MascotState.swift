import Foundation

/// The five states the face has, and the one place their names are written on this side.
///
/// The vocabulary is not written here: it is `mascot-state.json`, the same file the computer and the
/// Android app read. `MascotRules` decodes it, so "which state wins" and "what does it say" cannot
/// be answered differently by the two apps.
public enum MascotState: String, CaseIterable, Sendable {
    case idle
    case listening
    case speaking
    case working
    case waiting
}

/// What the turn is doing, as the screen knows it. The flags are the input; the order is not.
public struct MascotTurn: Sendable {
    public var listening = false
    public var speaking = false
    public var working = false
    public var waiting = false

    public init(listening: Bool = false, speaking: Bool = false, working: Bool = false, waiting: Bool = false) {
        self.listening = listening
        self.speaking = speaking
        self.working = working
        self.waiting = waiting
    }

    /// The flags by state name, so the precedence can walk them without a switch.
    func isOn(_ state: MascotState) -> Bool {
        switch state {
        case .idle: return false
        case .listening: return listening
        case .speaking: return speaking
        case .working: return working
        case .waiting: return waiting
        }
    }
}

/// `mascot-state.json`, decoded. Ship the file in the app bundle; do not copy its values into Swift.
public struct MascotRules: Sendable {
    public let precedence: [MascotState]
    public let words: [MascotState: String]
    public let face: String
    public let mark: String

    private struct Raw: Decodable {
        let precedence: [String]
        let words: [String: String]
        struct Assets: Decodable {
            let face: String
            let mark: String
        }
        let assets: Assets
    }

    /// - Parameter bundle: the bundle holding `mascot-state.json`. The app's own bundle by default.
    public init(bundle: Bundle = .main) throws {
        guard let url = bundle.url(forResource: "mascot-state", withExtension: "json") else {
            throw MascotRulesError.missingFile
        }
        try self.init(data: Data(contentsOf: url))
    }

    public init(data: Data) throws {
        let raw = try JSONDecoder().decode(Raw.self, from: data)
        let order = raw.precedence.compactMap(MascotState.init(rawValue:))
        guard order.count == raw.precedence.count, order.count == MascotState.allCases.count else {
            throw MascotRulesError.badPrecedence(raw.precedence)
        }
        let words = Dictionary(uniqueKeysWithValues: raw.words.compactMap { key, value in
            MascotState(rawValue: key).map { ($0, value) }
        })
        guard words.count == MascotState.allCases.count else {
            throw MascotRulesError.badWords(Array(raw.words.keys))
        }
        self.precedence = order
        self.words = words
        self.face = raw.assets.face
        self.mark = raw.assets.mark
    }

    /// The winning state: walk the precedence and take the first that is on. One place decides.
    public func state(for turn: MascotTurn) -> MascotState {
        for state in precedence where turn.isOn(state) { return state }
        return .idle
    }

    public func word(for state: MascotState) -> String {
        words[state] ?? state.rawValue.capitalized
    }
}

public enum MascotRulesError: Error, CustomStringConvertible {
    case missingFile
    case badPrecedence([String])
    case badWords([String])

    public var description: String {
        switch self {
        case .missingFile:
            return "mascot-state.json is not in the bundle. Copy it from src/web/design/mascot-state.json."
        case .badPrecedence(let names):
            return "mascot-state.json precedence does not name the five states: \(names)"
        case .badWords(let names):
            return "mascot-state.json words do not cover the five states: \(names)"
        }
    }
}
