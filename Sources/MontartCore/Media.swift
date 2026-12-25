// The few facts about a video that the edit rules rest on, checked once for any file.
import Foundation

/// `rate` is what the file claims. It is held to 1...240 once, and that one value is used for the
/// length check, the stored rate and the frame count.
public func mediaFacts(rate: Double, duration: Double, width: Double, height: Double) throws -> (fps: Double, frames: Int) {
    let fps = rate.isFinite && rate > 0 ? min(240, max(1, rate)) : 30
    guard duration.isFinite, duration > 0 else { throw EditError("that video has no length") }
    guard duration * fps <= Double(MAX_FRAMES), abs(width) >= 2, abs(width) <= 16384, abs(height) >= 2, abs(height) <= 16384 else {
        throw EditError("that video is too long or too large for Montart")
    }
    return (fps, max(1, jsRound(duration * fps)))
}
