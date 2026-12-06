package app.shiron.audio

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.nio.ByteBuffer

/**
 * Cuts a converted song (.m4a) without re-encoding (same rules as
 * ios/Core/AudioSplitter.swift): one part she keeps (`cut`, owner: the start and end of a
 * recording trimmed by hand, 0.22.0), or consecutive parts for transcription (`split`) —
 * speech-to-text models drop the rest of a song after a long instrumental stretch, so every
 * stretch is sent on its own. The last part absorbs a short tail rather than leaving a sliver.
 */
object AudioSplitter {
  fun split(input: File, outputDir: File, chunkSec: Double): List<File> {
    require(chunkSec > 0) { "chunk length must be positive" }
    outputDir.mkdirs()
    val durationUs = Track(input).use { it.durationUs }
    val chunkUs = (chunkSec * 1_000_000).toLong()
    val tailUs = minOf(5_000_000L, chunkUs / 4)
    val parts = mutableListOf<File>()
    var start = 0L
    while (start < durationUs - 50_000) {
      var end = minOf(durationUs, start + chunkUs)
      if (durationUs - end < tailUs) end = durationUs
      val out = File(outputDir, "part-${parts.size}.m4a")
      if (copy(input, out, start, end)) parts.add(out)
      start = end
    }
    return parts
  }

  /** `fromSec`…`toSec` of `input` into `output` (.m4a); the range is kept within the song. */
  fun cut(input: File, output: File, fromSec: Double, toSec: Double) {
    val durationUs = Track(input).use { it.durationUs }
    val start = (fromSec * 1_000_000).toLong().coerceIn(0L, durationUs)
    val end = (toSec * 1_000_000).toLong().coerceIn(start, durationUs)
    if (end - start <= 50_000 || !copy(input, output, start, end)) {
      throw AudioProcessingException("FAILED", "cut is empty")
    }
  }

  /** The song's audio track, selected; closed with `use`. */
  private class Track(input: File) : AutoCloseable {
    val extractor = MediaExtractor()
    val format: MediaFormat
    val durationUs: Long

    init {
      try {
        extractor.setDataSource(input.path)
        val index = (0 until extractor.trackCount).firstOrNull {
          extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
        } ?: throw AudioProcessingException("NO_AUDIO", "No audio track")
        extractor.selectTrack(index)
        format = extractor.getTrackFormat(index)
        durationUs = format.getLong(MediaFormat.KEY_DURATION)
      } catch (e: Exception) {
        extractor.release()
        throw e
      }
    }

    override fun close() = extractor.release()
  }

  /** The samples from `startUs` (the frame at or before it) up to `endUs` into `out`; false if none. */
  private fun copy(input: File, out: File, startUs: Long, endUs: Long): Boolean = Track(input).use { track ->
    val extractor = track.extractor
    out.delete()
    extractor.seekTo(startUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    val muxer = MediaMuxer(out.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    val outTrack = muxer.addTrack(track.format)
    muxer.start()
    val buffer = ByteBuffer.allocate(1 shl 20)
    val info = MediaCodec.BufferInfo()
    val first = extractor.sampleTime
    var wrote = false
    var size = extractor.readSampleData(buffer, 0)
    while (size >= 0 && (extractor.sampleTime < endUs || endUs == track.durationUs)) {
      val flags = if (extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
      info.set(0, size, maxOf(0L, extractor.sampleTime - first), flags)
      muxer.writeSampleData(outTrack, buffer, info)
      wrote = true
      extractor.advance()
      size = extractor.readSampleData(buffer, 0)
    }
    if (wrote) muxer.stop()
    muxer.release()
    if (!wrote) out.delete()
    wrote
  }
}
