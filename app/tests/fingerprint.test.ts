import { describe, expect, it } from 'vitest';
import { compare, decodeCodes, encodeCodes, informative, sameRecording } from '../src/core/fingerprint';

/** A made-up recording: `n` codes from a seeded generator, changing every code. */
function recording(n: number, seed: number): number[] {
  let x = seed;
  return Array.from({ length: n }, () => {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    return x | 1; // never 0 (silence)
  });
}

/** The same codes with `flips` random bits changed in each (a codec's small differences). */
function noisy(codes: number[], flips: number, seed: number): number[] {
  let x = seed;
  return codes.map((c) => {
    let v = c;
    for (let f = 0; f < flips; f++) {
      x = (Math.imul(x, 1664525) + 1013904223) | 0;
      v ^= 1 << ((x >>> 0) % 32);
    }
    return v === 0 ? 1 : v;
  });
}

describe('telling a recording by its sound', () => {
  const song = recording(600, 7);

  it('finds the same recording compressed again, started a little later', () => {
    const again = [0, 0, 0, ...noisy(song, 2, 3)]; // ~3 bits in 32 differ, 3 codes of silence first
    expect(sameRecording(song, again)).toBe(true);
    expect(compare(song, again).ber).toBeLessThan(0.1);
  });

  it('does not take another recording for it', () => {
    const other = recording(600, 99);
    expect(compare(song, other).ber).toBeGreaterThan(0.3); // the best of 161 line-ups of unrelated codes
    expect(sameRecording(song, other)).toBe(false);
  });

  it('keeps a version cut much shorter apart', () => {
    expect(sameRecording(song, song.slice(0, 300))).toBe(false);
  });

  it('does not compare what says too little', () => {
    const tone = Array.from({ length: 600 }, () => 0x00800001); // a held note: the same code throughout
    expect(informative(tone)).toBe(false);
    expect(sameRecording(tone, tone)).toBe(false);
    expect(informative(Array.from({ length: 600 }, () => 0))).toBe(false); // silence
    expect(informative(recording(20, 1))).toBe(false); // too short
  });

  it('keeps fingerprints as text and reads them back', () => {
    for (const codes of [song, [0, -1, 2147483647, -2147483648, 5]]) {
      expect(Array.from(decodeCodes(encodeCodes(codes)))).toEqual(codes);
    }
    expect(Array.from(decodeCodes(encodeCodes([])))).toEqual([]);
  });
});
