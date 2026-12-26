import SwiftUI

/// Markdown as the board writes it: headings, lists, code, quotes, tables, rules and links.
struct MarkdownText: View {
    private let blocks: [MarkdownBlock]
    init(_ text: String) { blocks = MarkdownBlock.read(text) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) { ForEach(Array(blocks.enumerated()), id: \.offset) { view($0.element).padding(.top, $0.offset > 0 && $0.element.isHeading ? 8 : 0) } }
            .frame(maxWidth: .infinity, alignment: .leading).foregroundStyle(Color.ink).tint(Color.link)
    }

    @ViewBuilder private func view(_ block: MarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text): Text(Self.inline(text, 19 - CGFloat(min(level, 4)), .semibold)).accessibilityAddTraits(.isHeader)
        case .paragraph(let text): words(text)
        case .quote(let text): words(text).foregroundStyle(Color.muted).padding(.leading, 12).overlay(alignment: .leading) { Color.lineStrong.frame(width: 2) }
        case .list(let items, let start):
            VStack(alignment: .leading, spacing: 8) { ForEach(Array(items.enumerated()), id: \.offset) { n, item in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(start.map { "\($0 &+ n)." } ?? "•").font(.inter(15)).monospacedDigit().foregroundStyle(Color.muted)
                    words(item)
                }
                .accessibilityElement(children: .combine)
            } }
        case .code(let text):
            ScrollView(.horizontal) { Text(text).font(.system(size: 13, design: .monospaced)).padding(12) }
                .scrollIndicators(.hidden).background(Color.component, in: .rect(cornerRadius: 8))
        case .table(let head, let rows):
            ScrollView(.horizontal) {
                Grid(alignment: .topLeading, horizontalSpacing: 16, verticalSpacing: 8) {
                    GridRow { ForEach(Array(head.enumerated()), id: \.offset) { Text(Self.inline($0.element, 14, .semibold)) } }
                    Color.lineStrong.frame(height: 1).gridCellUnsizedAxes(.horizontal)
                    ForEach(Array(rows.enumerated()), id: \.offset) { row in
                        GridRow { ForEach(Array(row.element.enumerated()), id: \.offset) { Text(Self.inline($0.element, 14)).frame(maxWidth: 240, alignment: .leading) } }
                    }
                }
            }
            .scrollIndicators(.hidden)
        case .rule: Color.line.frame(height: 1)
        }
    }
    private func words(_ text: String) -> some View { Text(Self.inline(text, 15)).lineSpacing(4).fixedSize(horizontal: false, vertical: true) }

    /// A line's bold, italics, code and links. A star or underscore that belongs to a path stays as it's written.
    static func inline(_ text: String, _ size: CGFloat, _ weight: Font.InterWeight = .regular) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        var out = (try? AttributedString(markdown: paths(text), options: options)) ?? AttributedString(text)
        for run in out.runs {
            let marks = run.inlinePresentationIntent ?? []
            out[run.range].swiftUI.font = marks.contains(.code) ? .system(size: size - 1, design: .monospaced)
                : .inter(size, marks.contains(.stronglyEmphasized) ? .semibold : weight)
            if marks.contains(.emphasized), !marks.contains(.code) { out[run.range].swiftUI.font = Font.inter(size, weight).italic() }
            // a link inside the project goes nowhere from a phone: its words stay
            if let link = run.link, !["http", "https"].contains(link.scheme?.lowercased() ?? "") { out[run.range].link = nil }
        }
        return out
    }
    private static let mark = try! NSRegularExpression(pattern: #"`[^`]+`|(?<=/)(?<!\*/)\*+|(?<=/)_+|(?<!\*)\*(?=\.\w)|_+(?=\.\w)"#)
    private static func paths(_ text: String) -> String {
        var out = text
        for found in mark.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
            guard let range = Range(found.range, in: text), !text[range].hasPrefix("`") else { continue }
            out.replaceSubrange(Range(found.range, in: out)!, with: text[range].map { "\\\($0)" }.joined())
        }
        return out
    }
}

/// The text's blocks in order, as the web board reads them (board/src/mdBlocks.ts).
enum MarkdownBlock: Equatable {
    case heading(Int, String), paragraph(String), quote(String), list([String], start: Int?), code(String), table([String], [[String]]), rule
    var isHeading: Bool { if case .heading = self { true } else { false } }

    static func read(_ text: String) -> [MarkdownBlock] {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n")
        var out: [MarkdownBlock] = [], i = 0
        while i < lines.count {
            let line = lines[i], bare = line.trimmingCharacters(in: .whitespaces)
            if bare.isEmpty { i += 1; continue }
            if let fence = ["```", "~~~"].first(where: bare.hasPrefix) {
                var body: [String] = []
                i += 1
                while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(fence) { body.append(lines[i]); i += 1 }
                i += 1
                out.append(.code(body.joined(separator: "\n")))
            } else if let found = heading(line) {
                out.append(found); i += 1
            } else if bare.wholeMatch(of: #/([-*_])(\s*\1){2,}/#) != nil {
                out.append(.rule); i += 1
            } else if isTable(lines, i) {
                let head = cells(line)
                var rows: [[String]] = []
                i += 2
                while i < lines.count, lines[i].contains("|") {
                    let row = cells(lines[i])
                    rows.append(head.indices.map { $0 < row.count ? row[$0] : "" }); i += 1
                }
                out.append(.table(head, rows))
            } else if let first = item(line) {
                var items: [String] = []
                while i < lines.count {
                    if let next = item(lines[i]), (next.number == nil) == (first.number == nil) { items.append(next.text) }
                    // a wrapped line of the item before it
                    else if item(lines[i]) == nil, lines[i].hasPrefix("  "), !lines[i].trimmingCharacters(in: .whitespaces).isEmpty { items[items.count - 1] += " " + lines[i].trimmingCharacters(in: .whitespaces) }
                    else { break }
                    i += 1
                }
                out.append(.list(items, start: first.number))
            } else if bare.hasPrefix(">") {
                var body: [String] = []
                // the same question that led here, so a line is always taken: a pattern's "." misses a line separator (U+2028)
                while i < lines.count, case let next = lines[i].trimmingCharacters(in: .whitespaces), next.hasPrefix(">") { body.append(next.dropFirst().trimmingCharacters(in: .whitespaces)); i += 1 }
                out.append(.quote(body.joined(separator: "\n")))
            } else {
                var body = [line]
                i += 1
                while i < lines.count, !startsBlock(lines, i) { body.append(lines[i]); i += 1 }
                out.append(.paragraph(body.map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: "\n"))) // a line break is kept, as on the web
            }
        }
        return out
    }

    private static func startsBlock(_ lines: [String], _ i: Int) -> Bool {
        let bare = lines[i].trimmingCharacters(in: .whitespaces)
        return bare.isEmpty || bare.hasPrefix("```") || bare.hasPrefix("~~~") || bare.hasPrefix(">") || heading(lines[i]) != nil || item(lines[i]) != nil || isTable(lines, i)
    }
    private static func heading(_ line: String) -> MarkdownBlock? {
        line.wholeMatch(of: #/(#{1,6})\s+(.*?)(\s+#+)?\s*/#).map { .heading($0.1.count, String($0.2)) }
    }
    private static func item(_ line: String) -> (number: Int?, text: String)? {
        line.wholeMatch(of: #/\s*(?:[-*+]|(\d+)[.)])\s+(.*)/#).map { ($0.1.flatMap { Int($0) }, String($0.2)) }
    }
    private static func isTable(_ lines: [String], _ i: Int) -> Bool {
        guard i + 1 < lines.count, lines[i].contains("|"), lines[i + 1].wholeMatch(of: #/\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*/#) != nil else { return false }
        return cells(lines[i]).count == cells(lines[i + 1]).count
    }
    /// A row's cells; an escaped pipe stays in its cell.
    private static func cells(_ line: String) -> [String] {
        var row = line.replacingOccurrences(of: "\\|", with: "\u{0}").trimmingCharacters(in: .whitespaces)
        if row.hasPrefix("|") { row.removeFirst() }
        if row.hasSuffix("|") { row.removeLast() }
        return row.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "\u{0}", with: "|") }
    }
}
