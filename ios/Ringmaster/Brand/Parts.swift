import SwiftUI

/// One of the board's icons, in the colour of its words.
struct Icon: View {
    let name: String
    var size: CGFloat = 16
    init(_ name: String, _ size: CGFloat = 16) { self.name = name; self.size = size }
    var body: some View { Image(name).resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true) }
}

struct Wordmark: View {
    var height: CGFloat = 26
    var body: some View { Image("wordmark").resizable().scaledToFit().frame(height: height).foregroundStyle(Color.wordmark) }
}

/// The ring beside a project: a turning ring while it works, the blue burst when another project waits on you.
struct StatusRing: View {
    enum State { case idle, working, waiting }
    let state: State
    var size: CGFloat = 16
    @Environment(\.accessibilityReduceMotion) private var still
    @SwiftUI.State private var turn = false
    var body: some View {
        switch state {
        case .waiting:
            Canvas { g, s in
                let k = s.width / 16, c = CGPoint(x: 8 * k, y: 8 * k)
                g.fill(Path(ellipseIn: CGRect(x: 4.5 * k, y: 4.5 * k, width: 7 * k, height: 7 * k)), with: .foreground)
                for i in 0..<8 {
                    let a = Double(i) * .pi / 4
                    var p = Path()
                    p.move(to: CGPoint(x: c.x + 5.25 * k * cos(a), y: c.y + 5.25 * k * sin(a)))
                    p.addLine(to: CGPoint(x: c.x + 8 * k * cos(a), y: c.y + 8 * k * sin(a)))
                    g.stroke(p, with: .foreground, style: StrokeStyle(lineWidth: 1.25, lineCap: .round))
                }
            }
            .foregroundStyle(Color.link).frame(width: size, height: size)
        case .working:
            // only its own turning is animated: what else on the page changed in the same moment would go on for ever with it
            Icon("st-idle", size).foregroundStyle(Color.muted)
                .animation(.linear(duration: 6).repeatForever(autoreverses: false)) { $0.rotationEffect(.degrees(turn ? 360 : 0)) }
                .onAppear { if !still { turn = true } }
        case .idle: Circle().strokeBorder(Color.faint, lineWidth: 1.5).padding(size * 0.16).frame(width: size, height: size)
        }
    }
}

struct UsageRing: View {
    let used: Double
    var size: CGFloat = 16
    var body: some View {
        ZStack {
            Circle().stroke(Color.lineStrong, lineWidth: size / 8)
            Circle().trim(from: 0, to: used).stroke(used >= 0.9 ? Color.red : .muted, style: StrokeStyle(lineWidth: size / 8, lineCap: .round)).rotationEffect(.degrees(-90))
        }
        .padding(size / 16).frame(width: size, height: size)
    }
}

/// The board's three buttons: its main one, an outlined one and a quiet one.
struct BrandButton: ButtonStyle {
    enum Kind { case main, outline, quiet }
    var kind = Kind.main
    var wide = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.inter(15, .medium)).foregroundStyle(kind == .main ? Color.onMain : .ink)
            .padding(.horizontal, 16).frame(maxWidth: wide ? .infinity : nil, minHeight: 44)
            .background(kind == .main ? Color.main : .clear, in: .rect(cornerRadius: 8))
            .overlay { if kind == .outline { RoundedRectangle(cornerRadius: 8).strokeBorder(LinearGradient(colors: [Color.cobalt, .cobaltDeep], startPoint: .topLeading, endPoint: .bottomTrailing)) } }
            .opacity(configuration.isPressed ? 0.75 : 1).contentShape(.rect)
    }
}

/// The hairline pill a card's version and category sit in, and the solid one for a kind.
struct Pill: View {
    let text: String
    var color = Color.muted
    var body: some View {
        Text(text).font(.inter(12)).foregroundStyle(color).padding(.horizontal, 8).padding(.vertical, 2).overlay { Capsule().strokeBorder(Color.line) }.fixedSize()
    }
}

struct BrandCard<Content: View>: View {
    var padding: CGFloat = 16
    @ViewBuilder var content: Content
    var body: some View {
        content.padding(padding).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
    }
}

struct Badge: View {
    enum Kind: String { case held = "Held", sorting = "Sorting", bug = "Bug", request = "Request" }
    let kind: Kind
    var body: some View {
        Text(kind.rawValue).font(.inter(12, .medium)).foregroundStyle(ink).padding(.horizontal, 11).padding(.vertical, 4).background(ground, in: .capsule).fixedSize()
    }
    private var ink: Color { switch kind { case .held: .pair(0x8A5700, 0xD09945); case .bug: .red; case .request: .info; case .sorting: .muted } }
    private var ground: Color {
        switch kind { case .held: .pair(0xFDE0B9, 0x120200); case .bug: .pair(0xFFD6D1, 0x170000); case .request: .pair(0xB9EFFF, 0x000815); case .sorting: .component }
    }
}

/// A name and the card of rows under it.
struct Rows<Content: View>: View {
    var name = ""
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !name.isEmpty { Text(name).font(.inter(14, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader) }
            BrandCard(padding: 0) { VStack(spacing: 0) { Group(subviews: content) { rows in ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in if i > 0 { Color.line.frame(height: 1) }; row } } } }
        }
    }
}

struct Row<End: View>: View {
    let title: String
    var line = ""
    @ViewBuilder var end: End
    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.inter(15)).foregroundStyle(Color.ink)
                if !line.isEmpty { Text(line).font(.inter(13)).foregroundStyle(Color.muted) }
            }
            Spacer(minLength: 0)
            end.font(.inter(14)).foregroundStyle(Color.muted)
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: line.isEmpty ? 48 : 60)
    }
}
