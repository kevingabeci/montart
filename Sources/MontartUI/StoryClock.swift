import Foundation

/// The playhead of the story cards, apart from the film's.
@MainActor final class StoryClock: ObservableObject {
    @Published var time = 0.0
    @Published private(set) var playing = false
    private var timer: Timer?
    func play(to end: Double) {
        if time >= end - 0.05 { time = 0 }
        let from = time, start = Date()
        playing = true
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 1 / 30, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.time = min(end, from - start.timeIntervalSinceNow)
                if self.time >= end { self.stop() }
            }
        }
    }
    func stop() { timer?.invalidate(); timer = nil; playing = false }
}
