import Foundation

/**
 * A recording's acoustic fingerprint (0.22.0): one 32-bit code per ~1/8 s, from which notes
 * sound and how the sound changes — not from the file's bytes — so the same recording
 * compressed again, or in another format, gives nearly the same codes (core/fingerprint.ts
 * compares them, to tell a song she already has). The same steps as Fingerprinter.kt; change
 * both, and both tests.
 *
 * Fed 44.1 kHz mono samples; works at 11 025 Hz (an average of every 4). Each frame of 4096
 * samples (Hann window, FFT) gives the power of the 12 pitch classes (55–3520 Hz, octaves
 * folded) and of 8 bands (100–4000 Hz). The code of a frame compares it with the three before
 * it: bits 0–11 — a pitch class grew; 12–23 — a pitch class is louder than the next one up;
 * 24–31 — a band grew. Near silence gives 0.
 */
public final class Fingerprinter {
  static let frame = 4096
  static let hop = 1365
  static let rate = 11_025.0
  private static let silence = 1e-8
  private static let window: [Double] = (0..<frame).map { 0.5 - 0.5 * cos(2 * Double.pi * Double($0) / Double(frame - 1)) }
  /// For each FFT bin, its pitch class (or -1) and band (or -1).
  private static let pitchOf: [Int] = (0..<frame / 2).map { k in
    let f = Double(k) * rate / Double(frame)
    guard f >= 55, f < 3520 else { return -1 }
    let note = Int((69 + 12 * log2(f / 440)).rounded())
    return ((note % 12) + 12) % 12
  }
  private static let bandOf: [Int] = (0..<frame / 2).map { k in
    let f = Double(k) * rate / Double(frame)
    for j in 0..<8 where f >= 100 * pow(40, Double(j) / 8) && f < 100 * pow(40, Double(j + 1) / 8) { return j }
    return -1
  }
  private static let fft = FFT(size: frame)

  private var pending: [Double] = []
  private var sum = 0.0
  private var summed = 0
  private var chroma: [[Double]] = []
  private var bands: [[Double]] = []
  private var silent: [Bool] = []
  public private(set) var codes: [Int32] = []

  public init() {}

  public func feed(_ samples: UnsafeBufferPointer<Float>) {
    for s in samples {
      sum += Double(s)
      summed += 1
      if summed == 4 {
        pending.append(sum / 4)
        sum = 0
        summed = 0
        if pending.count == Self.frame {
          analyse()
          pending.removeFirst(Self.hop)
        }
      }
    }
  }

  private func analyse() {
    var re = [Double](repeating: 0, count: Self.frame)
    var im = [Double](repeating: 0, count: Self.frame)
    var meanSquare = 0.0
    for n in 0..<Self.frame {
      meanSquare += pending[n] * pending[n]
      re[n] = pending[n] * Self.window[n]
    }
    meanSquare /= Double(Self.frame)
    Self.fft.transform(&re, &im)
    var c = [Double](repeating: 0, count: 12)
    var b = [Double](repeating: 0, count: 8)
    for k in 1..<Self.frame / 2 {
      let p = re[k] * re[k] + im[k] * im[k]
      if Self.pitchOf[k] >= 0 { c[Self.pitchOf[k]] += p }
      if Self.bandOf[k] >= 0 { b[Self.bandOf[k]] += p }
    }
    let total = c.reduce(0, +)
    if total > 0 { for k in 0..<12 { c[k] /= total } }
    chroma.append(c)
    bands.append(b.map { log($0 + 1e-12) })
    silent.append(meanSquare < Self.silence)
    let t = chroma.count - 1
    guard t >= 3 else { return }
    if silent[t] && silent[t - 1] {
      codes.append(0)
    } else {
      var code: UInt32 = 0
      for k in 0..<12 {
        if chroma[t][k] + chroma[t - 1][k] - chroma[t - 2][k] - chroma[t - 3][k] > 0.02 { code |= 1 << UInt32(k) }
        let here = (0..<4).reduce(0.0) { $0 + chroma[t - $1][k] }
        let up = (0..<4).reduce(0.0) { $0 + chroma[t - $1][(k + 1) % 12] }
        if here - up > 0.01 { code |= 1 << UInt32(12 + k) }
      }
      for j in 0..<8 where bands[t][j] + bands[t - 1][j] - bands[t - 2][j] - bands[t - 3][j] > 0.5 {
        code |= 1 << UInt32(24 + j)
      }
      codes.append(Int32(bitPattern: code))
    }
    // Only the last four frames are compared: keep no more.
    if chroma.count > 4 {
      chroma.removeFirst()
      bands.removeFirst()
      silent.removeFirst()
    }
  }
}

/// An in-place radix-2 FFT of one size (a power of two), its tables made once.
final class FFT {
  private let size: Int
  private let cosines: [Double]
  private let sines: [Double]
  private let reversed: [Int]

  init(size: Int) {
    self.size = size
    cosines = (0..<size / 2).map { cos(-2 * Double.pi * Double($0) / Double(size)) }
    sines = (0..<size / 2).map { sin(-2 * Double.pi * Double($0) / Double(size)) }
    let bits = Int(log2(Double(size)))
    reversed = (0..<size).map { i in (0..<bits).reduce(0) { ($0 << 1) | ((i >> $1) & 1) } }
  }

  func transform(_ re: inout [Double], _ im: inout [Double]) {
    for i in 0..<size where i < reversed[i] {
      re.swapAt(i, reversed[i])
      im.swapAt(i, reversed[i])
    }
    var len = 2
    while len <= size {
      let step = size / len
      for start in stride(from: 0, to: size, by: len) {
        for k in 0..<len / 2 {
          let wr = cosines[k * step], wi = sines[k * step]
          let a = start + k, b = a + len / 2
          let xr = re[b] * wr - im[b] * wi
          let xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
      }
      len <<= 1
    }
  }
}
