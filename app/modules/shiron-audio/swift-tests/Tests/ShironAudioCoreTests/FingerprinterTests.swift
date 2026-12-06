import AVFoundation
import XCTest
@testable import ShironAudioCore

/// The same recording, compressed to AAC, keeps nearly the same fingerprint; another melody
/// doesn't (the rules core/fingerprint.ts decides with; same expectations as the Android test).
final class FingerprinterTests: XCTestCase {
  let tmp = FileManager.default.temporaryDirectory

  func testSameRecordingAfterCompressionAnotherMelodyNot() throws {
    let a = try melody(seed: 7)
    let b = try melody(seed: 99)
    let m4a = tmp.appendingPathComponent("fp-\(UUID().uuidString).m4a")
    let original = try AudioProcessor.process(input: a, output: m4a).fingerprint
    let compressed = try AudioProcessor.fingerprint(input: m4a, scratchDir: tmp)
    let other = try AudioProcessor.fingerprint(input: b, scratchDir: tmp)
    let same = bestBer(original, compressed)
    let different = bestBer(original, other)
    print("::notice::fingerprint \(original.count) codes; same after AAC \(String(format: "%.3f", same)), another melody \(String(format: "%.3f", different)), changing \(String(format: "%.2f", changing(original)))")
    XCTAssertGreaterThan(original.count, 200)
    XCTAssertLessThan(same, 0.12)
    XCTAssertGreaterThan(different, 0.2) // 0.30 seen: two tunes of one scale, timbre and beat (rule: same ≤ 0.12)
    XCTAssertGreaterThan(changing(original), 0.3)
  }

  /// 30 s of a made-up tune: notes of a scale, 0.3 s each, with two overtones and a fade.
  private func melody(seed: UInt32) throws -> URL {
    let url = tmp.appendingPathComponent("melody-\(seed)-\(UUID().uuidString).wav")
    let rate = 44_100.0
    let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false)!
    let file = try AVAudioFile(forWriting: url, settings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
    ])
    let scale = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16]
    var x = seed
    let note = Int(0.3 * rate)
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(note))!
    for _ in 0..<100 {
      x = x &* 1_103_515_245 &+ 12_345
      let f = 261.63 * pow(2, Double(scale[Int((x >> 16) % UInt32(scale.count))]) / 12)
      let out = buffer.floatChannelData![0]
      for n in 0..<note {
        let t = Double(n) / rate
        let envelope = min(1, t * 50) * exp(-t * 3)
        out[n] = Float(0.3 * envelope * (sin(2 * .pi * f * t) + 0.5 * sin(4 * .pi * f * t) + 0.25 * sin(6 * .pi * f * t)))
      }
      buffer.frameLength = AVAudioFrameCount(note)
      try file.write(from: buffer)
    }
    return url
  }

  /// The best share of differing bits over shifts of up to 10 s (as core/fingerprint compares).
  private func bestBer(_ a: [Int32], _ b: [Int32]) -> Double {
    var best = 1.0
    for shift in -80...80 {
      var pairs = 0
      var diff = 0
      for i in max(0, shift)..<a.count where i - shift < b.count {
        let p = a[i], q = b[i - shift]
        if p == 0 && q == 0 { continue }
        pairs += 1
        diff += (p ^ q).nonzeroBitCount
      }
      if pairs > 0 { best = min(best, Double(diff) / Double(pairs * 32)) }
    }
    return best
  }

  private func changing(_ codes: [Int32]) -> Double {
    let sound = codes.indices.filter { codes[$0] != 0 }
    let changes = sound.filter { $0 > 0 && codes[$0] != codes[$0 - 1] }
    return Double(changes.count) / Double(max(1, sound.count))
  }
}
