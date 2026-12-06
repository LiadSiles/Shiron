/**
 * Trimming a song's start and end by hand (owner, 0.22.0): she drags two handles over the whole
 * recording; the song keeps the part between them. The whole recording stays beside it, so a
 * cut can be moved or undone later. Pure rules; ingest/cut.ts does the files.
 */

/** A song cut by hand: the part kept, in seconds of the whole recording (`full` long). */
export interface Cut {
  from: number;
  to: number;
  full: number;
}

/** Shortest song a cut may leave. */
export const MIN_KEPT = 2;
/** Handles this close to an end mean the end itself. */
const EDGE = 0.1;

/** A handle dragged to `at`: kept within the recording and at least MIN_KEPT from the other. */
export function movedHandle(which: 'from' | 'to', at: number, range: { from: number; to: number }, full: number): { from: number; to: number } {
  if (which === 'from') return { from: Math.max(0, Math.min(at, range.to - MIN_KEPT)), to: range.to };
  return { from: range.from, to: Math.min(full, Math.max(at, range.from + MIN_KEPT)) };
}

/** What saving the handles does: nothing, the whole song back, or this cut. */
export function cutPlan(range: { from: number; to: number }, full: number, current: Cut | null): 'same' | 'whole' | Cut {
  const from = range.from <= EDGE ? 0 : range.from;
  const to = range.to >= full - EDGE ? full : range.to;
  if (from === 0 && to === full) return current ? 'whole' : 'same';
  if (current && Math.abs(current.from - from) < EDGE && Math.abs(current.to - to) < EDGE) return 'same';
  return { from, to, full };
}

/**
 * Which handle a touch at `at` (seconds) takes: the nearer one. Two handles on top of each other
 * (a short cut of a long song) are told apart by the way the finger moves — left the start, right
 * the end; null until it moves. `reach` is how far from a handle still counts as touching it.
 */
export function grabbedHandle(at: number, range: { from: number; to: number }, reach: number, dx: number): 'from' | 'to' | null {
  const toFrom = Math.abs(at - range.from);
  const toTo = Math.abs(at - range.to);
  if (range.to - range.from < reach && Math.min(toFrom, toTo) < reach) return dx < 0 ? 'from' : dx > 0 ? 'to' : null;
  return toFrom <= toTo ? 'from' : 'to';
}
