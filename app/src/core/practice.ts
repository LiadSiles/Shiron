/**
 * Practising a song (owner, 0.22.0): playing it slower — the pitch stays — and going over one
 * part of it again and again (a "section", from where she marked its start to where she marked
 * its end). Pure rules; the player applies them.
 */

/** The speeds a tap goes through: slower first (teaching words and moves), then a little faster. */
export const SPEEDS = [1, 0.75, 0.5, 1.25] as const;

export const nextSpeed = (rate: number): number => SPEEDS[(SPEEDS.indexOf(rate as (typeof SPEEDS)[number]) + 1) % SPEEDS.length];

/** How a speed is said: "רגילה" for 1, else "0.75×". */
export const speedLabel = (rate: number): string => (rate === 1 ? 'רגילה' : `${rate}×`);

/** A part of one song she goes over: `to` is null while only its start is marked. */
export interface Section {
  songId: string;
  from: number;
  to: number | null;
}

/** Shortest section: anything less is a slip of the finger. */
export const MIN_SECTION = 1;
/** A section ends this far before the song's end: the end itself would move the list on. */
const END_MARGIN = 0.6;
/** Status arrives every half second: jump back a little before the end rather than after. */
const LOOKAHEAD = 0.25;

/**
 * Her tap on "חזרה על קטע" at `position`: the first marks the start, the second the end (either
 * way round), the third — or one on another song — starts over or clears. Too short a section
 * keeps waiting for its end.
 */
export function marked(section: Section | null, songId: string, position: number, duration: number): Section | null {
  if (!section || section.songId !== songId) return { songId, from: position, to: null };
  if (section.to !== null) return null;
  const [from, to] = position >= section.from ? [section.from, position] : [position, section.from];
  if (to - from < MIN_SECTION) return section;
  return { songId, from, to: duration > 0 ? Math.min(to, Math.max(from + MIN_SECTION, duration - END_MARGIN)) : to };
}

/** Where to jump back to as the song plays on at `time`, or null to play on. */
export function loopBack(section: Section | null, songId: string | undefined, time: number): number | null {
  if (!section || section.songId !== songId || section.to === null) return null;
  return time >= section.to - LOOKAHEAD ? section.from : null;
}

/** The section of this song, if any (one marked on another song is over). */
export const sectionOf = (section: Section | null, songId: string | undefined): Section | null =>
  section && section.songId === songId ? section : null;
