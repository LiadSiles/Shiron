package app.shiron.audio

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * A recording's acoustic fingerprint (0.22.0): one 32-bit code per ~1/8 s, from which notes
 * sound and how the sound changes — not from the file's bytes — so the same recording
 * compressed again, or in another format, gives nearly the same codes (core/fingerprint.ts
 * compares them, to tell a song she already has). The same steps as ios/Core/Fingerprinter.swift;
 * change both, and both tests.
 *
 * Fed 44.1 kHz mono samples; works at 11 025 Hz (an average of every 4). Each frame of 4096
 * samples (Hann window, FFT) gives the power of the 12 pitch classes (55–3520 Hz, octaves
 * folded) and of 8 bands (100–4000 Hz). The code of a frame compares it with the three before
 * it: bits 0–11 — a pitch class grew; 12–23 — a pitch class is louder than the next one up;
 * 24–31 — a band grew. Near silence gives 0.
 */
class Fingerprinter {
  companion object {
    const val FRAME = 4096
    const val HOP = 1365
    const val RATE = 11_025.0
    private const val SILENCE = 1e-8
    private val window = DoubleArray(FRAME) { 0.5 - 0.5 * cos(2 * PI * it / (FRAME - 1)) }
    /** For each FFT bin, its pitch class (or -1) and band (or -1). */
    private val pitchOf = IntArray(FRAME / 2) { k ->
      val f = k * RATE / FRAME
      if (f < 55 || f >= 3520) -1 else ((((69 + 12 * log2(f / 440)).roundToInt()) % 12) + 12) % 12
    }
    private val bandOf = IntArray(FRAME / 2) { k ->
      val f = k * RATE / FRAME
      (0 until 8).firstOrNull { j -> f >= 100 * 40.0.pow(j / 8.0) && f < 100 * 40.0.pow((j + 1) / 8.0) } ?: -1
    }
    private val fft = Fft(FRAME)
  }

  private val pending = DoubleArray(FRAME)
  private var filled = 0
  private var sum = 0.0
  private var summed = 0
  private val chroma = ArrayDeque<DoubleArray>()
  private val bands = ArrayDeque<DoubleArray>()
  private val silent = ArrayDeque<Boolean>()
  private val out = ArrayList<Int>()

  val codes: IntArray get() = out.toIntArray()

  fun feed(samples: FloatArray) {
    for (s in samples) {
      sum += s.toDouble()
      if (++summed == 4) {
        pending[filled++] = sum / 4
        sum = 0.0
        summed = 0
        if (filled == FRAME) {
          analyse()
          System.arraycopy(pending, HOP, pending, 0, FRAME - HOP)
          filled = FRAME - HOP
        }
      }
    }
  }

  private fun analyse() {
    val re = DoubleArray(FRAME)
    val im = DoubleArray(FRAME)
    var meanSquare = 0.0
    for (n in 0 until FRAME) {
      meanSquare += pending[n] * pending[n]
      re[n] = pending[n] * window[n]
    }
    meanSquare /= FRAME
    fft.transform(re, im)
    val c = DoubleArray(12)
    val b = DoubleArray(8)
    for (k in 1 until FRAME / 2) {
      val p = re[k] * re[k] + im[k] * im[k]
      if (pitchOf[k] >= 0) c[pitchOf[k]] += p
      if (bandOf[k] >= 0) b[bandOf[k]] += p
    }
    val total = c.sum()
    if (total > 0) for (k in 0 until 12) c[k] /= total
    chroma.addLast(c)
    bands.addLast(DoubleArray(8) { ln(b[it] + 1e-12) })
    silent.addLast(meanSquare < SILENCE)
    val t = chroma.size - 1
    if (t < 3) return
    if (silent[t] && silent[t - 1]) {
      out.add(0)
    } else {
      var code = 0
      for (k in 0 until 12) {
        if (chroma[t][k] + chroma[t - 1][k] - chroma[t - 2][k] - chroma[t - 3][k] > 0.02) code = code or (1 shl k)
        var here = 0.0
        var up = 0.0
        for (i in 0 until 4) {
          here += chroma[t - i][k]
          up += chroma[t - i][(k + 1) % 12]
        }
        if (here - up > 0.01) code = code or (1 shl (12 + k))
      }
      for (j in 0 until 8) {
        if (bands[t][j] + bands[t - 1][j] - bands[t - 2][j] - bands[t - 3][j] > 0.5) code = code or (1 shl (24 + j))
      }
      out.add(code)
    }
    // Only the last four frames are compared: keep no more.
    if (chroma.size > 4) {
      chroma.removeFirst()
      bands.removeFirst()
      silent.removeFirst()
    }
  }
}

/** An in-place radix-2 FFT of one size (a power of two), its tables made once. */
class Fft(private val size: Int) {
  private val cosines = DoubleArray(size / 2) { cos(-2 * PI * it / size) }
  private val sines = DoubleArray(size / 2) { sin(-2 * PI * it / size) }
  private val reversed = IntArray(size).also { r ->
    val bits = Integer.numberOfTrailingZeros(size)
    for (i in 0 until size) {
      var x = 0
      for (b in 0 until bits) x = (x shl 1) or ((i shr b) and 1)
      r[i] = x
    }
  }

  fun transform(re: DoubleArray, im: DoubleArray) {
    for (i in 0 until size) {
      val j = reversed[i]
      if (i < j) {
        re[i] = re[j].also { re[j] = re[i] }
        im[i] = im[j].also { im[j] = im[i] }
      }
    }
    var len = 2
    while (len <= size) {
      val step = size / len
      var start = 0
      while (start < size) {
        for (k in 0 until len / 2) {
          val wr = cosines[k * step]
          val wi = sines[k * step]
          val a = start + k
          val b = a + len / 2
          val xr = re[b] * wr - im[b] * wi
          val xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
        start += len
      }
      len = len shl 1
    }
  }
}
