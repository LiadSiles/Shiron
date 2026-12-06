import { describe, expect, it } from 'vitest';
import { loopBack, marked, nextSpeed, sectionOf, speedLabel } from '../src/core/practice';

describe('practising a song', () => {
  it('goes through the speeds, slower first', () => {
    expect([nextSpeed(1), nextSpeed(0.75), nextSpeed(0.5), nextSpeed(1.25)]).toEqual([0.75, 0.5, 1.25, 1]);
    expect(nextSpeed(1.6)).toBe(1); // an unknown speed goes back to normal
    expect([speedLabel(1), speedLabel(0.5)]).toEqual(['רגילה', '0.5×']);
  });

  it('marks a section with two taps, either way round, and clears with a third', () => {
    const start = marked(null, 'a', 12, 60);
    expect(start).toEqual({ songId: 'a', from: 12, to: null });
    expect(marked(start, 'a', 30, 60)).toEqual({ songId: 'a', from: 12, to: 30 });
    expect(marked(start, 'a', 5, 60)).toEqual({ songId: 'a', from: 5, to: 12 });
    expect(marked(start, 'a', 12.4, 60)).toBe(start); // too short: still waiting for its end
    expect(marked({ songId: 'a', from: 12, to: 30 }, 'a', 40, 60)).toBeNull();
    expect(marked({ songId: 'a', from: 12, to: 30 }, 'b', 40, 60)).toEqual({ songId: 'b', from: 40, to: null });
  });

  it("keeps a section's end off the song's very end", () => {
    expect(marked({ songId: 'a', from: 50, to: null }, 'a', 60, 60)?.to).toBeCloseTo(59.4);
  });

  it('jumps back at the end of the section, only on its song', () => {
    const s = { songId: 'a', from: 12, to: 30 };
    expect(loopBack(s, 'a', 20)).toBeNull();
    expect(loopBack(s, 'a', 29.8)).toBe(12);
    expect(loopBack(s, 'a', 31)).toBe(12);
    expect(loopBack(s, 'b', 31)).toBeNull();
    expect(loopBack({ ...s, to: null }, 'a', 31)).toBeNull();
    expect(sectionOf(s, 'b')).toBeNull();
    expect(sectionOf(s, 'a')).toBe(s);
  });
});
