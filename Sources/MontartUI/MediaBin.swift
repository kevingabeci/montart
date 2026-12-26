// Videos and pictures added to a project, to put into the film or lay over it.
import AVFoundation
import AppKit
import CryptoKit
import ImageIO
import MontartCore
import SwiftUI
import UniformTypeIdentifiers

/// A still picture as a short film, so that it can stand in the timeline like any other clip.
enum StillFilm {
    static let seconds = 60
    static func make(_ picture: URL, to out: URL) async throws {
        guard let image = CIImage(contentsOf: picture, options: [.applyOrientationProperty: true]), !image.extent.isInfinite, image.extent.width >= 2, image.extent.height >= 2 else { throw EditError("Montart cannot read that picture") }
        let k = min(1, 3840 / max(image.extent.width, image.extent.height))
        func even(_ x: Double) -> Int { max(2, Int((x * k / 2).rounded()) * 2) }
        let w = even(image.extent.width), h = even(image.extent.height)
        let temp = out.deletingLastPathComponent().appendingPathComponent("making-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: temp) }
        let writer = try AVAssetWriter(outputURL: temp, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: w * h * 4]])
        input.expectsMediaDataInRealTime = false
        let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? EditError("cannot write the picture") }
        writer.startSession(atSourceTime: .zero)
        var buffer: CVPixelBuffer?
        guard let pool = pixels.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess, let buffer else { throw EditError("no room for the picture") }
        let box = CGRect(x: 0, y: 0, width: w, height: h)
        let fit = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
            .transformed(by: CGAffineTransform(scaleX: Double(w) / image.extent.width, y: Double(h) / image.extent.height)).composited(over: CIImage(color: .black).cropped(to: box))
        let space = CGColorSpace(name: CGColorSpace.itur_709)!
        CVBufferSetAttachment(buffer, kCVImageBufferCGColorSpaceKey, space, .shouldPropagate)
        CIContext().render(fit, to: buffer, bounds: box, colorSpace: space)
        for s in 0..<seconds {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
            if !pixels.append(buffer, withPresentationTime: CMTime(value: Int64(s), timescale: 1)) { throw writer.error ?? EditError("cannot write the picture") }
        }
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(value: Int64(seconds), timescale: 1))
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? EditError("cannot write the picture") }
        if FileManager.default.fileExists(atPath: out.path) { try FileManager.default.removeItem(at: out) }
        try FileManager.default.moveItem(at: temp, to: out)
    }
}

extension Library {
    /// Montart's own copies of pictures, by project. Videos stay where the person keeps them.
    func mediaFolder(_ project: String) -> URL { root.appendingPathComponent("Media/\(project)") }

    static func isPicture(_ url: URL) -> Bool { UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false }
    static func isSound(_ url: URL) -> Bool { UTType(filenameExtension: url.pathExtension)?.conforms(to: .audio) ?? false }

    private func items(_ store: PartStore) throws -> [JSON] { try store.read(.media)?["items"]?.array ?? [] }

    func addMedia(_ url: URL, to p: Project) async throws -> VersionMedia {
        guard url.isFileURL else { throw EditError("Montart only takes files that are on this Mac") }
        let name = String(url.deletingPathExtension().lastPathComponent.prefix(120))
        var item = JSON.object(["name": .str(name)]), found: VersionMedia
        if Self.isPicture(url) {
            let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
            if size > 200_000_000 { throw EditError("that picture is larger than 200 MB") }
            let data = try Data(contentsOf: url), hash = SHA256.hash(data: data).prefix(12).map { String(format: "%02x", $0) }.joined()
            let file = "\(hash).\(url.pathExtension.lowercased())", copy = mediaFolder(p.ref.id).appendingPathComponent(file)
            try FileManager.default.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: copy, options: .atomic)
            item["picture"] = .str(file)
            found = try await loadPicture(copy, id: "m0", name: name)
        } else {
            found = try await VersionMedia.load(id: "m0", label: name, url: url)
            item["link"] = .str(try keepLink(url, in: p))
        }
        return try p.store.locked {
            var list = try items(p.store)
            if list.count >= 500 { throw EditError("there are already 500 pieces of media in this project") }
            // The same file twice is the same media.
            if let same = list.first(where: { ($0["link"] != nil && $0["link"] == item["link"]) || ($0["picture"] != nil && $0["picture"] == item["picture"]) }), let id = same["id"]?.string {
                found.id = id
                return found
            }
            let n = (list.compactMap { $0["id"]?.string.flatMap { Int($0.dropFirst()) } }.max() ?? 0) + 1
            found.id = "m\(n)"
            item["id"] = .str(found.id)
            list.append(item)
            try p.store.write(.media, .object(["schema": .int(1), "items": .arr(list)]))
            return found
        }
    }

    private func loadPicture(_ copy: URL, id: String, name: String) async throws -> VersionMedia {
        let film = copy.deletingPathExtension().appendingPathExtension("still.mp4")
        if !FileManager.default.fileExists(atPath: film.path) { try await StillFilm.make(copy, to: film) }
        var m = try await VersionMedia.load(id: id, label: name, url: film)
        m.picture = copy
        return m
    }

    func loadMedia(_ store: PartStore, project: String) async -> (found: [VersionMedia], missing: [String]) {
        var out: [VersionMedia] = [], missing: [String] = []
        for i in ((try? items(store)) ?? []).prefix(500) {
            guard let id = i["id"]?.string, id.range(of: "^m[0-9]+$", options: .regularExpression) != nil, !out.contains(where: { $0.id == id }) else { continue }
            let name = String((i["name"]?.string ?? id).prefix(120))
            if let file = i["picture"]?.string, file.range(of: "^[a-f0-9]{24}\\.[a-z0-9]{1,8}$", options: .regularExpression) != nil {
                if let m = try? await loadPicture(mediaFolder(project).appendingPathComponent(file), id: id, name: name) { out.append(m) } else { missing.append(name) }
            } else if let link = i["link"]?.string, link.range(of: "^[a-f0-9]{24}$", options: .regularExpression) != nil,
                      let mark = try? readSmall(mediaFolder(project).appendingPathComponent("\(link).link")),
                      let url = Bookmark.resolve(String(decoding: mark, as: UTF8.self), mounting: false), url.isFileURL, let m = try? await VersionMedia.load(id: id, label: name, url: url) { out.append(m) }
            else { missing.append(name) }
        }
        return (out, missing)
    }

    private func change(_ id: String, in p: Project, _ body: (inout JSON) throws -> Void) throws {
        try p.store.locked {
            var list = try items(p.store)
            guard let i = list.firstIndex(where: { $0["id"]?.string == id }) else { throw EditError("there is no media called \(id.prefix(10))") }
            try body(&list[i])
            try p.store.write(.media, .object(["schema": .int(1), "items": .arr(list)]))
        }
    }
    func renameMedia(_ id: String, _ name: String, in p: Project) throws { try change(id, in: p) { $0["name"] = .str(String(name.prefix(120))) } }
    /// Puts another video in the place of one that was added.
    func replaceMedia(_ id: String, with url: URL, name: String, in p: Project) throws {
        let link = try keepLink(url, in: p)
        try change(id, in: p) { $0["link"] = .str(link); $0["picture"] = nil; $0["name"] = .str(String(name.prefix(120))) }
    }
    /// The way to the file stays in Montart's own folder. A project folder can come from someone else, so it only names it.
    private func keepLink(_ url: URL, in p: Project) throws -> String {
        guard let mark = Bookmark.make(url) else { throw EditError("Montart could not keep access to that file") }
        let link = SHA256.hash(data: Data(url.standardizedFileURL.path.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        try FileManager.default.createDirectory(at: mediaFolder(p.ref.id), withIntermediateDirectories: true)
        try Data(mark.utf8).write(to: mediaFolder(p.ref.id).appendingPathComponent("\(link).link"), options: .atomic)
        return link
    }

    func removeMedia(_ id: String, from store: PartStore) throws {
        try store.locked { try store.write(.media, .object(["schema": .int(1), "items": .arr(try items(store).filter { $0["id"]?.string != id })])) }
    }
}

extension Model {
    var bin: [VersionMedia] { project?.bin ?? [] }
    var chosenOverlay: FilmOverlay? { shown?.overlays.first { $0.id == selectedOverlay } }

    /// Takes in files dropped on or chosen for the open film: media to the bin, sounds over the film. Gives the new media.
    @discardableResult public func take(_ urls: [URL]) async -> [String] {
        guard let p = project else { return [] }
        var ids: [String] = []
        for url in urls {
            _ = url.startAccessingSecurityScopedResource()
            do {
                if Library.isSound(url) { _ = try await addSound("music", "", file: url); continue }
                let m = try await library.addMedia(url, to: p)
                guard project?.ref.id == p.ref.id else { return ids }
                if !(project?.bin.contains { $0.id == m.id } ?? true) { project?.bin.append(m) }
                ids.append(m.id)
                if m.hasSound, peaks["\(m.id)/voice"] == nil { hear(m) }
            } catch { say("\(url.lastPathComponent): \(error.localizedDescription)") }
        }
        if !ids.isEmpty { tab = .media; side = true; drawTick += 1 }
        return ids
    }
    func hear(_ m: VersionMedia) {
        let id = project?.ref.id
        Task(priority: .utility) {
            let found = await Analysis.peaks(m.url)
            if project?.ref.id == id { peaks["\(m.id)/voice"] = found; drawTick += 1 }
        }
    }
    func chooseMedia() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.allowedContentTypes = [.movie, .image, .audio]
        panel.message = "Choose videos, pictures or sounds for this film."
        if panel.runModal() == .OK { let urls = panel.urls; Task { await take(urls) } }
    }
    func uses(_ id: String) -> Bool { shown.map { e in e.clips.contains { $0.src == id } || e.overlays.contains { $0.src == id } } ?? false }
    func dropMedia(_ id: String) {
        guard let p = project else { return }
        // Undo may still need it, so only media no step ever used can go.
        let raw = ((try? p.store.read(.edit)) ?? nil)?.line ?? ""
        if raw.contains("\"src\":\"\(id)\"") { say("This is used in the film or in its history, so it stays."); return }
        do { try library.removeMedia(id, from: p.store); project?.bin.removeAll { $0.id == id } } catch { say(error.localizedDescription) }
    }

    /// How long a piece runs when it is first used: a picture four seconds, a video all of it.
    func firstLength(_ m: VersionMedia) -> Int { m.picture != nil ? Int(4 * fps) : m.frames(at: fps) }
    /// Puts media into the film itself; everything after it moves on.
    func insertMedia(_ id: String, at: Int? = nil) {
        guard let m = media[id] else { return }
        let f = at ?? (frame >= total - 1 ? total : frame)
        if edit(.object(["op": .str("insert"), "at": .int(f), "src": .str(id), "in": .int(0), "out": .int(firstLength(m))])) { seek(f) }
    }
    /// Lays media over the film from the playhead on.
    func layMedia(_ id: String, at: Int? = nil) {
        guard let m = media[id], let film = current else { return }
        let f = max(0, min(total - 1, at ?? frame)), tall = m.size.width / max(1, m.size.height) < film.size.width / max(1, film.size.height) * 0.9
        var o = JSON.object(["op": .str("overlay"), "kind": .str("media"), "src": .str(id), "at": .int(f), "dur": .int(max(1, min(firstLength(m), total - f))), "w": .num(1)])
        // A logo or a phone picture starts small; one of the film's own shape covers it, as a cutaway does.
        if tall || m.size.width < film.size.width * 0.5 { o["w"] = .num(0.32); o["round"] = .num(0.12); o["shadow"] = .bool(m.picture == nil) } else { o["h"] = .num(1) }
        if edit(o) { selectedOverlay = shown?.overlays.last?.id }
    }
    func addShape(_ kind: String) {
        if edit(.object(["op": .str("overlay"), "kind": .str(kind), "at": .int(frame), "dur": .int(max(1, min(Int(3 * fps), total - frame))), "move": .str("fade")])) { selectedOverlay = shown?.overlays.last?.id }
    }
    func change(overlay id: String, _ fields: [(String, JSON)]) { edit(.obj([.init("op", .str("overlay")), .init("id", .str(id))] + fields.map { .init($0.0, $0.1) })) }
    func freeze() { edit(.object(["op": .str("freeze"), "at": .int(frame), "dur": .int(Int(2 * fps))])) }
}

// MARK: the Media tab

struct MediaPanel: View {
    @ObservedObject var model: Model
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let v = model.chosenOverlay { OverlayControls(model: model, item: v); Divider() }
                HStack {
                    Text("Media").fontWeight(.semibold)
                    Spacer()
                    Button("Draw Something") { model.newScript(home: model.project?.ref.id) }.buttonStyle(Chip()).help("A title, chart, 3D object or animation from the Studio")
                    Button { model.chooseMedia() } label: { Label("Add", systemImage: "plus") }.buttonStyle(Chip(on: true))
                }
                if model.bin.isEmpty {
                    Button { model.chooseMedia() } label: {
                        VStack(spacing: 8) {
                            Image(systemName: "photo.on.rectangle.angled").font(.system(size: 26))
                            Text("Drop videos, pictures or sounds here").multilineTextAlignment(.center)
                        }
                        .foregroundStyle(Color.dim).frame(maxWidth: .infinity).frame(height: 120)
                        .background(RoundedRectangle(cornerRadius: 12).strokeBorder(.white.opacity(0.14), style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])))
                        .contentShape(Rectangle())
                    }.buttonStyle(.plain)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 12) {
                        ForEach(model.bin) { m in MediaTile(model: model, item: m) }
                    }
                }
                Divider()
                Text("Point Something Out").fontWeight(.semibold)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 88), spacing: 6)], spacing: 6) {
                    ForEach([("spot", "Spotlight", "sun.max"), ("arrow", "Arrow", "arrow.right"), ("ring", "Circle", "circle"), ("box", "Box", "rectangle"), ("blur", "Blur", "drop"), ("pixel", "Pixels", "squareshape.split.3x3")], id: \.0) { s in
                        Button { model.addShape(s.0) } label: { Label(s.1, systemImage: s.2).frame(maxWidth: .infinity) }.buttonStyle(Chip(on: true))
                    }
                }
                if let e = model.shown, !e.overlays.isEmpty {
                    Divider()
                    Text("Over the Film").fontWeight(.semibold)
                    ForEach(e.overlays.reversed()) { v in
                        HStack(spacing: 4) {
                            if let at = e.anchorAt(clip: v.clip, f: v.f) { Button(clockText(Double(at) / e.fps)) { model.seek(at); model.selectedOverlay = v.id }.buttonStyle(Chip(height: 24)) }
                            Button { model.selectedOverlay = v.id } label: { Text(model.title(v)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }.buttonStyle(.plain)
                                .foregroundStyle(model.selectedOverlay == v.id ? Color.coral : .white)
                            IconButton(symbol: "xmark", label: "Remove this overlay") { model.change(overlay: v.id, [("remove", .bool(true))]) }
                        }
                    }
                }
            }
            .font(.system(size: 13)).padding(14).disabled(!model.canEdit)
        }
    }
}

extension Model {
    func title(_ v: FilmOverlay) -> String {
        if let s = v.src { return media[s]?.label ?? s }
        return ["blur": "Blur", "pixel": "Pixels", "spot": "Spotlight", "box": "Box", "ring": "Circle", "arrow": "Arrow"][v.kind] ?? v.kind
    }
}

struct MediaTile: View {
    @ObservedObject var model: Model
    let item: VersionMedia
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ZStack(alignment: .bottomTrailing) {
                Color.white.opacity(0.06)
                if let i = model.thumbs.image(item.url, min(1, item.duration / 3)) { Image(decorative: i, scale: 1).resizable().scaledToFit() }
                if item.picture == nil {
                    Text(clockText(item.duration)).font(.system(size: 11, weight: .medium)).monospacedDigit().padding(.horizontal, 5).padding(.vertical, 2).background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 5)).padding(5)
                }
            }
            .frame(height: 78).frame(maxWidth: .infinity).clipShape(RoundedRectangle(cornerRadius: 9))
            .onDrag { NSItemProvider(object: "montart-media:\(item.id)" as NSString) }
            .contextMenu { if let d = model.library.scripts(home: model.project?.ref.id).first(where: { $0.media == item.id }) { Button("Change in the Studio") { model.openScript(d) } }; Button("Remove From This Project") { model.dropMedia(item.id) } }
            Text(item.label).lineLimit(1).truncationMode(.middle).foregroundStyle(Color.dim)
            HStack(spacing: 4) {
                Button("Insert") { model.insertMedia(item.id) }.buttonStyle(Chip(on: true, height: 24)).help("Into the film at the playhead")
                Button("Lay Over") { model.layMedia(item.id) }.buttonStyle(Chip(on: true, height: 24)).help("Over the film from the playhead")
            }
        }
    }
}

/// Everything about the chosen overlay.
struct OverlayControls: View {
    @ObservedObject var model: Model
    let item: FilmOverlay
    @State private var held: [String: Double] = [:]
    private var isMediaKind: Bool { item.kind == "media" }
    private var moving: Bool { item.src.flatMap { model.media[$0] }.map { $0.picture == nil } ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(model.title(item)).fontWeight(.semibold).lineLimit(1)
                Spacer()
                IconButton(symbol: "square.3.layers.3d.top.filled", label: "Bring to the front") { set("front", .bool(true)) }
                IconButton(symbol: "trash", label: "Remove (Delete)") { set("remove", .bool(true)); model.selectedOverlay = nil }
                IconButton(symbol: "xmark", label: "Done") { model.selectedOverlay = nil }
            }
            if isMediaKind {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 5) {
                    ForEach(Self.places, id: \.name) { p in Button(p.name) { place(p) }.buttonStyle(Chip(on: true, height: 26)) }
                }
            }
            slider("Size", "w", 0.03...1.5, item.w)
            if item.kind != "spot" && item.kind != "ring" && item.kind != "arrow" { slider("Corners", "round", 0...1, item.round) }
            if isMediaKind { slider("Opacity", "opacity", 0...1, item.opacity) }
            else { slider(item.kind == "spot" ? "Darkness" : item.kind == "blur" || item.kind == "pixel" ? "Strength" : "Line", "amount", 0...1, item.amount ?? (item.kind == "spot" ? 0.65 : item.kind == "blur" || item.kind == "pixel" ? 0.6 : 0.35)) }
            slider("Turn", "angle", -180...180, item.angle)
            Picker("Comes In", selection: Binding(get: { item.move ?? "" }, set: { set("move", $0.isEmpty ? .null : .str($0)) })) {
                Text("At Once").tag(""); Text("Fade").tag("fade"); Text("Pop").tag("pop"); Text("Rise").tag("rise"); Text("From Left").tag("left"); Text("From Right").tag("right")
            }
            if isMediaKind {
                Picker("Mix", selection: Binding(get: { item.blend ?? "" }, set: { set("blend", $0.isEmpty ? .null : .str($0)) })) {
                    Text("Normal").tag(""); Text("Screen").tag("screen"); Text("Multiply").tag("multiply"); Text("Overlay").tag("overlay"); Text("Soft Light").tag("soft"); Text("Add").tag("add")
                }
                Toggle("Shadow", isOn: Binding(get: { item.shadow }, set: { set("shadow", .bool($0)) }))
                Toggle("Cut Out the Person", isOn: Binding(get: { item.person }, set: { set("person", .bool($0)) }))
                Toggle("Remove Green Screen", isOn: Binding(get: { item.key != nil }, set: { set("key", $0 ? .object(["color": .str("#00b140"), "range": .num(0.4)]) : .null) }))
                if let k = item.key {
                    ColorPicker("Screen Colour", selection: Binding(get: { Color(hexString: k.color) }, set: { set("key", .object(["color": .str(hexText($0)), "range": .num(k.range)])) }), supportsOpacity: false)
                    slider("How Much", "key", 0.02...1, k.range) { .object(["color": .str(k.color), "range": .num($0)]) }
                }
                if moving, item.src.flatMap({ model.media[$0] })?.hasSound == true {
                    Toggle("Its Own Sound", isOn: Binding(get: { item.db != nil }, set: { set("db", $0 ? .num(0) : .null) }))
                    if let db = item.db { slider("Volume", "db", -40...12, db) }
                }
            } else if ["box", "ring", "arrow"].contains(item.kind) {
                ColorPicker("Colour", selection: Binding(get: { Color(hexString: item.color ?? "#ff6a5c") }, set: { set("color", .str(hexText($0))) }), supportsOpacity: false)
            }
            Button(item.to == nil ? "Move Slowly to Another Place" : "Stop Moving") {
                set("to", item.to == nil ? .object(["x": .num(item.x), "y": .num(item.y), "w": .num(min(4, item.w * 1.12))]) : .null)
            }.buttonStyle(Chip(on: true))
            if item.to != nil { Text("Go to its end and drag it there.").foregroundStyle(Color.dim) }
        }
    }

    struct Spot { var name: String; var x, y, w: Double; var h: Double? }
    static let places = [Spot(name: "Full", x: 0.5, y: 0.5, w: 1, h: 1), Spot(name: "Top Left", x: 0.17, y: 0.2, w: 0.28), Spot(name: "Top Right", x: 0.83, y: 0.2, w: 0.28),
                         Spot(name: "Bottom Left", x: 0.17, y: 0.8, w: 0.28), Spot(name: "Bottom Right", x: 0.83, y: 0.8, w: 0.28), Spot(name: "Left Half", x: 0.25, y: 0.5, w: 0.5, h: 1), Spot(name: "Right Half", x: 0.75, y: 0.5, w: 0.5, h: 1)]
    private func place(_ p: Spot) {
        model.change(overlay: item.id, [("x", .num(p.x)), ("y", .num(p.y)), ("w", .num(p.w)), ("h", p.h.map { .num($0) } ?? .null), ("round", .num(p.h == nil ? max(item.round, 0.12) : 0))])
    }
    private func set(_ k: String, _ v: JSON) { model.change(overlay: item.id, [(k, v)]) }
    private func slider(_ name: String, _ key: String, _ range: ClosedRange<Double>, _ now: Double, _ make: @escaping (Double) -> JSON = { .num($0) }) -> some View {
        HStack(spacing: 8) {
            Text(name).foregroundStyle(Color.dim).frame(width: 82, alignment: .leading)
            Slider(value: Binding(get: { held[key] ?? min(range.upperBound, max(range.lowerBound, now)) }, set: { held[key] = $0 }), in: range) { going in
                if !going, let v = held[key] { set(key, make((v * 1000).rounded() / 1000)); held[key] = nil }
            }.accessibilityLabel(name)
        }
    }
}

func hexText(_ c: Color) -> String {
    let n = NSColor(c).usingColorSpace(.sRGB) ?? .white
    func part(_ v: CGFloat) -> Int { Int((min(1, max(0, v)) * 255).rounded()) }
    return String(format: "#%02x%02x%02x", part(n.redComponent), part(n.greenComponent), part(n.blueComponent))
}

/// On the picture: drag an overlay to move it, its corner to size it.
struct OverlayHandles: View {
    @ObservedObject var model: Model
    let frame: Int
    @State private var drag: (id: String, by: CGSize, grow: Double)?
    var body: some View {
        GeometryReader { g in
            if let e = model.shown {
                ForEach(e.overlays) { v in
                    if let at = e.anchorAt(clip: v.clip, f: v.f), frame >= at, frame < at + v.dur {
                        let on = model.selectedOverlay == v.id, i = frame - at, mine = drag?.id == v.id ? drag : nil
                        let flat = Painter.box(v, i, media: v.src.flatMap { model.media[$0]?.size }, in: g.size), grow = mine?.grow ?? 1
                        let w = max(12, flat.width * grow), h = max(12, flat.height * grow)
                        ZStack(alignment: .bottomTrailing) {
                            RoundedRectangle(cornerRadius: 5).strokeBorder(Color.coral, lineWidth: on ? 2 : 0).background(Color.white.opacity(0.001))
                            if on {
                                Circle().fill(.white).frame(width: 13, height: 13).overlay(Circle().strokeBorder(Color.coral, lineWidth: 2)).offset(x: 6, y: 6)
                                    .gesture(DragGesture(coordinateSpace: .named("stage")).onChanged { d in
                                        let c = CGPoint(x: flat.midX, y: g.size.height - flat.midY)
                                        let from = hypot(d.startLocation.x - c.x, d.startLocation.y - c.y), now = hypot(d.location.x - c.x, d.location.y - c.y)
                                        drag = (v.id, .zero, max(0.05, min(20, now / max(4, from))))
                                    }.onEnded { _ in finish(v, i, g.size) })
                                    .accessibilityLabel("Size")
                            }
                        }
                        .frame(width: w, height: h).rotationEffect(.degrees(v.angle))
                        .position(x: flat.midX + (mine?.by.width ?? 0), y: g.size.height - flat.midY + (mine?.by.height ?? 0))
                        .gesture(DragGesture(minimumDistance: 3).onChanged { d in model.selectedOverlay = v.id; drag = (v.id, d.translation, 1) }.onEnded { _ in finish(v, i, g.size) })
                        .simultaneousGesture(TapGesture().onEnded { model.selectedOverlay = v.id; model.tab = .media })
                    }
                }
            }
        }
        .coordinateSpace(name: "stage")
    }
    private func finish(_ v: FilmOverlay, _ i: Int, _ size: CGSize) {
        guard let d = drag else { return }
        drag = nil
        let dx = d.by.width / size.width, dy = d.by.height / size.height
        func keep(_ x: Double) -> JSON { .num((min(2, max(-1, x)) * 10000).rounded() / 10000) }
        // Past the middle of a slow move it is the end place that is being set.
        if let to = v.to, i > v.dur / 2 {
            model.change(overlay: v.id, [("to", .object(["x": keep(to.x + dx), "y": keep(to.y + dy), "w": .num(min(4, max(0.01, to.w * d.grow)))]))]); return
        }
        var f: [(String, JSON)] = [("x", keep(v.x + dx)), ("y", keep(v.y + dy))]
        if d.grow != 1 { f.append(("w", .num(min(4, max(0.01, v.w * d.grow))))); if let h = v.h { f.append(("h", .num(min(4, max(0.01, h * d.grow))))) } }
        model.change(overlay: v.id, f)
    }
}

extension Model {
    /// The film's frames on which the beat of its added music falls. Listens once for each piece, in the background.
    func beatFrames(_ e: Edit) -> [Int] {
        var out: [Int] = []
        for s in e.sounds where s.kind == "music" {
            guard let list = beats[s.file] else {
                beats[s.file] = []
                let url = shelf.url(s.file), file = s.file
                Task(priority: .utility) {
                    let peaks = await Analysis.peaks(url), found = await Task.detached(priority: .utility) { Beats.find(peaks) }.value
                    beats[file] = found; drawTick += 1
                }
                continue
            }
            guard let at = e.anchorAt(clip: s.clip, f: s.f) else { continue }
            for t in list { let f = Int((t * e.fps).rounded()); if f < s.dur, at + f < e.total { out.append(at + f) } }
        }
        return out.sorted()
    }
}
