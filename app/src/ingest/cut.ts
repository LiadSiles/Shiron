import { File } from 'expo-file-system';
import { cutAudio } from '../../modules/shiron-audio';
import type { Cut } from '../core/cut';
import type { Song } from '../core/types';
import { updateSong } from '../db/repo';
import { diag } from '../diag/log';
import { isQueued } from '../player/player';
import { deleteStored, resolveStored, songsDir, toStoredPath } from './storage';

/**
 * Cuts a song by hand (core/cut): the kept part becomes the song's file, cut from the whole
 * recording without re-encoding; the whole recording stays as `fullUri`, so the cut can be moved
 * or undone. A file the player has loaded is left for the next start's sweep (storage).
 */
export async function cutSong(song: Song, cut: Cut): Promise<void> {
  const whole = song.fullUri ?? song.playableUri;
  if (!whole) throw new Error('no file');
  const out = new File(songsDir(), `${song.id}-cut-${Date.now()}.m4a`);
  await cutAudio(resolveStored(whole).uri, out.uri, cut.from, cut.to);
  diag('cut', song.title, `${cut.from.toFixed(1)}–${cut.to.toFixed(1)} of ${cut.full.toFixed(1)} s`);
  const before = song.fullUri ? song.playableUri : null; // an earlier cut, now replaced
  await updateSong(song.id, { playableUri: toStoredPath(out), fullUri: whole, cut, durationSec: cut.to - cut.from });
  if (before && !isQueued(song.id)) deleteStored(before);
}

/** The whole recording back as the song. */
export async function uncutSong(song: Song): Promise<void> {
  if (!song.fullUri || !song.cut) return;
  diag('cut undone', song.title);
  const before = song.playableUri;
  await updateSong(song.id, { playableUri: song.fullUri, fullUri: null, cut: null, durationSec: song.cut.full });
  if (!isQueued(song.id)) deleteStored(before);
}
