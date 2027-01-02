import SwiftUI

/// The face of the product, over the transcript: the plush on its white disc, one word under it, one
/// dot. The same panel the computer draws in `src/web/components/mascot-panel.tsx`.
///
/// The face is one picture in every state - `mascot/plush.png`, the same bytes the other two apps
/// ship - because a plush that redraws itself per state would be new art of his character. The state
/// is the word, the dot and the motion: the disc bobs at the room's rate, and the dot pulses while
/// the face is busy.
///
/// It inherits nothing: no glass, no accent, no button, no fixed position. It belongs to the column
/// it is placed in, so it can never cover the composer.
public struct MascotPanel: View {
    private let state: MascotState
    private let rules: MascotRules
    private let word: String?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var bob = false
    @State private var pulse = false

    /// - Parameters:
    ///   - state: the settled state. Use `rules.state(for:)` to decide it, not a screen.
    ///   - rules: the decoded `mascot-state.json`.
    ///   - word: override the word; by default it is the state's own.
    public init(state: MascotState, rules: MascotRules, word: String? = nil) {
        self.state = state
        self.rules = rules
        self.word = word
    }

    /// The disc: 96pt of the room's own white, the same radial and the same ring the computer's
    /// header wears. The plush sits at 85% of it, so the crest is not cut by the circle's edge.
    private let disc: CGFloat = 96
    private let inset: CGFloat = 0.85

    public var body: some View {
        VStack(spacing: 6) {
            ZStack(alignment: .bottomTrailing) {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [Color(hex: 0xFFFFFF), Color(hex: 0xF2F3F7), Color(hex: 0xE4E6EE)],
                            center: UnitPoint(x: 0.5, y: 0.42),
                            startRadius: 0,
                            endRadius: disc * 0.62
                        )
                    )
                    .frame(width: disc, height: disc)
                    .overlay(Circle().strokeBorder(.white.opacity(0.55), lineWidth: 1))
                    .shadow(color: .white.opacity(0.22), radius: 26)
                    .shadow(color: .black.opacity(0.9), radius: 30, y: 14)
                    .offset(y: bob ? -2.5 : 0)

                plush
                    .frame(width: disc * inset, height: disc * inset)
                    .offset(y: bob ? -2.5 : 0)

                dot
                    .offset(x: 0, y: -3)
            }
            .frame(width: disc, height: disc)
            .onAppear(perform: start)

            Text(word ?? rules.word(for: state))
                .font(.system(size: 13))
                .foregroundStyle(MascotPalette.inkQuiet)
                .accessibilityAddTraits(.updatesFrequently)
        }
        .padding(.top, 14)
        .padding(.bottom, 10)
        .allowsHitTesting(false)
    }

    @ViewBuilder
    private var plush: some View {
        if let image = UIImage(named: rules.face) {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .accessibilityHidden(true)
        } else {
            // Nothing ships that would do nothing: a missing face is a broken build, not an empty
            // disc. In debug it stops here; in release the word still says the state.
            Color.clear
                .onAppear { assertionFailure("mascot/\(rules.face) is not in the asset catalog") }
        }
    }

    /// The dot says only whether the face is at rest or moving. It takes the ink, never a state
    /// colour, and it wears a ring of the ground so it reads as a light on a white disc.
    private var dot: some View {
        Circle()
            .fill(MascotPalette.ink)
            .frame(width: 10, height: 10)
            .opacity(isBusy ? 1 : 0.45)
            .overlay(Circle().strokeBorder(MascotPalette.ground, lineWidth: 2))
            .scaleEffect(pulse ? 1.25 : 1)
    }

    private var isBusy: Bool {
        state == .listening || state == .speaking || state == .working
    }

    private func start() {
        guard !reduceMotion else { return }
        // The room's bob: 2.2 rad/s is a 2.86s cycle, the same numbers the computer uses.
        withAnimation(.easeInOut(duration: 2.86).repeatForever(autoreverses: true)) { bob = true }
        guard isBusy else { return }
        withAnimation(.easeInOut(duration: 1.6).repeatForever(autoreverses: true)) { pulse = true }
    }
}

/// The room's colours, with the same names the tokens use. Only what the panel needs is here.
public enum MascotPalette {
    public static let ground = Color(hex: 0x0D0B13)
    public static let ink = Color(hex: 0xF5F6F8)
    public static let inkQuiet = Color(red: 233 / 255, green: 231 / 255, blue: 240 / 255).opacity(0.72)
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}
