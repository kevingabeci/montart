import AVFoundation
import XCTest
@testable import MontartUI

final class LoadingTests: XCTestCase {
    func testVideosComeFromThisMacAndPullInNothingElse() throws {
        for address in ["https://example.com/a.mp4", "http://127.0.0.1/a.mp4", "rtsp://host/a"] {
            XCTAssertThrowsError(try movieAsset(URL(string: address)!), address)
        }
        XCTAssertEqual(try movieAsset(URL(fileURLWithPath: "/tmp/a.mov")).referenceRestrictions, .forbidAll)
    }
    func testTheAppAsksForNoNetwork() throws {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../tools/Montart.entitlements").standardizedFileURL
        let keys = try XCTUnwrap(PropertyListSerialization.propertyList(from: Data(contentsOf: file), format: nil) as? [String: Any]).keys
        XCTAssertTrue(keys.contains("com.apple.security.app-sandbox"))
        XCTAssertFalse(keys.contains { $0.contains("network") })
    }
}
