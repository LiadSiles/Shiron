import { describe, expect, it } from 'vitest';
import { cutPlan, movedHandle } from '../src/core/cut';

describe('cutting a song by hand', () => {
  it('keeps the handles inside the recording and apart', () => {
    const range = { from: 5, to: 30 };
    expect(movedHandle('from', -3, range, 40)).toEqual({ from: 0, to: 30 });
    expect(movedHandle('from', 29, range, 40)).toEqual({ from: 28, to: 30 });
    expect(movedHandle('to', 50, range, 40)).toEqual({ from: 5, to: 40 });
    expect(movedHandle('to', 6, range, 40)).toEqual({ from: 5, to: 7 });
  });

  it('says what saving does', () => {
    expect(cutPlan({ from: 0, to: 40 }, 40, null)).toBe('same');
    expect(cutPlan({ from: 0.05, to: 39.95 }, 40, { from: 3, to: 30, full: 40 })).toBe('whole');
    expect(cutPlan({ from: 3, to: 30 }, 40, { from: 3, to: 30, full: 40 })).toBe('same');
    expect(cutPlan({ from: 3, to: 39.95 }, 40, null)).toEqual({ from: 3, to: 40, full: 40 });
  });
});
