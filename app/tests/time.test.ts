import { describe, expect, it } from 'vitest';
import { durationWords, formatTime } from '../src/core/time';

describe('time format', () => {
  it('shows m:ss and h:mm:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65.7)).toBe('1:05');
    expect(formatTime(3725)).toBe('1:02:05');
    expect(formatTime(NaN)).toBe('0:00');
  });

  it('says a length in minutes and seconds', () => {
    expect(durationWords(185.4)).toBe('3 דקות ו־5 שניות');
    expect(durationWords(61)).toBe('דקה ושנייה');
    expect(durationWords(120)).toBe('2 דקות');
    expect(durationWords(42)).toBe('42 שניות');
    expect(durationWords(NaN)).toBe('0 שניות');
  });
});
