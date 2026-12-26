// Finds the beat of a piece of music from how loud each hundredth of a second is.
import Foundation

public enum Beats {
    /// Seconds at which the beat falls; empty when there is no steady one. `peaks` are the loudest samples of each hundredth.
    public static func find(_ peaks: [Float]) -> [Double] {
        let n = peaks.count
        if n < 400 || n > 1_500_000 { return [] }
        // What matters is where it gets louder, against how loud it was just before.
        let level = peaks.map { Double(log(1 + 60 * max(0, $0))) }
        var rise = [Double](repeating: 0, count: n)
        for i in 3..<n { rise[i] = max(0, level[i] - (level[i - 1] + level[i - 2] + level[i - 3]) / 3) }
        // Taken against its surroundings, so a quiet verse counts as much as a loud chorus.
        var sum = 0.0, square = 0.0, flat = [Double](repeating: 0, count: n)
        let half = 150
        for i in 0..<n + half {
            if i < n { sum += rise[i]; square += rise[i] * rise[i] }
            if i > half * 2 { sum -= rise[i - half * 2 - 1]; square -= rise[i - half * 2 - 1] * rise[i - half * 2 - 1] }
            let at = i - half
            if at >= 0, at < n {
                let count = Double(min(n - 1, i) - max(0, i - half * 2) + 1), mean = sum / count, spread = max(1e-9, square / count - mean * mean).squareRoot()
                flat[at] = spread < 0.01 ? 0 : max(0, (rise[at] - mean) / spread)
            }
        }
        // A rise is a few hundredths wide.
        var on = flat
        for i in 1..<n - 1 { on[i] = flat[i - 1] * 0.5 + flat[i] + flat[i + 1] * 0.5 }
        let energy = on.reduce(0) { $0 + $1 * $1 }
        if energy < 1 { return [] }

        // How far apart: 60 to 200 a minute, with a liking for about 120, looked at over at most four minutes.
        let part = min(n, 24_000)
        func alike(_ lag: Int) -> Double { var s = 0.0; for i in lag..<part { s += on[i] * on[i - lag] }; return s / Double(part - lag) }
        let own = on.prefix(part).reduce(0) { $0 + $1 * $1 } / Double(part)
        var best = 0, top = 0.0
        for lag in 30...100 {
            let bend = log2(Double(lag) / 50), score = (alike(lag) + 0.5 * alike(lag * 2)) * exp(-0.5 * bend * bend)
            if score > top { top = score; best = lag }
        }
        if best == 0 || alike(best) < own * 0.12 { return [] }

        // The chain of beats that lands on the most rises while keeping its step.
        let gap = Double(best)
        var score = on, from = [Int](repeating: -1, count: n)
        for i in 0..<n {
            let a = i - best * 2, b = i - best / 2
            if b < 0 { continue }
            var high = 0.0, k = -1
            for j in max(0, a)...b {
                let off = log(Double(i - j) / gap), s = score[j] - 100 * off * off
                if s > high { high = s; k = j }
            }
            score[i] = on[i] + high; from[i] = k
        }
        guard var at = (max(0, n - best)..<n).max(by: { score[$0] < score[$1] }) else { return [] }
        var out: [Double] = []
        while at >= 0 { out.append(Double(at) / 100); at = from[at] }
        return out.reversed()
    }
}
