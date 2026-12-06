package app.shiron.audio

import android.net.Uri
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class ShironAudioModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShironAudio")

    // Async functions run off the JS thread; a few seconds for a typical song.
    AsyncFunction("processAsync") { inputUri: String, outputUri: String ->
      val input = fileOf(inputUri)
      val output = fileOf(outputUri)
      try {
        AudioProcessor.process(input, output).toMap()
      } catch (e: Exception) {
        output.delete() // no half-written .m4a left behind
        throw audioError(e)
      }
    }

    // Consecutive parts of a converted song, for transcription part by part (AudioSplitter).
    AsyncFunction("splitAsync") { inputUri: String, outputDirUri: String, chunkSec: Double ->
      try {
        AudioSplitter.split(fileOf(inputUri), fileOf(outputDirUri), chunkSec).map { Uri.fromFile(it).toString() }
      } catch (e: Exception) {
        throw audioError(e)
      }
    }

    // The acoustic fingerprint of a converted song (.m4a) from before fingerprints (Fingerprinter).
    AsyncFunction("fingerprintAsync") { inputUri: String ->
      try {
        AudioProcessor.fingerprint(fileOf(inputUri), appContext.cacheDirectory).toList()
      } catch (e: Exception) {
        throw audioError(e)
      }
    }

    // One part of a converted song she keeps, without re-encoding (AudioSplitter.cut).
    AsyncFunction("cutAsync") { inputUri: String, outputUri: String, fromSec: Double, toSec: Double ->
      val output = fileOf(outputUri)
      try {
        AudioSplitter.cut(fileOf(inputUri), output, fromSec, toSec)
      } catch (e: Exception) {
        output.delete()
        throw audioError(e)
      }
    }

    // Keep saving/processing alive in the background (WorkService); the JS side calls these when
    // the processing queue starts and when it is empty again.
    Function("startBackgroundWork") { text: String ->
      appContext.reactContext?.let { WorkService.start(it, text) }
      Unit
    }
    Function("stopBackgroundWork") {
      WorkService.stop()
      Unit
    }

    // "שיתוף": copies of songs (cache/share/) and/or text to the system share sheet (SongSharer).
    AsyncFunction("shareFilesAsync") { uris: List<String>, mimeType: String, text: String?, title: String ->
      try {
        SongSharer.share(appContext.throwingActivity, uris.map { fileOf(it) }, mimeType, text, title)
      } catch (e: CodedException) {
        throw e
      } catch (e: Exception) {
        throw CodedException("ERR_SHARE_FAILED", e.message ?: e.toString(), e)
      }
      Unit
    }
  }

  /**
   * Every failure with a code the app knows: ours as they are (a bad URI), the processor's own,
   * else anything unexpected (I/O, out of memory in a codec) as ERR_AUDIO_FAILED.
   */
  private fun audioError(e: Exception): CodedException = when (e) {
    is CodedException -> e
    is AudioProcessingException -> CodedException("ERR_AUDIO_${e.code}", e.message ?: e.toString(), e)
    else -> CodedException("ERR_AUDIO_FAILED", e.message ?: e.toString(), e)
  }

  private fun fileOf(uri: String): File {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file" || parsed.path == null) {
      throw CodedException("ERR_AUDIO_BAD_URI", "Expected a file:// URI, got $uri", null)
    }
    return File(parsed.path!!)
  }
}
