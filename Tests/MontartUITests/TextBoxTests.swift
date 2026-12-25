import XCTest
@testable import MontartCore
@testable import MontartUI

final class TextBoxTests: XCTestCase {
    /// The dashed box must go around the whole title, however long it is.
    @MainActor func testBoxHoldsTheWords() {
        let stage = CGSize(width: 888, height: 500)
        for words in ["Hi", "Three Parts of My Day", "A much longer title that has to wrap onto a second line of the picture"] {
            for style in TEXT_LOOKS.keys {
                let l = TEXT_LOOKS[style]!
                let drawn = Overlay.laid(words, share: l.size, weight: l.weight, boxed: l.boxed, in: stage).size
                let text = FilmText(id: "t", dur: 90, x: 0.5, y: 0.8, style: style, clip: "c", f: 0, text: words)
                let box = TextHandles.box(text, in: stage)
                XCTAssertGreaterThan(box.width, drawn.width, "\(style) \(words)")
                XCTAssertGreaterThan(box.height, drawn.height, "\(style) \(words)")
            }
        }
    }
}
