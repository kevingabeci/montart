import XCTest
@testable import MontartUI

final class VolumeTests: XCTestCase {
    func testALongFilmAtOneVolumeNeedsTwoKnots() {
        XCTAssertEqual(Builder.thin((0..<11_000).map { (Double($0), 0.8) }).count, 2)
    }
    func testFadesAndDipsStayWithinTolerance() {
        var list: [(Double, Double)] = []
        for i in 0..<4000 {
            let n = Double(i % 1000)
            let v: Double = n < 40 ? pow(10, -12 * n / 800) : 0.25
            list.append((Double(i), v))
        }
        let few = Builder.thin(list)
        XCTAssertLessThan(few.count, 100)
        var k = 0
        for (f, v) in list {
            while few[k + 1].0 < f { k += 1 }
            let (a, b) = (few[k], few[k + 1])
            let share: Double = (f - a.0) / (b.0 - a.0)
            let line: Double = a.1 + (b.1 - a.1) * share
            XCTAssertEqual(line, v, accuracy: 0.0031)
        }
    }
}
