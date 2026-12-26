// The approved look: black window, the film's colours glowing behind it, coral notes.
import AppKit
import SwiftUI

extension NSColor {
    convenience init(hex: UInt32, _ alpha: Double = 1) {
        self.init(srgbRed: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, alpha: alpha)
    }
    static let coral = NSColor(hex: 0xff6a5c)
}
extension Color {
    init(hex: UInt32, _ alpha: Double = 1) { self.init(nsColor: NSColor(hex: hex, alpha)) }
    static let coral = Color(hex: 0xff6a5c)
    static let dim = Color(hex: 0xb8b8be)
    init(hexString: String) { self.init(hex: UInt32(hexString.dropFirst(), radix: 16) ?? 0xff6a5c) }
}

/// The two ways things move here. Both stand still when Reduce Motion is on.
@MainActor enum Motion {
    private static var still: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    static var spring: Animation? { still ? nil : .spring(response: 0.38, dampingFraction: 0.78) }
    static var quick: Animation? { still ? nil : .easeOut(duration: 0.14) }
}

extension View {
    func panel(_ radius: CGFloat = 14) -> some View {
        background(RoundedRectangle(cornerRadius: radius).fill(Color(hex: 0x111113, 0.88)))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(.white.opacity(0.07)))
    }
}

/// One button style everywhere: hover, press and selected states.
struct Chip: ButtonStyle {
    var on = false
    var solid = false
    var height: CGFloat = 28
    var side: CGFloat = 9
    var glides = false   // the caller draws the selected state, so it can slide between buttons
    func makeBody(configuration: Configuration) -> some View { Face(configuration: configuration, style: self) }
    private struct Face: View {
        let configuration: Configuration
        let style: Chip
        @State private var hover = false
        @Environment(\.isEnabled) private var enabled
        var body: some View {
            configuration.label
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(style.solid ? Color.black : style.on ? .white : Color.dim)
                .lineLimit(1)
                .padding(.horizontal, style.side)
                .frame(minWidth: style.height, minHeight: style.height, maxHeight: style.height)
                .background(RoundedRectangle(cornerRadius: 8).fill(style.solid ? Color.white.opacity(hover ? 0.88 : 1)
                    : style.on && !style.glides ? Color(hex: 0x38383c) : Color.white.opacity(hover && enabled ? 0.1 : 0)))
                .contentShape(Rectangle())
                .opacity(enabled ? 1 : 0.35)
                .scaleEffect(configuration.isPressed ? 0.94 : 1)
                .animation(Motion.spring, value: configuration.isPressed)
                .animation(Motion.quick, value: hover)
                .onHover { hover = $0 }
        }
    }
}

struct IconButton: View {
    let symbol: String
    let label: String
    var on = false
    let action: () -> Void
    var body: some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: 14)) }
            .buttonStyle(Chip(on: on)).help(label).accessibilityLabel(label).focusable(false)
    }
}
