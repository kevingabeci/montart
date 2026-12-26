// Looks and clip edges, drawn with Core Image. The same code runs in the player and in the export.
import CoreImage
import MontartCore

enum Effects {
    static func look(_ l: Look, _ image: CIImage, frame: Int) -> CIImage {
        let box = image.extent
        if box.isInfinite || box.isEmpty { return image }
        var out = image
        let warmth = l.value("warmth")
        if warmth != 0 {
            out = out.applyingFilter("CITemperatureAndTint", parameters: [
                "inputNeutral": CIVector(x: 6500 + warmth * 2500, y: 0), "inputTargetNeutral": CIVector(x: 6500, y: 0)])
        }
        let b = l.value("brightness"), c = l.value("contrast"), s = l.value("saturation")
        if b != 0 || c != 1 || s != 1 {
            // On the values the eye sees; on linear light the same contrast would crush every dark colour.
            out = out.applyingFilter("CILinearToSRGBToneCurve")
                .applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: b, kCIInputContrastKey: c, kCIInputSaturationKey: s])
                .applyingFilter("CISRGBToneCurveToLinear")
        }
        let blur = l.value("blur"), glow = l.value("glow"), dark = l.value("vignette"), grain = l.value("grain")
        if blur > 0 { out = soft(out, blur * box.width * 0.03, box) }
        if glow > 0 {
            let halo = soft(out, box.width * 0.02, box).applyingFilter("CIColorMatrix", parameters: [
                "inputRVector": CIVector(x: glow * 0.6, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: glow * 0.6, z: 0, w: 0),
                "inputBVector": CIVector(x: 0, y: 0, z: glow * 0.6, w: 0)])
            out = halo.applyingFilter("CIScreenBlendMode", parameters: [kCIInputBackgroundImageKey: out])
        }
        if dark > 0, let ring = CIFilter(name: "CIRadialGradient", parameters: [
            "inputCenter": CIVector(x: box.midX, y: box.midY), "inputRadius0": hypot(box.width, box.height) * 0.24, "inputRadius1": hypot(box.width, box.height) * 0.54,
            "inputColor0": CIColor.clear, "inputColor1": CIColor(red: 0, green: 0, blue: 0, alpha: dark * 0.85)])?.outputImage {
            out = ring.cropped(to: box).composited(over: out)
        }
        if grain > 0, let noise = CIFilter(name: "CIRandomGenerator")?.outputImage {
            // Another part of the same noise each frame, so it lives.
            let size = max(1, box.height / 720)
            let speck = noise.transformed(by: CGAffineTransform(scaleX: size, y: size).translatedBy(x: -CGFloat(frame * 97 % 1000), y: -CGFloat(frame * 57 % 1000)))
                .applyingFilter("CIColorMatrix", parameters: [
                    "inputRVector": CIVector(x: 1, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 1, y: 0, z: 0, w: 0), "inputBVector": CIVector(x: 1, y: 0, z: 0, w: 0),
                    "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBiasVector": CIVector(x: 0, y: 0, z: 0, w: 1)])
                .cropped(to: box)
            let mixed = speck.applyingFilter("CISoftLightBlendMode", parameters: [kCIInputBackgroundImageKey: out])
            out = out.applyingFilter("CIDissolveTransition", parameters: ["inputTargetImage": mixed, "inputTime": grain * 0.6])
        }
        return out.cropped(to: box)
    }

    /// The first and last frames of a clip. `k` is 1 at the cut and 0 once the effect is over.
    static func edges(_ p: PlacedClip, _ image: CIImage, at f: Int, size: CGSize) -> CIImage {
        let half = max(1, (p.end - p.at) / 2)
        var out = image
        if let t = p.clip.enter, !JOINS.contains(t.type) {
            let d = min(t.dur, half), i = f - p.at
            if i < d { out = edge(t.type, out, 1 - Double(i) / Double(d), size, entering: true) }
        }
        if let t = p.clip.leave {
            let d = min(t.dur, half), i = p.end - 1 - f
            if i < d { out = edge(t.type, out, 1 - Double(i) / Double(d), size, entering: false) }
        }
        return out
    }

    private static func edge(_ type: String, _ image: CIImage, _ k: Double, _ size: CGSize, entering: Bool) -> CIImage {
        let box = image.extent, all = CGRect(origin: .zero, size: size), pull = k * k
        switch type {
        case "black", "white":
            let c = type == "white" ? CIColor(red: 1, green: 1, blue: 1, alpha: k) : CIColor(red: 0, green: 0, blue: 0, alpha: k)
            return CIImage(color: c).cropped(to: all).composited(over: image)
        case "blur": return soft(image, k * box.width * 0.04, box)
        case "zoom":
            let s = 1 + 0.7 * pull
            let big = image.transformed(by: CGAffineTransform(translationX: box.midX, y: box.midY).scaledBy(x: s, y: s).translatedBy(x: -box.midX, y: -box.midY)).cropped(to: box)
            return soft(big, pull * box.width * 0.012, box)
        case "left", "right":
            // Moves that way through the cut: in from the other side, out on this one.
            let way: Double = (type == "left" ? -1 : 1) * (entering ? -1 : 1)
            let streak = image.clampedToExtent().applyingFilter("CIMotionBlur", parameters: [kCIInputRadiusKey: pull * box.width * 0.03, kCIInputAngleKey: 0]).cropped(to: box)
            return streak.transformed(by: CGAffineTransform(translationX: way * pull * size.width, y: 0))
        case "glitch":
            let d = k * box.width * 0.02 * (Int(k * 1000) % 2 == 0 ? 1 : -1)
            func only(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ x: CGFloat) -> CIImage {
                image.clampedToExtent().transformed(by: CGAffineTransform(translationX: x, y: 0)).cropped(to: box).applyingFilter("CIColorMatrix", parameters: [
                    "inputRVector": CIVector(x: r, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: g, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: b, w: 0)])
            }
            return only(1, 0, 0, d).applyingFilter("CIScreenBlendMode", parameters: [kCIInputBackgroundImageKey:
                only(0, 1, 0, 0).applyingFilter("CIScreenBlendMode", parameters: [kCIInputBackgroundImageKey: only(0, 0, 1, -d)])]).cropped(to: box)
        default: return image
        }
    }

    /// Both pictures of a join. `k` goes from 0, all of the clip before, to 1.
    static func join(_ type: String, from a: CIImage, to b: CIImage, _ k: Double, size: CGSize) -> CIImage {
        let all = CGRect(origin: .zero, size: size), e = k * k * (3 - 2 * k)
        func built(_ name: String, _ more: [String: Any]) -> CIImage {
            a.applyingFilter(name, parameters: more.merging(["inputTargetImage": b, "inputTime": e]) { $1 }).cropped(to: all)
        }
        switch type {
        case "push":
            return b.transformed(by: .init(translationX: size.width * (1 - e), y: 0)).composited(over: a.transformed(by: .init(translationX: -size.width * e, y: 0))).cropped(to: all)
        case "slide":
            // The new picture slides over the old one, which darkens and drifts a little the same way.
            let under = a.transformed(by: .init(translationX: -size.width * 0.25 * e, y: 0)).applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: -0.25 * e])
            return b.transformed(by: .init(translationX: size.width * (1 - e), y: 0)).composited(over: under.composited(over: CIImage(color: .black).cropped(to: all))).cropped(to: all)
        case "wipe":
            let edge = size.width * e, soft = size.width * 0.03
            let mask = CIFilter(name: "CILinearGradient", parameters: ["inputPoint0": CIVector(x: edge * 1.06 - soft, y: 0), "inputPoint1": CIVector(x: edge * 1.06, y: 0),
                                                                      "inputColor0": CIColor.white, "inputColor1": CIColor.black])?.outputImage?.cropped(to: all)
            return b.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: a, kCIInputMaskImageKey: mask as Any])
        case "iris":
            let r = hypot(size.width, size.height) / 2 * 1.05 * e
            let mask = CIFilter(name: "CIRadialGradient", parameters: ["inputCenter": CIVector(x: size.width / 2, y: size.height / 2), "inputRadius0": max(0, r - size.height * 0.02), "inputRadius1": max(0.01, r),
                                                                      "inputColor0": CIColor.white, "inputColor1": CIColor.black])?.outputImage?.cropped(to: all)
            return b.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: a, kCIInputMaskImageKey: mask as Any])
        case "swipe": return built("CISwipeTransition", ["inputExtent": CIVector(cgRect: all), "inputWidth": size.width * 0.25, "inputColor": CIColor.white, "inputOpacity": 0.35, "inputAngle": 0])
        case "ripple": return built("CIRippleTransition", ["inputExtent": CIVector(cgRect: all), "inputCenter": CIVector(x: size.width / 2, y: size.height / 2), "inputWidth": size.width * 0.08, "inputScale": 40, "inputShadingImage": CIImage(color: .clear).cropped(to: all)])
        case "flash":
            let mixed = built("CIDissolveTransition", [:]), glow = 1 - abs(2 * k - 1)
            return CIImage(color: CIColor(red: 1, green: 1, blue: 1, alpha: glow * 0.9)).cropped(to: all).composited(over: mixed)
        default: return built("CIDissolveTransition", [:])
        }
    }

    static func soft(_ image: CIImage, _ radius: Double, _ box: CGRect) -> CIImage {
        radius < 0.3 ? image : image.clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: radius]).cropped(to: box)
    }
}
