package app.shiron.audio

import android.media.MediaExtractor
import android.media.MediaFormat
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Runs the real decoder/encoder on the emulator against ../fixtures (same files as the Swift tests).
 * Every fixture: 1 s silence, 2 s tone at about -30 dBFS, 1 s silence → expect ~2.45 s out.
 */
@RunWith(AndroidJUnit4::class)
class AudioProcessorTest {
  private val ctx = InstrumentationRegistry.getInstrumentation().context
  private val dir = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir

  private val required = listOf(
    "voice-whatsapp.opus", "voice-60ms.ogg", "song.mp3", "memo.m4a", "tone.wav", "tone.flac",
    "tone-vorbis.ogg", "video.mp4", "video.mov", "video.3gp", "video.webm",
    // What Android can't read, through our FFmpeg build (FfmpegDecoder, libshironffmpeg.so).
    "tone.wma", "video.wmv", "video.mpg",
  )

  private fun copy(name: String): File {
    val f = File(dir, name)
    ctx.assets.open(name).use { input -> f.outputStream().use { input.copyTo(it) } }
    return f
  }

  @Test fun requiredFormats() {
    val failures = mutableListOf<String>()
    for (name in required) {
      val out = File(dir, "$name.m4a")
      try {
        val r = AudioProcessor.process(copy(name), out)
        Log.i("ShironAudioTest", "$name: ${r.durationSec} s, gain ${r.gainDb} dB")
        if (kotlin.math.abs(r.durationSec - 2.45) > 0.25) failures += "$name: duration ${r.durationSec}"
        if (r.gainDb <= 8) failures += "$name: gain ${r.gainDb}"
        val ex = MediaExtractor().apply { setDataSource(out.absolutePath) }
        val fmt = ex.getTrackFormat(0)
        if (fmt.getString(MediaFormat.KEY_MIME) != MediaFormat.MIMETYPE_AUDIO_AAC) failures += "$name: not AAC"
        if (fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) != 44_100) failures += "$name: rate"
        if (fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) != 1) failures += "$name: channels"
        ex.release()
      } catch (e: Exception) {
        failures += "$name: ${e.javaClass.simpleName}: ${e.message}"
      }
    }
    if (failures.isNotEmpty()) fail(failures.joinToString("\n"))
  }

  @Test fun mpegVideoIsReported() {
    // MPEG-PS with MP2 audio: supported by some Android builds only. Report, don't fail.
    try {
      val r = AudioProcessor.process(copy("video.mpeg"), File(dir, "mpeg.m4a"))
      Log.i("ShironAudioTest", "video.mpeg supported: ${r.durationSec} s")
    } catch (e: AudioProcessingException) {
      Log.w("ShironAudioTest", "video.mpeg not supported: ${e.message}")
    }
  }

  @Test fun notAudioIsRejected() {
    try {
      AudioProcessor.process(copy("not-audio.mp3"), File(dir, "bad.m4a"))
      fail("expected an exception")
    } catch (e: AudioProcessingException) {
      assertTrue(e.code in setOf("UNSUPPORTED", "NO_AUDIO", "CORRUPT"))
    }
  }

  @Test fun outputIsSmallerThanWav() {
    val out = File(dir, "wav.m4a")
    AudioProcessor.process(copy("tone.wav"), out)
    assertTrue(out.length() in 1_000 until 128_078)
    assertEquals(true, out.exists())
  }

  @Test fun cutKeepsTheRangeAsked() {
    val song = File(dir, "cut-song.m4a")
    AudioProcessor.process(copy("song.mp3"), song)
    val out = File(dir, "cut-part.m4a")
    AudioSplitter.cut(song, out, 0.5, 1.5)
    val length = durationSec(out)
    Log.i("ShironAudioTest", "cut 0.5–1.5 s: $length s")
    assertEquals(1.0, length, 0.1)
  }

  @Test fun splitPartsCoverTheWholeSong() {
    val song = File(dir, "split-song.m4a")
    val r = AudioProcessor.process(copy("song.mp3"), song)
    val parts = AudioSplitter.split(song, File(dir, "split-parts"), 1.0)
    val lengths = parts.map { durationSec(it) }
    Log.i("ShironAudioTest", "split ${r.durationSec} s into $lengths")
    assertEquals(3, parts.size)
    assertEquals(r.durationSec, lengths.sum(), 0.15)
  }

  /** Same expectations as the Swift FingerprinterTests: AAC keeps the fingerprint, another tune doesn't. */
  @Test fun fingerprintSameAfterCompressionAnotherMelodyNot() {
    val a = melody(7)
    val b = melody(99)
    val m4a = File(dir, "fp.m4a")
    val original = AudioProcessor.process(a, m4a).fingerprint
    val compressed = AudioProcessor.fingerprint(m4a, dir)
    val other = AudioProcessor.fingerprint(b, dir)
    val same = bestBer(original, compressed)
    val different = bestBer(original, other)
    Log.i("ShironAudioTest", "fingerprint ${original.size} codes; same after AAC $same, another melody $different, changing ${changing(original)}")
    assertTrue(original.size > 200)
    assertTrue("same $same", same < 0.12)
    assertTrue("different $different", different > 0.2) // 0.30 on iOS: two tunes of one scale, timbre and beat
    assertTrue(changing(original) > 0.3)
  }

  /** 30 s of a made-up tune as 16-bit WAV: notes of a scale, 0.3 s each, two overtones, a fade. */
  private fun melody(seed: Int): File {
    val rate = 44_100
    val note = (0.3 * rate).toInt()
    val scale = intArrayOf(0, 2, 4, 5, 7, 9, 11, 12, 14, 16)
    val pcm = java.nio.ByteBuffer.allocate(100 * note * 2).order(java.nio.ByteOrder.LITTLE_ENDIAN)
    var x = seed
    repeat(100) {
      x = x * 1_103_515_245 + 12_345
      val f = 261.63 * Math.pow(2.0, scale[((x ushr 16) % scale.size)] / 12.0)
      for (n in 0 until note) {
        val t = n.toDouble() / rate
        val envelope = minOf(1.0, t * 50) * Math.exp(-t * 3)
        val v = 0.3 * envelope * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.25 * Math.sin(6 * Math.PI * f * t))
        pcm.putShort((v.coerceIn(-1.0, 1.0) * 32767).toInt().toShort())
      }
    }
    val data = pcm.array()
    val header = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN).apply {
      put("RIFF".toByteArray()); putInt(36 + data.size); put("WAVE".toByteArray())
      put("fmt ".toByteArray()); putInt(16); putShort(1); putShort(1); putInt(rate); putInt(rate * 2); putShort(2); putShort(16)
      put("data".toByteArray()); putInt(data.size)
    }
    return File(dir, "melody-$seed.wav").apply { writeBytes(header.array() + data) }
  }

  /** The best share of differing bits over shifts of up to 10 s (as core/fingerprint compares). */
  private fun bestBer(a: IntArray, b: IntArray): Double {
    var best = 1.0
    for (shift in -80..80) {
      var pairs = 0
      var diff = 0
      for (i in maxOf(0, shift) until a.size) {
        if (i - shift >= b.size) break
        val p = a[i]
        val q = b[i - shift]
        if (p == 0 && q == 0) continue
        pairs++
        diff += Integer.bitCount(p xor q)
      }
      if (pairs > 0) best = minOf(best, diff.toDouble() / (pairs * 32))
    }
    return best
  }

  private fun changing(codes: IntArray): Double {
    val sound = codes.indices.filter { codes[it] != 0 }
    return sound.count { it > 0 && codes[it] != codes[it - 1] }.toDouble() / maxOf(1, sound.size)
  }

  private fun durationSec(file: File): Double = MediaExtractor().run {
    setDataSource(file.path)
    val us = getTrackFormat(0).getLong(MediaFormat.KEY_DURATION)
    release()
    us / 1_000_000.0
  }
}
