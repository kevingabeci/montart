import XCTest
@testable import MontartUI

final class BrandTests: XCTestCase {
    private var riv: Data {
        get throws {
            try Data(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../Resources/montart.riv").standardizedFileURL)
        }
    }
    @MainActor func testTheRiveFileHasBothArtboardsAndEveryProperty() throws {
        for artboard in ["Bird", "Opening"] {
            let rive = try XCTUnwrap(BrandRive(artboard: artboard, fit: .contain, data: riv), artboard)
            let values = try XCTUnwrap(rive.values)
            for n in ["lookX", "lookY"] { XCTAssertNotNil(values.numberProperty(fromPath: n), n) }
            for n in ["busy", "bird", "quick", "hungry", "sleepy", "awake"] { XCTAssertNotNil(values.booleanProperty(fromPath: n), n) }
            for n in ["wave", "cheer", "gulp"] { XCTAssertNotNil(values.triggerProperty(fromPath: n), n) }
        }
        XCTAssertNil(BrandRive(artboard: "Nothing", fit: .contain, data: try riv))
        XCTAssertNil(BrandRive(artboard: "Bird", fit: .contain, data: Data("broken".utf8)))
    }
    @MainActor func testTheOpeningIsLongOnceThenShortAndNeverWithReduceMotion() throws {
        let name = "montart-test-\(UUID())", defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        XCTAssertNil(OpeningView.next(defaults, reduceMotion: true, available: true))
        XCTAssertEqual(OpeningView.next(defaults, reduceMotion: false, available: true), false)
        XCTAssertEqual(OpeningView.next(defaults, reduceMotion: false, available: true), true)
        XCTAssertNil(OpeningView.next(defaults, reduceMotion: false, available: false))
    }
}
