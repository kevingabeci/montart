// Named effects for a finished layer.
import CoreImage
import MontartCore

enum Effects2D {
    /// `e` is {"kind", ...}; `s` turns the script's pixels into the sheet's.
    static func apply(_ e: JSON, _ i: CIImage, _ s: Double) -> CIImage {
        let all = i.extent, mid = CIVector(x: all.midX, y: all.midY), a = e.number("amount", 0.5, 0...10), t = e.number("t", 0)
        switch e.words("kind") {
        case "grade":
            return i.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: e.number("saturation", 1, 0...4), kCIInputContrastKey: e.number("contrast", 1, 0...4), kCIInputBrightnessKey: e.number("brightness", 0, -1...1)])
                .applyingFilter("CITemperatureAndTint", parameters: ["inputNeutral": CIVector(x: 6500 + e.number("warmth", 0, -1...1) * 2500, y: 0)])
        case "bloom": return i.applyingFilter("CIBloom", parameters: [kCIInputRadiusKey: e.number("size", 30) * s, kCIInputIntensityKey: a]).cropped(to: all)
        case "pixels": return i.clampedToExtent().applyingFilter("CIPixellate", parameters: [kCIInputScaleKey: max(1, e.number("size", 20) * s), kCIInputCenterKey: mid]).cropped(to: all)
        case "halftone": return i.applyingFilter("CICMYKHalftone", parameters: [kCIInputWidthKey: max(2, e.number("size", 8) * s), kCIInputCenterKey: mid])
        case "grain":
            let k = CIFilter(name: "CIRandomGenerator")!.outputImage!.transformed(by: CGAffineTransform(translationX: -(t * 7919).truncatingRemainder(dividingBy: 997).rounded(), y: -(t * 6101).truncatingRemainder(dividingBy: 991).rounded())).cropped(to: all)
            let grey = k.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: 0.33, y: 0.33, z: 0.33, w: 0), "inputGVector": CIVector(x: 0.33, y: 0.33, z: 0.33, w: 0), "inputBVector": CIVector(x: 0.33, y: 0.33, z: 0.33, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBiasVector": CIVector(x: 0, y: 0, z: 0, w: min(1, a * 0.4))])
            return grey.applyingFilter("CISoftLightBlendMode", parameters: [kCIInputBackgroundImageKey: i]).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: i])
        case "vignette": return i.applyingFilter("CIVignetteEffect", parameters: [kCIInputCenterKey: mid, kCIInputRadiusKey: max(all.width, all.height) * e.number("size", 0.55), kCIInputIntensityKey: a])
        case "split":
            // Red and blue pulled apart, as in a cheap lens.
            let d = e.number("size", 8) * s, q = e.number("angle", 0) * .pi / 180
            func only(_ r: Double, _ g: Double, _ b: Double, _ by: Double) -> CIImage { i.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: r, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: g, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: b, w: 0)]).transformed(by: CGAffineTransform(translationX: cos(q) * by, y: sin(q) * by)) }
            return only(1, 0, 0, d).applyingFilter("CILightenBlendMode", parameters: [kCIInputBackgroundImageKey: only(0, 1, 0, 0).applyingFilter("CILightenBlendMode", parameters: [kCIInputBackgroundImageKey: only(0, 0, 1, -d)])])
        case "rays": return i.applyingFilter("CIZoomBlur", parameters: [kCIInputCenterKey: CIVector(x: all.width * e.number("x", 0.5), y: all.height * (1 - e.number("y", 0.5))), kCIInputAmountKey: e.number("size", 20) * s]).applyingFilter("CIAdditionCompositing", parameters: [kCIInputBackgroundImageKey: i])
        case "bulge": return i.clampedToExtent().applyingFilter("CIBumpDistortion", parameters: [kCIInputCenterKey: CIVector(x: all.width * e.number("x", 0.5), y: all.height * (1 - e.number("y", 0.5))), kCIInputRadiusKey: e.number("size", 300) * s, kCIInputScaleKey: e.number("amount", 0.5, -2...2)]).cropped(to: all)
        case "twirl": return i.clampedToExtent().applyingFilter("CITwirlDistortion", parameters: [kCIInputCenterKey: mid, kCIInputRadiusKey: e.number("size", 400) * s, kCIInputAngleKey: e.number("angle", 90) * .pi / 180]).cropped(to: all)
        case "ripple":
            return i.clampedToExtent().applyingFilter("CITorusLensDistortion", parameters: [kCIInputCenterKey: CIVector(x: all.width * e.number("x", 0.5), y: all.height * (1 - e.number("y", 0.5))), kCIInputRadiusKey: max(1, t * e.number("speed", 900) * s), kCIInputWidthKey: e.number("size", 90) * s, kCIInputRefractionKey: 1 + a]).cropped(to: all)
        case "posterize": return i.applyingFilter("CIColorPosterize", parameters: ["inputLevels": e.number("levels", 5, 2...64)])
        case "mono": return i.applyingFilter("CIColorMonochrome", parameters: [kCIInputColorKey: CIColor(red: 0.95, green: 0.93, blue: 0.9), kCIInputIntensityKey: min(1, a * 2)])
        case "invert": return i.applyingFilter("CIColorInvert")
        case "edges": return i.applyingFilter("CIEdges", parameters: [kCIInputIntensityKey: a * 10]).applyingFilter("CISourceAtopCompositing", parameters: [kCIInputBackgroundImageKey: i])
        default: return i
        }
    }
}
