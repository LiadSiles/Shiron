import { describe, expect, it } from 'vitest';
import { cutPlan, grabbedHandle, movedHandle } from '../src/core/cut';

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

  it('takes the nearer handle, or the one the finger moves toward when they overlap', () => {
    expect(grabbedHandle(6, { from: 5, to: 30 }, 2, 0)).toBe('from');
    expect(grabbedHandle(25, { from: 5, to: 30 }, 2, 0)).toBe('to');
    // A 2-second cut of a 3-hour song: both handles under the finger.
    const tight = { from: 5000, to: 5002 };
    expect(grabbedHandle(5001, tight, 60, 0)).toBeNull();
    expect(grabbedHandle(5001, tight, 60, -3)).toBe('from');
    expect(grabbedHandle(5001, tight, 60, 3)).toBe('to');
    expect(grabbedHandle(100, tight, 60, 0)).toBe('from');
  });
});
