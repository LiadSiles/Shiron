import type { SongWithCategories } from '../core/types';
import { recordPlay } from '../db/repo';

/** Listening-time accounting for the ranking (audio and YouTube alike). */
let session: { songId: string; startedAt: number; listened: number; lastTime: number } | null = null;

/** A song starts being heard: the one before it, if any, is recorded first. */
export function startSession(song: SongWithCategories) {
  void finishSession();
  session = { songId: song.id, startedAt: Date.now(), listened: 0, lastTime: 0 };
}

/** Where the song is now: forward steps of under 2 s count as listened (not seeks). */
export function track(seconds: number) {
  if (!session) return;
  const delta = seconds - session.lastTime;
  if (delta > 0 && delta < 2) session.listened += delta;
  session.lastTime = seconds;
}

/** The song stopped being heard: recorded, if at least a second of it was. */
export async function finishSession() {
  const s = session;
  session = null;
  if (s && s.listened >= 1) {
    await recordPlay({ songId: s.songId, startedAt: s.startedAt, listenedSec: Math.round(s.listened) });
  }
}

/** The song is gone (deleted): what was heard of it is not recorded. */
export function dropSession() {
  session = null;
}
