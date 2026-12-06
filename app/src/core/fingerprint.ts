/**
 * Telling a song she already has by its sound (owner, 0.22.0). The phone makes a recording's
 * fingerprint as it converts it (modules/shiron-audio Fingerprinter: a 32-bit code per ~1/8 s,
 * from which notes sound and how the sound changes); here two fingerprints are compared. The
 * same recording compressed again differs in a few bits per code; unrelated sound in about
 * half of them, by chance. Only a near-certain match counts — a duplicate left is a small
 * nuisance, a song lost is not — and nothing here deletes: the processor decides what to do.
 */

/** Codes per second (11 025 Hz, a code every 1365 samples). */
export const CODES_PER_SEC = 11_025 / 1365;
/** How far apart the two may start: the silence trimmed and the codecs differ by seconds. */
const MAX_SHIFT = Math.round(10 * CODES_PER_SEC);
/** Bits that differ, at most, for the same recording. Unrelated sound: about 0.5. */
export const SAME_BER = 0.12;
/** The shorter of the two must line up over this much of its sound. */
const SAME_OVERLAP = 0.9;
/** Lengths at least this close (a cut-down version is another song to her). */
const SAME_LENGTH = 0.85;
/** At least this many codes that aren't silence (~5 s), changing at least this often: a held
 *  tone or a near-silent recording says too little to tell anything apart. */
const MIN_SOUND = 40;
const MIN_CHANGE = 0.3;

function bitsSet(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** Whether a fingerprint carries enough changing sound to be compared at all. */
export function informative(codes: ArrayLike<number>): boolean {
  let sound = 0;
  let changes = 0;
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] === 0) continue;
    sound += 1;
    if (i > 0 && codes[i] !== codes[i - 1]) changes += 1;
  }
  return sound >= MIN_SOUND && changes / sound >= MIN_CHANGE;
}

/**
 * The best line-up of `b` against `a` within MAX_SHIFT: the share of differing bits there (`ber`)
 * and the share of the shorter one's sound it covered (`overlap`). Pairs silent on both sides
 * don't count. With `step` > 1 only every step-th code is looked at: a quick first look.
 */
export function compare(a: ArrayLike<number>, b: ArrayLike<number>, step = 1): { ber: number; overlap: number } {
  const sound = (c: ArrayLike<number>) => Array.prototype.filter.call(c, (x: number) => x !== 0).length;
  const shorter = Math.max(1, Math.min(sound(a), sound(b)));
  let best = { ber: 1, overlap: 0 };
  for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift++) {
    let pairs = 0;
    let diff = 0;
    for (let i = Math.max(0, shift); i < a.length && i - shift < b.length; i += step) {
      const x = a[i];
      const y = b[i - shift];
      if (x === 0 && y === 0) continue;
      pairs += 1;
      diff += bitsSet(x ^ y);
    }
    if (!pairs) continue;
    const ber = diff / (pairs * 32);
    if (ber < best.ber) best = { ber, overlap: (pairs * step) / shorter };
  }
  return best;
}

/**
 * Whether two lengths are close enough for the same recording. Also takes the lengths of the
 * stored text (proportional to the codes'), so most of a library is passed over undecoded.
 */
export const lengthsClose = (a: number, b: number): boolean => Math.min(a, b) / Math.max(a, b) >= SAME_LENGTH;

/** Whether `a` and `b` are the same recording, by the rules above. */
export function sameRecording(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (!lengthsClose(a.length, b.length) || !informative(a) || !informative(b)) return false;
  // A look at every 4th code first: unrelated sound (most of a library) is told at a quarter of the work.
  if (compare(a, b, 4).ber > 2 * SAME_BER) return false;
  const { ber, overlap } = compare(a, b);
  return ber <= SAME_BER && overlap >= SAME_OVERLAP;
}

/** Kept in the database as text: the codes as little-endian 32-bit words, in base64. */
export function encodeCodes(codes: ArrayLike<number>): string {
  const bytes = new Uint8Array(codes.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < codes.length; i++) view.setInt32(i * 4, codes[i], true);
  return toBase64(bytes);
}

export function decodeCodes(text: string): Int32Array {
  const bytes = fromBase64(text);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Int32Array.from({ length: Math.floor(bytes.length / 4) }, (_, i) => view.getInt32(i * 4, true));
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Each base64 character's value, by its char code (a search of B64 per character was slow on the phone). */
const B64_VALUE = new Uint8Array(128);
for (let i = 0; i < B64.length; i++) B64_VALUE[B64.charCodeAt(i)] = i;

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}

function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    acc = (acc << 6) | B64_VALUE[clean.charCodeAt(i) & 127];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out;
}
