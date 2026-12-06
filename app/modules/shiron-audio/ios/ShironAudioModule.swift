import ExpoModulesCore
import UIKit
#if SHIRON_FFMPEG
import ShironFFmpeg
#endif

public class ShironAudioModule: Module {
  /// Extra time iOS grants after she leaves the app (about 30 s), so a song being saved or
  /// converted finishes instead of stopping halfway. Longer work resumes later through
  /// expo-background-task, or when she opens the app.
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  /// A file:// URL, or the app's "bad URI" error.
  private static func fileURL(_ uri: String) throws -> URL {
    guard let url = URL(string: uri), url.isFileURL else {
      throw Exception(name: "ShironAudio", description: "Expected file:// URIs", code: "ERR_AUDIO_BAD_URI")
    }
    return url
  }

  private static func fileURLs(_ first: String, _ second: String) throws -> (URL, URL) {
    (try fileURL(first), try fileURL(second))
  }

  /// Every failure with a code the app knows (ERR_AUDIO_<code>, else ERR_AUDIO_FAILED).
  private static func audioError(_ error: Error) -> Exception {
    let code = (error as? AudioProcessingError)?.code ?? "FAILED"
    return Exception(
      name: "ShironAudio", description: (error as? LocalizedError)?.errorDescription ?? error.localizedDescription,
      code: "ERR_AUDIO_\(code)")
  }

  public func definition() -> ModuleDefinition {
    Name("ShironAudio")

    // Runs on the module's background queue; a few seconds for a typical song.
    AsyncFunction("processAsync") { (inputUri: String, outputUri: String) -> [String: Any] in
      let (input, output) = try Self.fileURLs(inputUri, outputUri)
      do {
        return try Self.process(input: input, output: output).dictionary
      } catch {
        // No half-written .m4a left behind, and every failure carries a code the app knows.
        try? FileManager.default.removeItem(at: output)
        throw Self.audioError(error)
      }
    }

    // Consecutive parts of a converted song, for transcription part by part (AudioSplitter).
    AsyncFunction("splitAsync") { (inputUri: String, outputDirUri: String, chunkSec: Double) -> [String] in
      let (input, dir) = try Self.fileURLs(inputUri, outputDirUri)
      do {
        return try AudioSplitter.split(input: input, outputDir: dir, chunkSec: chunkSec).map { $0.absoluteString }
      } catch {
        throw Self.audioError(error)
      }
    }

    // The acoustic fingerprint of a converted song (.m4a) from before fingerprints (Fingerprinter).
    AsyncFunction("fingerprintAsync") { (inputUri: String) -> [Int] in
      let input = try Self.fileURL(inputUri)
      do {
        return try AudioProcessor.fingerprint(input: input, scratchDir: FileManager.default.temporaryDirectory).map { Int($0) }
      } catch {
        throw Self.audioError(error)
      }
    }

    // One part of a converted song she keeps, without re-encoding (AudioSplitter.cut).
    AsyncFunction("cutAsync") { (inputUri: String, outputUri: String, fromSec: Double, toSec: Double) in
      let (input, output) = try Self.fileURLs(inputUri, outputUri)
      do {
        try AudioSplitter.cut(input: input, output: output, from: fromSec, to: toSec)
      } catch {
        try? FileManager.default.removeItem(at: output)
        throw Self.audioError(error)
      }
    }

    Function("startBackgroundWork") { (_: String) in
      DispatchQueue.main.async { self.beginBackgroundTime() }
    }

    Function("stopBackgroundWork") {
      DispatchQueue.main.async { self.endBackgroundTime() }
    }

    // The copy of a song that is shared out (AacExporter): plain .aac, not an .m4a that
    // WhatsApp takes for a video.
    AsyncFunction("shareableCopyAsync") { (inputUri: String, outputUri: String) in
      let (input, output) = try Self.fileURLs(inputUri, outputUri)
      do {
        try AacExporter.export(input: input, output: output)
      } catch {
        throw Self.audioError(error)
      }
    }

    // "שיתוף" of a song, a list or a category: the songs' copies (cache/share/) and the YouTube
    // links as text, in one system share sheet. Returns once the sheet is up.
    AsyncFunction("shareFilesAsync") { (uris: [String], _: String, text: String?, _: String) in
      var items: [Any] = uris.compactMap { URL(string: $0) }
      if let text = text, !text.isEmpty { items.append(text) }
      guard let screen = self.appContext?.utilities?.currentViewController() else {
        throw Exception(name: "ShironShare", description: "No screen to show the share sheet on", code: "ERR_SHARE_FAILED")
      }
      let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
      if let popover = sheet.popoverPresentationController { // iPad: anchored at the bottom middle
        popover.sourceView = screen.view
        popover.sourceRect = CGRect(x: screen.view.bounds.midX, y: screen.view.bounds.maxY, width: 0, height: 0)
      }
      screen.present(sheet, animated: true)
    }.runOnQueue(.main)

    // Whether the share extension can hand files to the app on this install: the App Group the
    // signature grants (Sideloadly with a free Apple ID may grant none). Same lookup as the
    // share extension (patches/expo-share-intent); shown in Settings and the technical log.
    Function("appGroupStatus") { () -> [String: Any] in
      let declared = Bundle.main.object(forInfoDictionaryKey: "AppGroupIdentifier") as? String
      let alt = Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String] ?? []
      let provisioned = Self.provisionedAppGroups()
      let granted = ([declared].compactMap { $0 } + alt + provisioned).first {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) != nil
      }
      var status: [String: Any] = ["alt": alt, "provisioned": provisioned]
      if let declared = declared { status["declared"] = declared }
      if let granted = granted { status["granted"] = granted }
      return status
    }
  }

  /// iOS's own decoders first; what they can't read (WMA/WMV, MPG, AVI, MKV…) goes through our
  /// FFmpeg build (native/ffmpeg) to a temporary WAV, which is then converted as usual.
  private static func process(input: URL, output: URL) throws -> ProcessResult {
    do {
      return try AudioProcessor.process(input: input, output: output)
    } catch let error as AudioProcessingError where error.code != "TOO_LONG" {
      #if SHIRON_FFMPEG
      let wav = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).wav")
      defer { try? FileManager.default.removeItem(at: wav) }
      let code = shiron_ffmpeg_to_wav(input.path, wav.path)
      if code == -6 { throw AudioProcessingError.tooLong }
      guard code == 0 else { throw error } // FFmpeg can't either: the platform's reason stands
      return try AudioProcessor.process(input: wav, output: output)
      #else
      throw error
      #endif
    }
  }

  /// The groups in the app's embedded.mobileprovision (a signed plist); none on the simulator.
  private static func provisionedAppGroups() -> [String] {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
      let data = try? Data(contentsOf: url),
      let start = data.range(of: Data("<?xml".utf8)),
      let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
      let plist = try? PropertyListSerialization.propertyList(
        from: data.subdata(in: start.lowerBound..<end.upperBound), format: nil) as? [String: Any],
      let entitlements = plist["Entitlements"] as? [String: Any]
    else { return [] }
    return entitlements["com.apple.security.application-groups"] as? [String] ?? []
  }

  private func beginBackgroundTime() {
    guard backgroundTask == .invalid else { return }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "shiron-new-songs") { [weak self] in
      self?.endBackgroundTime() // time is up: iOS suspends the app; the work resumes later
    }
  }

  private func endBackgroundTime() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }
}
