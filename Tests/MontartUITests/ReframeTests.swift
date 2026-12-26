@testable import MontartUI
import XCTest

final class ReframeTests: XCTestCase {
    func testStillPersonStandsStillAndCutsJump() {
        let seen = stride(from: 0, to: 60, by: 6).map { Reframe.Glance(f: $0, x: $0 < 30 ? 0.2 + Double($0 % 4) * 0.01 : 0.8, sure: 1) }
        let p = Reframe.path(seen, shots: [30], from: 0, to: 60, fps: 30)
        XCTAssertEqual(p.count, 60)
        XCTAssertEqual(Set(p[0..<30]).count, 1); XCTAssertEqual(p[29], 0.2, accuracy: 0.03); XCTAssertEqual(p[30], 0.8, accuracy: 0.001)
    }
    func testAWalkIsFollowedWithoutJumps() {
        let seen = stride(from: 0, through: 120, by: 6).map { Reframe.Glance(f: $0, x: 0.2 + 0.6 * Double($0) / 120, sure: 1) }
        let p = Reframe.path(seen, shots: [], from: 0, to: 121, fps: 30)
        XCTAssertLessThan(p[0], 0.4); XCTAssertGreaterThan(p[120], 0.6)
        XCTAssertLessThan(zip(p, p.dropFirst()).map { abs($1 - $0) }.max()!, 0.02)
    }
    func testAFaceCountsMoreThanAGuessAndNothingSeenIsTheMiddle() {
        let seen = [Reframe.Glance(f: 0, x: 0.9, sure: 0.3), .init(f: 6, x: 0.3, sure: 1), .init(f: 12, x: 0.9, sure: 0.3)]
        XCTAssertEqual(Reframe.path(seen, shots: [], from: 0, to: 20, fps: 30)[10], 0.3)
        XCTAssertEqual(Reframe.path([], shots: [], from: 0, to: 3, fps: 30), [0.5, 0.5, 0.5])
    }
}
