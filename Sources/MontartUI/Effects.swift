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
        if let t = p.clip.enter {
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

    private static func soft(_ image: CIImage, _ radius: Double, _ box: CGRect) -> CIImage {
        radius < 0.3 ? image : image.clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: radius]).cropped(to: box)
    }
}
