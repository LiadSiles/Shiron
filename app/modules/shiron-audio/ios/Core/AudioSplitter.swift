import AVFoundation

/**
 * Cuts a converted song (.m4a) without re-encoding: one part she keeps (`cut`, owner: the
 * start and end of a recording trimmed by hand, 0.22.0), or consecutive parts for transcription
 * (`split`). Speech-to-text models drop the rest of a song after a long instrumental stretch,
 * or stop early on long audio; part by part, every stretch is listened to (owner: lyrics must
 * be transcribed to the end). The last part absorbs a short tail rather than leaving a sliver.
 */
public enum AudioSplitter {
  public static func split(input: URL, outputDir: URL, chunkSec: Double) throws -> [URL] {
    guard chunkSec > 0 else { throw AudioProcessingError.failed("chunk length must be positive") }
    let asset = AVURLAsset(url: input)
    let duration = try length(of: asset)
    try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)
    let tail = min(5, chunkSec / 4)
    var parts: [URL] = []
    var start = 0.0
    while start < duration - 0.05 {
      var end = min(duration, start + chunkSec)
      if duration - end < tail { end = duration }
      let out = outputDir.appendingPathComponent("part-\(parts.count).m4a")
      try export(asset, from: start, to: end, into: out, what: "split part \(parts.count)")
      parts.append(out)
      start = end
    }
    return parts
  }

  /// `from`…`to` seconds of `input` into `output` (.m4a); the range is kept within the song.
  public static func cut(input: URL, output: URL, from: Double, to: Double) throws {
    let asset = AVURLAsset(url: input)
    let duration = try length(of: asset)
    let start = max(0, min(from, duration))
    let end = max(start, min(to, duration))
    guard end - start > 0.05 else { throw AudioProcessingError.failed("cut is empty") }
    try export(asset, from: start, to: end, into: output, what: "cut")
  }

  private static func length(of asset: AVAsset) throws -> Double {
    let duration = CMTimeGetSeconds(asset.duration)
    guard duration.isFinite, duration > 0 else { throw AudioProcessingError.noAudio }
    return duration
  }

  private static func export(_ asset: AVAsset, from start: Double, to end: Double, into out: URL, what: String) throws {
    try? FileManager.default.removeItem(at: out)
    guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else {
      throw AudioProcessingError.failed("no export session")
    }
    export.outputURL = out
    export.outputFileType = .m4a
    export.timeRange = CMTimeRange(
      start: CMTime(seconds: start, preferredTimescale: 44_100),
      end: CMTime(seconds: end, preferredTimescale: 44_100))
    let done = DispatchSemaphore(value: 0)
    export.exportAsynchronously { done.signal() }
    done.wait()
    guard export.status == .completed else {
      throw AudioProcessingError.failed("\(what): \(export.error?.localizedDescription ?? "export failed")")
    }
  }
}
