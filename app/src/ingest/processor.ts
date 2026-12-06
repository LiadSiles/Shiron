import { File } from 'expo-file-system';
import { audioErrorCode, fingerprintAudio, processAudio } from '../../modules/shiron-audio';
import { nameSong, resumeAllProviders } from '../api/ai';
import { connectedProviders } from '../api/keys';
import { youtubeMeta } from '../api/youtube';
import { AiError, describeAiError } from '../core/ai';
import { decodeCodes, encodeCodes, informative, lengthsClose, sameRecording } from '../core/fingerprint';
import { failedConversion, isFailed, keepCategories, mimeOf } from '../core/ingestRules';
import { createStore } from '../core/store';
import type { Song } from '../core/types';
import { fallbackUnderstanding, SongInput, Understanding } from '../core/understand';
import { applyCategoryCustomizations } from '../core/categories';
import {
  deleteSong, getSetting, getSong, listCategoryCustomizations, listPlaylists, listSongs, otherFingerprints, saveFingerprint, setCategories, setSetting,
  songsWithoutFingerprint, updateSong,
} from '../db/repo';
import { diag } from '../diag/log';
import { filesInUse, isQueued } from '../player/player';
import { toast } from '../ui/toast';
import { deleteStored, removeOrphanFiles, resolveStored, songsDir, toStoredPath } from './storage';

/**
 * Two lanes, each one song at a time, oldest first:
 *  1. audio (on the phone, no network): decode → trim silence → loudness → AAC .m4a
 *  2. AI (Groq or Gemini, needs one of the teacher's keys; see src/api/ai.ts): the recording
 *     and its context → title, categories, lyrics
 * The lanes run independently: a song shared while the AI works on others is converted (and
 * playable) within seconds, and its name and category arrive later. The UI picks up every
 * change through the repo's library events.
 */

interface ProcessorState {
  running: boolean;
  /** Songs waiting for the AI step because no AI service is connected. */
  needsKey: boolean;
  /** Last AI-service problem worth showing (quota, invalid key, offline), in Hebrew. */
  notice: string | null;
  /** Don't call the AI services again before this time (ms), after a rate limit. */
  pausedUntil: number;
  /** What is being done right now, for the status banner. */
  step: { kind: 'convert' | 'name'; title: string; left: number } | null;
}

/** Read with `useStore(processorStore)`; only this module writes it. */
export const processorStore = createStore<ProcessorState>({
  running: false, needsKey: false, notice: null, pausedUntil: 0, step: null,
});
const setState = processorStore.set;

/**
 * A serial worker: concurrent triggers share one run, and a trigger during a run schedules one
 * more pass. Never rejects (callers fire and forget); failures go to the technical log.
 */
function lane(name: string, work: () => Promise<void>, onIdle: () => void): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await work();
        } catch (e) {
          diag(`${name} stopped`, e);
        }
      } while (again);
    })().finally(() => {
      running = null;
      onIdle();
    });
    return running;
  };
}

let busy = 0;
function track<T>(work: () => Promise<T>): () => Promise<T> {
  return async () => {
    busy += 1;
    setState({ running: true });
    try {
      return await work();
    } finally {
      busy -= 1;
      if (!busy) setState({ running: false, step: null });
    }
  };
}

const audioLane = lane('conversion', track(convertNew), () => void aiLane());
const aiLane = lane('naming', track(nameSongs), () => undefined);

/** Safe to call often (app start, foreground, import, connect, retry). */
export function processQueue(): Promise<void> {
  // The AI lane also starts after conversions finish (audioLane's onIdle), so a new song is
  // transcribed from its small .m4a rather than the original.
  void aiLane();
  return audioLane();
}

async function nameSongs() {
  const pending = (await listSongs(['pending'])).reverse();
  if (!pending.length) {
    setState({ needsKey: false });
    return;
  }
  if (!(await connectedProviders()).length) {
    setState({ needsKey: true, notice: null });
    return;
  }
  setState({ needsKey: false });
  if (Date.now() < processorStore.get().pausedUntil) return;
  // The AI picks from her categories (renamed, removed, her own), even before the library loaded.
  applyCategoryCustomizations(await listCategoryCustomizations());

  for (const [i, queued] of pending.entries()) {
    const song = await getSong(queued.id);
    if (!song || song.status !== 'pending') continue; // deleted or approved meanwhile
    if (song.kind === 'audio' && song.audioState === 'raw') continue; // the audio lane comes back for it
    if (processorStore.get().step?.kind !== 'convert') setState({ step: { kind: 'name', title: song.title, left: pending.length - i } });
    try {
      await understandSong(song);
      setState({ notice: null });
    } catch (e) {
      diag('naming failed', song.title, e instanceof AiError ? `${e.provider ?? ''} ${e.kind}: ${e.message}` : e);
      const err = e instanceof AiError ? e : new AiError('bad-request', String((e as Error)?.message ?? e));
      if (err.transient) {
        // No service can do it now: leave this and the rest pending; resume on the next
        // foreground, import or connect.
        setState({
          notice: describeAiError(err),
          needsKey: err.kind === 'invalid-key',
          pausedUntil: err.kind === 'rate-limited' ? Date.now() + (err.retryAfterSec ?? 600) * 1000 : 0,
        });
        await updateSong(song.id, { error: describeAiError(err) });
        return;
      }
      // Not an answer we can use (services' own refusals are handled in nameSong): name the
      // song from what we know (the error shows on its screen), so the queue moves on.
      await applyUnderstanding(song, fallbackUnderstanding(await inputFor(song)), describeAiError(err));
    }
  }
}

// ---------------------------------------------------------------- step 1: audio

/** Converts every song still `raw`, oldest first, and tidies originals no longer playing. */
async function convertNew() {
  const songs = await listSongs();
  const raw = songs.filter((s) => s.kind === 'audio' && s.audioState === 'raw').reverse();
  for (const [i, song] of raw.entries()) {
    setState({ step: { kind: 'convert', title: song.title, left: raw.length - i } });
    await convert(song);
  }
  if (raw.length) setState({ step: null });
  // Originals kept because they were playing when their conversion finished (see convert).
  for (const song of songs) {
    if (song.audioState === 'done' && song.originalUri && song.originalUri !== song.playableUri && !isQueued(song.id)) {
      deleteStored(song.originalUri);
      await updateSong(song.id, { originalUri: null });
    }
  }
  const files = (await listSongs()).flatMap((s) => [s.originalUri, s.playableUri, s.fullUri]);
  const orphans = removeOrphanFiles([...files, ...filesInUse()]);
  if (orphans) diag('orphan files removed', orphans);
  await fingerprintOlderSongs();
}

async function convert(song: Song) {
  if (!song.originalUri) {
    await updateSong(song.id, { audioState: song.playableUri ? 'done' : 'unsupported' });
    return;
  }
  const input = resolveStored(song.originalUri);
  const output = new File(songsDir(), `${song.id}.m4a`);
  const started = Date.now();
  try {
    const result = await processAudio(input.uri, output.uri);
    diag('converted', song.sourceName ?? song.id, `${result.durationSec.toFixed(1)} s of ${result.sourceDurationSec.toFixed(1)} s`,
      `gain ${result.gainDb} dB`, `${Math.round((output.size ?? 0) / 1024)} KB`, `${Date.now() - started} ms`);
    // The m4a replaces the original (videos can be large; dedupe keeps using the stored hash).
    // If she is already listening to the original (Android plays it before conversion), it is
    // still in the player's queue: delete it on a later pass, not under the player.
    if (!(await getSong(song.id))) {
      // Deleted while converting: its files went with it, but this one was made after.
      output.delete();
      return;
    }
    const playing = isQueued(song.id);
    await updateSong(song.id, {
      audioState: 'done',
      playableUri: toStoredPath(output),
      originalUri: playing ? song.originalUri : null,
      durationSec: result.durationSec,
    });
    if (!playing) deleteStored(song.originalUri);
    const codes = encodeCodes(result.fingerprint);
    await saveFingerprint(song.id, codes);
    await dropIfAlreadyHad(song.id, result.fingerprint, codes.length);
  } catch (e) {
    const code = audioErrorCode(e);
    diag('convert failed', song.sourceName ?? song.id, e, `${Date.now() - started} ms`);
    // The original stays (a retry may read it later); playable only when merely too long.
    const failed = failedConversion(code, song.sourceName ?? '', String((e as Error)?.message ?? e));
    await updateSong(song.id, {
      audioState: 'unsupported',
      error: failed.error,
      playableUri: failed.keepOriginalPlayable ? song.playableUri : null,
    });
  }
}

/** Songs shared this long ago or less are new: an older one is never dropped as a duplicate. */
const NEW_FOR = 24 * 3600_000;

/**
 * A new song whose sound is a recording she already has (core/fingerprint, owner 0.22.0) is
 * dropped, and she is told which song it is — unless she has made it hers already (named it,
 * chose its categories, put it in a list) or it is playing: then both stay.
 */
async function dropIfAlreadyHad(songId: string, codes: number[], stored: number) {
  if (!informative(codes)) return;
  for (const other of await otherFingerprints(songId)) {
    if (!lengthsClose(stored, other.codes.length)) continue;
    // Each comparison is a few milliseconds of the JS thread: let the screen draw between them.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!sameRecording(codes, decodeCodes(other.codes))) continue;
    const [song, had] = await Promise.all([getSong(songId), getSong(other.songId)]);
    if (!song || !had) continue;
    const lists = await listPlaylists();
    const hers = song.titleSource === 'user' || song.categories.some((c) => c.confirmed) || lists.some((l) => l.songIds.includes(song.id));
    const keep = hers || isQueued(song.id) || Date.now() - song.createdAt > NEW_FOR;
    diag('same recording', song.sourceName ?? song.title, '=', had.title, keep ? 'both kept (hers, playing or not new)' : 'dropped');
    if (keep) return;
    await deleteSong(song.id);
    deleteStored(song.originalUri, song.playableUri, song.fullUri);
    toast(`כבר קיים: ${had.title}`, 'info');
    return;
  }
}

/** How many songs from before fingerprints one pass fingerprints: new songs wait behind them. */
const FINGERPRINTS_PER_PASS = 10;

/** Fingerprints for songs converted before 0.22.0, a few each pass (the whole recording, if cut). */
async function fingerprintOlderSongs() {
  for (const song of (await songsWithoutFingerprint()).slice(0, FINGERPRINTS_PER_PASS)) {
    const stored = song.fullUri ?? song.playableUri;
    let codes = '';
    try {
      if (stored) codes = encodeCodes(await fingerprintAudio(resolveStored(stored).uri));
    } catch (e) {
      diag('fingerprint failed', song.title, e);
    }
    await saveFingerprint(song.id, codes); // empty: none could be made, not tried again
  }
}

// ---------------------------------------------------------------- step 2: AI

async function inputFor(song: Song): Promise<SongInput> {
  return {
    fileName: song.kind === 'audio' ? song.sourceName : null,
    context: song.contextText,
    transcript: null,
    youtube: song.kind === 'youtube' && song.youtubeId ? await youtubeMeta(song.youtubeId) : null,
  };
}

async function understandSong(song: Song) {
  // Prefer the converted m4a (small, mono); fall back to the original a service may still read.
  const stored = song.kind === 'audio' ? song.playableUri ?? song.originalUri : null;
  const audio = stored ? resolveStored(stored) : null;
  const youtubeId = song.kind === 'youtube' ? song.youtubeId : null;
  const { result, provider, refused } = await nameSong(await inputFor(song), audio, audio ? mimeOf(audio.name) : '', youtubeId);
  diag(refused ? 'naming refused' : 'named', provider, result.title,
    result.lyrics ? `${result.lyrics.length} chars of lyrics` : 'no lyrics',
    result.categories.map((c) => `${c.id} ${c.confidence}`).join(', '), refused?.message ?? '');
  await applyUnderstanding(song, result, refused ? describeAiError(refused) : null);
}

async function applyUnderstanding(song: Song, u: Understanding, error: string | null) {
  // The teacher may have renamed or categorised the song meanwhile: her choice wins.
  const fresh = await getSong(song.id);
  if (!fresh) return;
  const patch: Partial<Song> = {
    lyrics: u.lyrics ?? fresh.lyrics,
    summary: u.summary,
    keywords: u.keywords,
    error,
    status: 'ready',
  };
  if (fresh.titleSource !== 'user' && u.title) {
    patch.title = u.title;
    patch.titleSource = 'ai';
  }
  const userCategorized = fresh.categories.some((c) => c.confirmed);
  const cats = keepCategories(u.categories);
  if (!userCategorized) {
    await setCategories(song.id, cats.map((c) => ({ id: c.id, confidence: c.confidence, confirmed: false })));
  }
  await updateSong(song.id, patch);
}

/**
 * Every failed song back in the queue: conversion again (a newer app may read the format now —
 * WMA, MPG…), then the name and the words. Returns how many.
 */
export async function retryFailed({ unconvertedOnly = false } = {}): Promise<number> {
  const failed = (await listSongs()).filter((s) => (unconvertedOnly ? s.audioState === 'unsupported' && !!s.originalUri : isFailed(s)));
  for (const song of failed) await requeue(song);
  if (failed.length) {
    diag('retry failed songs', `${failed.length} songs`);
    void wake();
  }
  return failed.length;
}

/** Back to waiting for both steps if its audio wasn't converted, else for the name and words. */
function requeue(song: Song) {
  return updateSong(song.id, {
    status: 'pending',
    error: null,
    audioState: song.audioState === 'unsupported' && song.originalUri ? 'raw' : song.audioState,
  });
}

/** Every service may be tried again now, and the queue runs. */
function wake() {
  setState({ pausedUntil: 0 });
  resumeAllProviders();
  return processQueue();
}

/**
 * Once per app version: files the previous version couldn't convert are tried again, since a
 * new version may read their format (zero maintenance — she doesn't have to know).
 */
export async function retryUnconvertedAfterUpdate(version: string) {
  if ((await getSetting('unconvertedRetriedFor')) === version) return;
  await setSetting('unconvertedRetriedFor', version);
  await retryFailed({ unconvertedOnly: true });
}

/** Put a song back in the queue (both steps if its audio wasn't converted). */
export async function retrySong(id: string) {
  const song = await getSong(id);
  if (!song) return;
  await requeue(song);
  await wake();
}
