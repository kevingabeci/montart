// What leaves Montart as words: subtitle files, chapters, and the edit itself for Final Cut Pro and DaVinci Resolve.
import Foundation

public struct Subtitle: Equatable { public var from: Double; public var to: Double; public var text: String
    public init(from: Double, to: Double, text: String) { self.from = from; self.to = to; self.text = text } }

public enum Handoff {
    private static func clock(_ t: Double, _ mark: String) -> String {
        let ms = Int((max(0, t) * 1000).rounded())
        return String(format: "%02d:%02d:%02d", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60) + mark + String(format: "%03d", ms % 1000)
    }
    public static func srt(_ list: [Subtitle]) -> String {
        list.enumerated().map { "\($0.offset + 1)\n\(clock($0.element.from, ",")) --> \(clock($0.element.to, ","))\n\($0.element.text)\n" }.joined(separator: "\n")
    }
    public static func vtt(_ list: [Subtitle]) -> String {
        "WEBVTT\n\n" + list.map { "\(clock($0.from, ".")) --> \(clock($0.to, "."))\n\($0.text.replacingOccurrences(of: "-->", with: "->"))\n" }.joined(separator: "\n")
    }
    /// Reads SRT and VTT. Anything that is not a time line with words under it is passed over.
    public static func subtitles(_ file: String) throws -> [Subtitle] {
        let lines = file.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n")
        func seconds(_ s: String) -> Double? {
            let parts = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".").split(separator: ":").map { Double($0) }
            guard (2...3).contains(parts.count), !parts.contains(where: { $0 == nil || !$0!.isFinite || $0! < 0 }) else { return nil }
            return parts.reduce(0) { $0 * 60 + $1! }
        }
        var out: [Subtitle] = [], i = 0
        while i < lines.count {
            defer { i += 1 }
            let ends = lines[i].components(separatedBy: "-->")
            guard ends.count == 2, let a = seconds(ends[0]), let b = seconds(String(ends[1].trimmingCharacters(in: .whitespaces).prefix { $0 != " " })), b > a, b < 1e7 else { continue }
            var words: [String] = []
            while i + 1 < lines.count, !lines[i + 1].trimmingCharacters(in: .whitespaces).isEmpty { i += 1; words.append(lines[i]) }
            let text = words.joined(separator: " ").replacingOccurrences(of: "<[^>]{0,80}>", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
            if !text.isEmpty { out.append(Subtitle(from: a, to: b, text: String(text.prefix(600)))) }
            if out.count > 20_000 { throw EditError("that subtitle file is too long") }
        }
        if out.isEmpty { throw EditError("no subtitles were found in that file") }
        return out.sorted { $0.from < $1.from }
    }
    /// Subtitles as words with times, so that cutting, captions and search work on them. A line's time is shared out by length.
    public static func words(_ list: [Subtitle]) -> [Word] {
        list.flatMap { s -> [Word] in
            let parts = s.text.split(whereSeparator: \.isWhitespace).map { String($0.prefix(80)) }
            let all = Double(parts.reduce(0) { $0 + $1.count + 1 })
            var at = s.from
            return parts.map { p in
                let d = (s.to - s.from) * Double(p.count + 1) / max(1, all)
                defer { at += d }
                return Word(s: at, e: at + d * 0.95, t: p)
            }
        }
    }

    /// Chapters as YouTube reads them from a description: the first at 0:00, each at least ten seconds, three or more.
    public static func chapters(_ list: [(at: Double, label: String)]) -> String {
        var out: [(Double, String)] = []
        for c in list.sorted(by: { $0.at < $1.at }) where !c.label.isEmpty { if let last = out.last, c.at - last.0 < 10 { continue }; out.append((out.isEmpty ? 0 : c.at, c.label)) }
        return out.map { t, l in let s = Int(t); return (s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)) + " \(l)" }.joined(separator: "\n")
    }

    // MARK: FCPXML

    public struct Source { public var id: String, name: String, url: URL, width: Int, height: Int, seconds: Double, sound: Bool, fps: Double
        /// The picture itself, when this is a still.
        public var picture: URL?
        public init(id: String, name: String, url: URL, width: Int, height: Int, seconds: Double, sound: Bool, fps: Double, picture: URL? = nil) {
            self.id = id; self.name = name; self.url = url; self.width = width; self.height = height; self.seconds = seconds; self.sound = sound; self.fps = fps; self.picture = picture } }

    private static func safe(_ s: String) -> String {
        s.unicodeScalars.filter { $0.value >= 32 || $0 == "\n" }.reduce(into: "") { out, c in
            switch c { case "&": out += "&amp;"; case "<": out += "&lt;"; case ">": out += "&gt;"; case "\"": out += "&quot;"; default: out.unicodeScalars.append(c) }
        }
    }
    /// The frame of a rate as a fraction: 29.97 is 1001/30000.
    static func frame(_ fps: Double) -> (n: Int, d: Int) {
        for whole in [24, 30, 48, 60, 120] where abs(fps - Double(whole) * 1000 / 1001) < 0.005 { return (1001, whole * 1000) }
        return (100, max(100, Int((fps * 100).rounded())))
    }

    /// The edit for Final Cut Pro and DaVinci Resolve: cuts, speed, holds, zoom, layers over the film, sounds and texts.
    public static func fcpxml(_ e: Edit, name: String, sources: [Source], sounds: [(id: String, url: URL, seconds: Double)], markers: [(at: Int, text: String)] = []) -> String {
        let (n, d) = frame(e.fps)
        func t(_ f: Int) -> String { f == 0 ? "0s" : "\(f * n)/\(d)s" }
        let all = Dictionary(sources.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        guard let base = all[e.base] ?? sources.first else { return "" }
        var formats = "    <format id=\"r1\" frameDuration=\"\(n)/\(d)s\" width=\"\(base.width)\" height=\"\(base.height)\" colorSpace=\"1-1-1 (Rec. 709)\"/>\n", assets = ""
        let used = Set(e.clips.map(\.src) + e.overlays.compactMap(\.src))
        for s in sources where used.contains(s.id) {
            let own = frame(s.fps), url = s.picture ?? s.url, frames = Int((s.seconds * e.fps).rounded())
            formats += "    <format id=\"f-\(safe(s.id))\"\(s.picture != nil ? " name=\"FFVideoFormatRateUndefined\"" : " frameDuration=\"\(own.n)/\(own.d)s\"") width=\"\(s.width)\" height=\"\(s.height)\"/>\n"
            assets += "    <asset id=\"a-\(safe(s.id))\" name=\"\(safe(s.name))\" start=\"0s\" duration=\"\(s.picture != nil ? "0s" : t(frames))\" hasVideo=\"1\" format=\"f-\(safe(s.id))\"\(s.sound ? " hasAudio=\"1\" audioSources=\"1\" audioChannels=\"2\" audioRate=\"48000\"" : "")><media-rep kind=\"original-media\" src=\"\(safe(url.absoluteString))\"/></asset>\n"
        }
        for s in sounds { assets += "    <asset id=\"s-\(safe(s.id))\" name=\"\(safe(e.sounds.first { $0.id == s.id }?.name ?? s.id))\" start=\"0s\" duration=\"\(t(Int(s.seconds * e.fps)))\" hasAudio=\"1\" audioSources=\"1\" audioChannels=\"2\" audioRate=\"48000\"><media-rep kind=\"original-media\" src=\"\(safe(s.url.absoluteString))\"/></asset>\n" }
        let titles = !e.texts.isEmpty
        if titles { assets += "    <effect id=\"title\" name=\"Basic Title\" uid=\".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti\"/>\n" }

        var spine = ""
        for p in e.placed {
            let c = p.clip, len = p.end - p.at, still = all[c.src]?.picture != nil
            // Everything hung on this clip is timed in the clip's own time, which here runs as the film does.
            let start = c.hold != nil || still ? 0 : Int((Double(c.inF) / c.rate).rounded())
            func local(_ f: Int) -> String { t(start + f - p.at) }
            var inside = "", hung = ""
            if c.hold != nil && !still {
                inside += "<timeMap><timept time=\"0s\" value=\"\(t(c.inF))\" interp=\"linear\"/><timept time=\"\(t(len))\" value=\"\(t(c.inF))\" interp=\"linear\"/></timeMap>"
            } else if c.speed != nil, let s = all[c.src] {
                let frames = Int(s.seconds * e.fps)
                inside += "<timeMap><timept time=\"0s\" value=\"0s\" interp=\"smooth2\"/><timept time=\"\(t(Int((Double(frames) / c.rate).rounded())))\" value=\"\(t(frames))\" interp=\"smooth2\"/></timeMap>"
            }
            if let z = c.zoom, z.scale > 1 {
                // Positions there are in hundredths of the height, from the middle.
                let half = (1 - 1 / z.scale) / 2, wide = Double(base.width) / Double(max(1, base.height)) * 100
                let x = min(0.5 + half, max(0.5 - half, z.x)), y = min(0.5 + half, max(0.5 - half, z.y))
                inside += "<adjust-transform scale=\"\(round3(z.scale)) \(round3(z.scale))\" position=\"\(round3((0.5 - x) * wide * z.scale)) \(round3((y - 0.5) * 100 * z.scale))\"/>"
            }
            for (i, v) in e.overlays.enumerated() where v.kind == "media" && v.clip == c.id {
                guard let at = e.anchorAt(clip: v.clip, f: v.f), let src = v.src, let s = all[src] else { continue }
                let fit = min(Double(base.width) / Double(s.width), Double(base.height) / Double(s.height)), scale = v.w * Double(base.width) / (Double(s.width) * fit)
                let place = "<adjust-transform scale=\"\(round3(scale)) \(round3(scale))\" position=\"\(round3((v.x - 0.5) * 100 * Double(base.width) / Double(base.height))) \(round3((0.5 - v.y) * 100))\" rotation=\"\(round3(-v.angle))\"/>" + (v.opacity < 1 ? "<adjust-blend amount=\"\(round3(v.opacity))\"/>" : "")
                let kind = s.picture != nil ? "video" : "asset-clip"
                hung += "\n          <\(kind) ref=\"a-\(safe(src))\" lane=\"\(i + 1)\" offset=\"\(local(at))\" name=\"\(safe(s.name))\" start=\"\(s.picture != nil ? "0s" : t(v.inF))\" duration=\"\(t(min(v.dur, e.total - at)))\"\(kind == "asset-clip" ? (v.db == nil ? " srcEnable=\"video\"" : " audioRole=\"effects\"") : "")>\(place)</\(kind)>"
            }
            for (i, x) in e.sounds.enumerated() where x.clip == c.id {
                guard let at = e.anchorAt(clip: x.clip, f: x.f), sounds.contains(where: { $0.id == x.id }) else { continue }
                hung += "\n          <asset-clip ref=\"s-\(safe(x.id))\" lane=\"\(-1 - i)\" offset=\"\(local(at))\" name=\"\(safe(x.name))\" duration=\"\(t(min(x.dur, e.total - at)))\" audioRole=\"\(x.kind == "music" ? "music" : x.kind == "fx" ? "effects" : "dialogue")\"><adjust-volume amount=\"\(round3(x.db))dB\"/></asset-clip>"
            }
            for (i, x) in e.texts.enumerated() where x.clip == c.id {
                guard let at = e.anchorAt(clip: x.clip, f: x.f) else { continue }
                let size = (TEXT_LOOKS[x.style]?.size ?? 0.07) * (x.size ?? 1) * 1080, id = "text-\(i)-style"
                hung += "\n          <title ref=\"title\" lane=\"\(200 + i)\" offset=\"\(local(at))\" name=\"\(safe(String(x.text.prefix(40))))\" duration=\"\(t(min(x.dur, e.total - at)))\"><text><text-style ref=\"\(id)\">\(safe(x.text))</text-style></text><text-style-def id=\"\(id)\"><text-style font=\"Helvetica Neue\" fontSize=\"\(round3(size))\" bold=\"1\" fontColor=\"1 1 1 1\" alignment=\"center\"/></text-style-def><adjust-transform position=\"\(round3((x.x - 0.5) * 100 * Double(base.width) / Double(base.height))) \(round3((0.5 - x.y) * 100))\"/></title>"
            }
            for m in markers where m.at >= p.at && m.at < p.end { hung += "\n          <marker start=\"\(local(m.at))\" duration=\"\(n)/\(d)s\" value=\"\(safe(m.text))\"/>" }
            let label = safe(all[c.src]?.name ?? c.src), kind = still ? "video" : "asset-clip"
            spine += "\n        <\(kind) ref=\"a-\(safe(c.src))\" offset=\"\(t(p.at))\" name=\"\(label)\" start=\"\(t(start))\" duration=\"\(t(len))\"\(kind == "asset-clip" ? " format=\"f-\(safe(c.src))\" audioRole=\"dialogue\"\(c.hold != nil ? " srcEnable=\"video\"" : "")" : "")>\(inside)\(hung)\n        </\(kind)>"
        }
        return """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE fcpxml>
        <fcpxml version="1.10">
          <resources>
        \(formats)\(assets)  </resources>
          <library><event name="Montart"><project name="\(safe(name))">
            <sequence format="r1" duration="\(t(e.total))" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k"><spine>\(spine)
            </spine></sequence>
          </project></event></library>
        </fcpxml>

        """
    }
    private static func round3(_ x: Double) -> String { JSON.num((x * 1000).rounded() / 1000).plain }
}
