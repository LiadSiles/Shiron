import {
  AudioPlaylist,
  AudioPlaylistStatus,
  createAudioPlaylist,
  requestNotificationPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { AppState, Platform } from 'react-native';
import { loopBack, marked, nextSpeed, Section, speedLabel } from '../core/practice';
import { createStore } from '../core/store';
import {
  afterEnd, audioAhead, backgroundSlots, foregroundSlots, nativeLoop, nextIndex, nextRepeat, passedOver, previousIndex, Queued,
  RepeatMode, runSlots, upNextAt, upNextCount, withoutPlayedOnce, withoutQueueIndex, withQueueInsert,
} from '../core/queue';
import type { SongWithCategories } from '../core/types';
import { getSong, onLibraryChange } from '../db/repo';
import { diag } from '../diag/log';
import { resolveStored } from '../ingest/storage';
import { toast } from '../ui/toast';
import { useStore } from '../ui/useStore';
import { dropSession, finishSession, startSession, track } from './listening';
import type { Art } from './artwork';
import { lockScreenSong, showOnLockScreen, startedFrom, updateLockScreen } from './lockScreen';
import { playPrefs } from './prefs';
import { showPlayer, youtubeView } from './screens';

/** A song in the queue; `once` = she asked to hear it next (core/queue → Queued). */
type QueueSong = SongWithCategories & Queued;

interface PlayerState {
  song: SongWithCategories | null;
  /** The list the song was picked from: audio and YouTube songs, in order, with the songs she
   *  asked to hear next ("נגני הבא") right after the current one. */
  queue: QueueSong[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  repeat: RepeatMode;
  /** Why the current song didn't play (from the platform player), or null. */
  error: string | null;
  /** The list played to its end and stopped on its last song: "play" plays that song again,
   *  "next" the list from the start (here and on the lock screen). */
  listEnded: boolean;
  /** Playback speed of audio songs, the pitch kept (core/practice; 1 at each launch). */
  rate: number;
  /** The part she goes over again and again (core/practice; on its song only). */
  section: Section | null;
}

const store = createStore<PlayerState>({
  song: null, queue: [], index: -1, playing: false, position: 0, duration: 0, repeat: 'off', error: null, listEnded: false,
  rate: 1, section: null,
});
/** Always read fresh: async code runs across state changes. */
const state = () => store.get();
const set = store.set;

/** The whole player state — for the player screens, which show position and duration. */
export function usePlayer(): PlayerState {
  return useStore(store);
}

/**
 * One value derived from the player. Lists use it so a row re-renders only when it starts or
 * stops being the song playing — not twice a second while a song plays.
 */
export function usePlayerSelect<S>(select: (state: PlayerState) => S): S {
  return useStore(store, select);
}

/**
 * Audio songs play in one native playlist: it gives the notification and lock screen their
 * next/previous buttons, which work with the app in the background. In the foreground it holds
 * the run of consecutive audio songs around the current one; YouTube songs play in YouTube's own
 * visible player (ui/YouTubeView). In the background YouTube can't play (its terms), so the
 * native list grows to every audio song ahead and the music goes on past YouTube songs.
 * See docs/wiki/player.md.
 */
let player: AudioPlaylist | null = null;
/** The queue indexes loaded in the native playlist, in its order; null = nothing loaded for the current song. */
let slots: number[] | null = null;
/**
 * Left the app during a YouTube song: the video is paused and the native playlist holds the
 * audio songs ahead, paused, so the lock screen offers the next song. Play there = adopt it.
 */
let standby = false;
/** The YouTube song was playing when she left: it carries on when she comes back. */
let resumeYoutube = false;
/**
 * A YouTube song was just started and its player hasn't said it plays yet (the app shows
 * "playing" only once YouTube does): a player made now should start it.
 */
let youtubeStarting = false;
/** The music reached a YouTube song in the background with no audio song left: it starts when she's back. */
let pendingYoutube: number | null = null;
/** YouTube songs passed over in the background, told when she comes back. */
let passedInBackground = 0;
let appActive = AppState.currentState === 'active' || AppState.currentState == null;
/** While a fade-out runs, status updates still say "playing": don't let them flip the button back. */
let fading = false;
/** Ignore stale positions for a moment after a seek, so the scrubber doesn't jump back. */
let seekingUntil = 0;
/**
 * After rebuilding the playlist, native events still report the old/intermediate index for a
 * moment. Ignore index changes until the player reports the one we asked for.
 */
let expectIndex: number | null = null;
/**
 * The list played to its end and stopped. The native playlist has let go of the song by then
 * (iOS removes a finished item), so "play" or a seek must load it again instead of resuming.
 */
let ended = false;
let notificationsAsked = false;

/** expo-audio's loops plus our patch's "stop" (pause at the end of each song, back at its start). */
type NativeLoopMode = AudioPlaylist['loop'] | 'stop';
/**
 * The native loop as last set. Read here, never from `player.loop`: on Android that getter
 * touches ExoPlayer off its thread and throws, which silently cut every status update short
 * at the end of a list — so the app's own end handling never ran there (found in 0.16.0).
 */
let loopSet: NativeLoopMode = 'none';
function setLoop(p: AudioPlaylist, loop: NativeLoopMode) {
  loopSet = loop;
  p.loop = loop as AudioPlaylist['loop'];
}

async function ensurePlayer(): Promise<AudioPlaylist> {
  if (player) return player;
  await setAudioModeAsync({
    playsInSilentMode: true, // the classroom phone is often on silent
    shouldPlayInBackground: true,
    interruptionMode: 'doNotMix', // required for lock-screen controls
  });
  player = createAudioPlaylist({ updateInterval: 500, loop: 'none' });
  player.playbackRate = state().rate;
  loopSet = 'none';
  player.addListener('playlistStatusUpdate', onStatus);
  player.addListener('trackChanged', ({ currentIndex }) => onNativeIndex(currentIndex));
  return player;
}

const isYoutube = (s: SongWithCategories | null) => s?.kind === 'youtube';
/** Repeat as the list sees it: repeating one song never moves the list on. */
const listRepeat = () => (state().repeat === 'one' ? 'off' : state().repeat);
/** Repeat for ⏭ / ⏮: with one song repeating they still go through the list, round to its start. */
const skipRepeat = () => (state().repeat === 'one' ? 'all' : state().repeat);
const audioFlags = () => state().queue.map((s) => s.kind === 'audio');
/**
 * The native playlist's loop. While she is choosing what follows the end of the list (it
 * ended: play / next from the lock screen) it is "all", so ⏭ there wraps to the list's start;
 * with up-next songs in the queue the app wraps itself, to drop them once played.
 */
const loopFor = (repeat: RepeatMode) => {
  if (state().listEnded) return 'all' as const;
  const loop = nativeLoop(repeat, slots ?? [], audioFlags(), !appActive);
  return loop === 'all' && state().queue.some((s) => s.once) ? ('none' as const) : loop;
};

// ---------------------------------------------------------------- the current song

/** The native playlist moved (end of a song, or next/previous from the notification). */
function onNativeIndex(nativeIndex: number) {
  if (expectIndex !== null) {
    if (nativeIndex === expectIndex) expectIndex = null;
    return;
  }
  const to = slots?.[nativeIndex];
  if (to === undefined) return;
  if (standby) {
    adoptStandby(nativeIndex);
    return;
  }
  if (isYoutube(state().song)) return;
  if (!appActive) passedInBackground += youtubeBetween(state().index, to);
  moveTo(to);
}

/** YouTube songs strictly between two queue positions, going forward. */
function youtubeBetween(from: number, to: number): number {
  const q = state().queue;
  let n = 0;
  for (let k = 1; k <= passedOver(from, to, q.length); k++) if (isYoutube(q[(from + k) % q.length])) n += 1;
  return n;
}

/** She played the lock screen's song while a YouTube song was paused in standby: it becomes current. */
function adoptStandby(nativeIndex: number) {
  const to = slots?.[nativeIndex];
  if (!standby || to === undefined) return;
  standby = false;
  resumeYoutube = false;
  passedInBackground += youtubeBetween(state().index, to);
  const song = state().queue[to];
  startSession(song);
  diag('play from lock screen', song.title, `${to + 1}/${state().queue.length}`);
  set({ ...becomesCurrent(song, to), playing: player?.playing ?? true });
  if (player) setLoop(player, loopFor(state().repeat));
}

/** The state of a song becoming the current one, from its start. */
function becomesCurrent(song: SongWithCategories, index: number): Partial<PlayerState> {
  return { song, index, position: 0, duration: song.durationSec ?? 0, error: null };
}

/** Show another audio song of the loaded run as current. */
function moveTo(index: number) {
  if (index === state().index || index < 0 || index >= state().queue.length) return;
  const song = state().queue[index];
  diag('now', song.title, `${index + 1}/${state().queue.length}`);
  startSession(song);
  set(becomesCurrent(song, index));
  updateLockScreen(player, song);
  void refreshCurrent(); // the queue was captured when playback started; names may have come since
}

/**
 * The player keeps the song as it was when playback started. When the library changes — she
 * edited the lyrics, or the AI just named the song — show the fresh version right away
 * (full player, mini player, lock screen) instead of after switching songs.
 */
let refreshSeq = 0;
async function refreshCurrent() {
  const current = state().song;
  if (!current) return;
  const seq = ++refreshSeq;
  const fresh = await getSong(current.id).catch(() => null);
  const shown = state().song;
  if (!fresh || seq !== refreshSeq || !shown || shown.id !== fresh.id) return;
  if (fresh.updatedAt === shown.updatedAt && sameCategories(fresh, shown)) return;
  set({ song: fresh, queue: state().queue.map((s) => (s.id === fresh.id ? { ...fresh, once: s.once } : s)) });
  if (!isYoutube(fresh)) {
    updateLockScreen(player, fresh);
  }
}

// From the start, not with the native player: a YouTube song played first never makes one, and
// pinning or editing it didn't show in the player (CI, 0.21.4).
onLibraryChange(() => void refreshCurrent());

function sameCategories(a: SongWithCategories, b: SongWithCategories): boolean {
  return a.categories.map((c) => c.categoryId).join() === b.categories.map((c) => c.categoryId).join();
}

function onStatus(status: AudioPlaylistStatus) {
  // Not in the typed status: the repeat button on Android's lock screen / notification.
  if ((status as { remoteRepeat?: boolean }).remoteRepeat) {
    diag('repeat from the lock screen');
    cycleRepeat();
    return;
  }
  if (standby) {
    if (status.playing) adoptStandby(player?.currentIndex ?? 0);
    return;
  }
  if (isYoutube(state().song)) return; // the native player is idle while YouTube plays
  // About the native list loaded now — not the one before it, nor the moment it is cleared to
  // load another: on Android clearing ends playback, and that "didJustFinish" (no tracks) was
  // taken as the end of the song she had just tapped when it was the last one loaded — the app
  // moved straight on to the next (owner: the third of three in "ניגנת לאחרונה"; CI log, 0.20.1).
  const current = status.trackCount === undefined || status.trackCount === slots?.length;
  // …and once the native list is on the song asked for.
  const finished = !!status.didJustFinish && current && expectIndex === null;
  if (current && typeof status.currentIndex === 'number') onNativeIndex(status.currentIndex);
  if (typeof status.currentTime === 'number') track(status.currentTime);
  // Not in the typed status, but both platforms report playback errors here.
  const raw = (status as { error?: unknown }).error;
  const error = raw == null ? null : typeof raw === 'string' ? raw : String((raw as { message?: unknown }).message ?? 'שגיאה');
  if (error && error !== state().error) {
    diag('play failed', state().song?.title ?? '?', error);
    set({ error });
  }
  if (status.playing && state().listEnded) {
    diag('playing after the end of the list');
    // Played from the lock screen after the list ended: a new round starts here.
    ended = false;
    set({ listEnded: false });
    startSession(state().queue[state().index]);
    if (player) setLoop(player, loopFor(state().repeat));
  }
  const patch: Partial<PlayerState> = {};
  if (typeof status.playing === 'boolean') patch.playing = fading ? false : status.playing;
  if (typeof status.currentTime === 'number' && Date.now() >= seekingUntil) patch.position = status.currentTime;
  if (status.duration) patch.duration = status.duration;
  set(patch);
  // Going over a section: past its end, back to its start.
  const back = status.playing && typeof status.currentTime === 'number' ? loopBack(state().section, state().song?.id, status.currentTime) : null;
  if (back !== null && Date.now() >= seekingUntil) void seek(back);
  if (finished && loopSet === 'stop') {
    // Stop at the end of the song (0.17.0): the phone has already paused and gone back to this
    // song's start, whichever song of the list it was. Nothing to load; play starts it again.
    diag('ended', state().song?.title ?? '?', 'repeat stop');
    void finishSession();
    set({ playing: false, position: 0 });
    return;
  }
  if (finished && slots?.length && state().index === slots[slots.length - 1]) {
    // The last loaded song ended. A native loop ("single" for repeat-one, "all" around a list
    // it holds whole) has already started the next round; otherwise the app decides.
    const loop = loopSet;
    diag('ended', state().song?.title ?? '?', `repeat ${state().repeat}`, `native loop ${loop}`);
    if (loop === 'none') continueAfterEnd();
  }
}

/**
 * The current song played to its end (and no native loop took over): the same song again, the
 * next one, or stop — then the play button starts this song again (see `ended`).
 */
function continueAfterEnd() {
  if (state().repeat === 'stop') {
    // A YouTube song in stop mode (audio songs stop natively): stay on it; play starts it again.
    ended = true;
    set({ playing: false });
    void finishSession();
    return;
  }
  const n = afterEnd(state().index, state().queue.length, state().repeat);
  if (n === null) {
    ended = true;
    set({ playing: false, listEnded: true });
    void finishSession();
    if (!isYoutube(state().song)) void parkAtEnd().catch((e) => diag('park failed', e));
  } else if (n === state().index && isYoutube(state().song)) {
    youtube?.seek(0);
    youtube?.play();
  } else {
    void startAt(n).catch((e) => diag('continue failed', e));
  }
}

/**
 * The list ended: load its last song again, paused at the start, and keep the lock screen on
 * it (0.16.0). iOS had dropped the finished song, so the lock screen showed it stuck at its end
 * with a "play" that did nothing. Now ▶ there plays the song again and ⏭ (the native loop is
 * "all" meanwhile) starts the list over — the same as in the app.
 */
/** How many times the player has parked at the end of a list (see seek). */
let parks = 0;
export const parkCount = () => parks;

async function parkAtEnd() {
  const p = player;
  const index = state().index;
  const song = state().queue[index];
  if (!p || !song || isYoutube(song)) return;
  loadNative(p, runSlots(audioFlags(), index), index);
  // And to 0 on the queue the bar's seeks use: on Android seekTo runs on another native queue
  // than clear/add/skipTo, so a seek from the bar could land after the reload and park the song
  // near its end — play then ended it again within seconds (CI log, 0.16.2).
  p.seekTo(0).catch(() => undefined);
  setLoop(p, loopFor(state().repeat));
  ended = false; // the song is loaded again: play and seek work as usual
  parks += 1;
  set({ position: 0, playing: false });
  showOnLockScreen(p, song, state().repeat);
  diag('list ended, parked on', song.title);
}

// ---------------------------------------------------------------- starting songs

export class NotPlayableError extends Error {}
export class MissingFileError extends Error {}

/** Can go in the queue: a YouTube song, or an audio song whose converted file is on the phone. */
function isQueueable(s: SongWithCategories): boolean {
  if (s.kind === 'youtube') return !!s.youtubeId;
  return !!s.playableUri && resolveStored(s.playableUri).exists;
}

/**
 * Start a song. `queue` is the list it was picked from: "next", the notification and the end of
 * a song continue there, through audio and YouTube songs alike.
 */
export async function playSong(song: SongWithCategories, queue: SongWithCategories[] = [song], from?: Art | null) {
  if (song.kind === 'audio') {
    if (!song.playableUri) throw new NotPlayableError('השיר עדיין בעיבוד');
    if (!resolveStored(song.playableUri).exists) {
      diag('play: file missing', song.title, song.playableUri);
      throw new MissingFileError('קובץ השמע של השיר חסר במכשיר');
    }
  }
  // Songs in the list that can't play right now (still processing, file gone) are skipped.
  const list = queue.filter((s) => s.id === song.id || isQueueable(s));
  const queueList = list.some((s) => s.id === song.id) ? list : [song];
  set({ queue: queueList });
  startedFrom(from);
  await startAt(queueList.findIndex((s) => s.id === song.id));
}

/** Make queue[index] the current song: native playlist for audio, the YouTube player otherwise. */
/**
 * She moves to another song: a section marked on this one is over (coming back to it later
 * doesn't loop it again). Only her moves — the native list's own reports can name another song
 * for a moment (Android, around a seek: CI 0.22.1), which must not drop it.
 */
function leaveSection(target: number) {
  const section = state().section;
  if (section && state().queue[target]?.id !== section.songId) set({ section: null });
}

async function startAt(target: number) {
  leaveSection(target);
  // Up-next songs already played leave the queue as she moves on (core/queue → withoutPlayedOnce).
  const kept = withoutPlayedOnce(state().queue, state().index, target);
  let index = target;
  if (kept.queue.length !== state().queue.length) {
    index = kept.target;
    set({ queue: kept.queue, index: state().index - (state().queue.length - kept.queue.length) });
    slots = null;
  }
  const song = state().queue[index];
  if (!song) return;
  if (skipTimer) clearTimeout(skipTimer);
  if (isYoutube(song) && !appActive) {
    // In the background YouTube can't play: the music goes on with the next audio song — unless
    // she chose to stop there (Settings) — or waits for her if there is none.
    const ahead = stopsAtYoutube() ? [] : audioAhead(audioFlags(), index, listRepeat());
    const to = ahead[0];
    if (to !== undefined && to !== state().index) {
      passedInBackground += 1 + youtubeBetween(index, to);
      return startAt(to);
    }
    pendingYoutube = index;
    diag('youtube waits for the app', song.title);
    set({ playing: false });
    void finishSession();
    return;
  }
  standby = false;
  pendingYoutube = null;
  ended = false;
  if (state().listEnded) set({ listEnded: false });
  startSession(song);
  // YouTube reports "playing" itself once it really plays (it may still be loading, or offline).
  set({ ...becomesCurrent(song, index), playing: !isYoutube(song) });
  youtubeStarting = isYoutube(song);

  if (isYoutube(song)) {
    slots = null;
    if (player) {
      player.pause();
      player.clearLockScreenControls(); // the notification would show the previous song
    }
    diag('play youtube', song.title, `${index + 1}/${state().queue.length}`);
    showPlayer();
    return;
  }

  const p = await ensurePlayer();
  if (Platform.OS === 'android' && !notificationsAsked) {
    notificationsAsked = true;
    await requestNotificationPermissionsAsync().catch(() => undefined);
  }
  const run = runSlots(audioFlags(), index);
  loadNative(p, appActive ? run : backgroundSlots(run, audioFlags(), state().repeat), index);
  diag('play', song.title, `${index + 1}/${state().queue.length}`, `native ${slots!.length}`);
  setLoop(p, loopFor(state().repeat));
  p.volume = 1;
  p.play();
  showOnLockScreen(p, song, state().repeat);
}

/** The small YouTube window's ✕: stops the video and hides the window. */
export function closeYoutube() {
  if (!isYoutube(state().song)) return;
  youtube?.pause();
  if (state().playing) void finishSession();
  set({ playing: false });
  youtubeView.set({ closed: true });
}

// ---------------------------------------------------------------- YouTube

/** What the YouTube view (ui/YouTubeView) lets the player do while it is on screen. */
interface YoutubeController {
  play(): void;
  pause(): void;
  seek(seconds: number): void;
}
let youtube: YoutubeController | null = null;

export function attachYoutube(controller: YoutubeController): () => void {
  youtube = controller;
  return () => {
    if (youtube === controller) youtube = null;
  };
}

/**
 * Which way she was going (next/end of song = forward, previous = back): a video that can never
 * play is skipped in that direction, so "previous" over it isn't bounced forward again.
 */
let direction: 1 | -1 = 1;
let skipTimer: ReturnType<typeof setTimeout> | null = null;

/** Events from YouTube's player (IFrame API, or the view's own load watchdog). */
export function youtubeEvent(e: {
  playing?: boolean;
  position?: number;
  duration?: number;
  ended?: boolean;
  error?: string;
  /** The video can never play here (removed, embedding forbidden) — not just offline. */
  permanent?: boolean;
}) {
  if (!isYoutube(state().song)) return;
  if (typeof e.position === 'number') track(e.position);
  const patch: Partial<PlayerState> = {};
  if (typeof e.playing === 'boolean') {
    patch.playing = e.playing;
    youtubeStarting = false;
  }
  if (typeof e.position === 'number' && Date.now() >= seekingUntil) patch.position = e.position;
  if (e.duration) patch.duration = e.duration;
  if (e.error) {
    diag('youtube failed', state().song?.title ?? '?', e.error);
    patch.error = e.error;
  }
  set(patch);
  if (e.error) {
    // Offline or still loading: stay, so she can retry or go either way herself. A video that
    // can never play here shouldn't stop the list: show why, then move on the way she was going.
    if (!e.permanent) return;
    const stuck = state().song?.id;
    const mode = listRepeat();
    const n = direction === 1
      ? nextIndex(state().index, state().queue.length, mode)
      : previousIndex(state().index, state().queue.length, mode);
    if (n !== null && n !== state().index) {
      if (skipTimer) clearTimeout(skipTimer);
      skipTimer = setTimeout(() => {
        if (state().song?.id === stuck) void startAt(n).catch((err) => diag('continue failed', err));
      }, 3000);
    }
    return;
  }
  if (e.ended) {
    direction = 1;
    diag('ended', state().song?.title ?? '?', `repeat ${state().repeat}`, 'youtube');
    continueAfterEnd();
  }
}

// ---------------------------------------------------------------- controls

/**
 * The one play/pause action used by every button (mini player, full player, the playing row).
 * Pausing fades out over half a second — never an abrupt cut in front of the children — and the
 * button changes at once instead of waiting for the next status update.
 */
export function togglePlay(): Promise<void> {
  if (!state().song) return Promise.resolve();
  if (isYoutube(state().song)) {
    if (!youtube) {
      showPlayer(); // it starts playing when it appears
      set({ playing: true });
    } else if (state().playing) {
      youtube.pause();
      set({ playing: false });
    } else {
      youtube.play();
      set({ playing: true, listEnded: false });
    }
    return Promise.resolve();
  }
  const p = player;
  if (!p) return Promise.resolve();
  if (ended) return startAt(state().index);
  if (!state().playing) {
    p.volume = 1;
    p.play();
    set({ playing: true });
    return Promise.resolve();
  }
  if (fading) return Promise.resolve();
  fading = true;
  set({ playing: false });
  return new Promise((resolve) => {
    const steps = 10;
    let i = 0;
    const timer = setInterval(() => {
      i += 1;
      p.volume = Math.max(0, 1 - i / steps);
      if (i >= steps) {
        clearInterval(timer);
        p.pause();
        p.volume = 1;
        fading = false;
        set({ playing: false });
        resolve();
      }
    }, 50);
  });
}

/** Tapping a song: the one already loaded pauses/resumes; any other starts from the beginning. */
export async function playOrToggle(song: SongWithCategories, queue: SongWithCategories[]) {
  if (state().song?.id === song.id) return togglePlay();
  return playSong(song, queue);
}

/** Inside the loaded songs the native playlist moves (gapless, notification in sync); else restart. */
async function go(target: number) {
  leaveSection(target);
  const slot = slots?.indexOf(target) ?? -1;
  if (player && slot >= 0 && !standby && !ended && !state().listEnded && !isYoutube(state().song)) {
    expectIndex = slot;
    player.skipTo(slot);
    if (!state().playing) player.play();
    moveTo(target);
    set({ playing: true });
    return;
  }
  await startAt(target);
}

export async function next() {
  direction = 1;
  // After the list ended, "next" plays it again from the start.
  const n = state().listEnded
    ? 0
    : nextIndex(state().index, state().queue.length, skipRepeat());
  if (n !== null && n !== state().index) await go(n);
}

export async function previous() {
  direction = -1;
  if (state().position > 3 && !(isYoutube(state().song) && state().error)) {
    await seek(0);
    return;
  }
  const n = previousIndex(state().index, state().queue.length, skipRepeat());
  if (n === null || n === state().index) await seek(0);
  else await go(n);
}

/** Repeat button: off → the whole list → this song → off. */
export function cycleRepeat() {
  const repeat = nextRepeat(state().repeat);
  set({ repeat });
  if (player && slots) setLoop(player, loopFor(repeat));
  // Redraw Android's repeat button (its look comes from the options).
  const shown = lockScreenSong();
  if (Platform.OS === 'android' && player && shown && (standby || !isYoutube(state().song))) showOnLockScreen(player, shown, repeat);
}

/** "מהירות": the next speed (core/practice), said in a toast. Audio songs only. */
export function cycleSpeed() {
  const rate = nextSpeed(state().rate);
  set({ rate });
  if (player) player.playbackRate = rate;
  diag('speed', rate);
  toast(rate === 1 ? 'מהירות רגילה' : `מהירות ${speedLabel(rate)}`, 'info');
}

/** "חזרה על קטע" at the current position: start, end, then off (core/practice → marked). */
export function markSection() {
  const { song, position, duration, section } = state();
  if (!song) return;
  const next = marked(section, song.id, position, duration);
  set({ section: next });
  diag('section', song.title, next ? `${position.toFixed(1)} → ${next.from.toFixed(1)}–${next.to?.toFixed(1) ?? '?'}` : 'off');
  toast(
    !next ? 'החזרה על הקטע הופסקה' : next.to === null ? (next === section ? 'הקטע קצר מדי. הקישי שוב בסוף הקטע' : 'תחילת הקטע סומנה. הקישי שוב בסופו') : 'הקטע יתנגן שוב ושוב',
    'info',
  );
}

export async function seek(seconds: number, grabbedAt = parks) {
  // A drag begun before the list ended (`grabbedAt`, the park count when the finger went down;
  // she let go after the song finished): it was meant for the song that ended, not the one
  // parked at its start. A time window after parking was not enough — on CI's slow emulator
  // the drag landed seconds later (0.18.0).
  if (state().listEnded && grabbedAt !== parks) {
    diag('seek after the end ignored', Math.round(seconds));
    return;
  }
  const to = Math.max(0, Math.min(seconds, state().duration || seconds));
  seekingUntil = Date.now() + 800;
  set({ position: to });
  if (isYoutube(state().song)) youtube?.seek(to);
  else {
    if (ended) await startAt(state().index);
    await player?.seekTo(to);
  }
}

/**
 * "נגני הבא" (0.16.0): this song plays after the current one — after the ones she asked for
 * before it — once. Nothing playing: it just plays. Returns how many songs come before it
 * (0 = right after this one). The native playlist takes it at once, so the lock screen's ⏭ and
 * the gapless move reach it too.
 */
export async function playNext(song: SongWithCategories): Promise<number> {
  const s = state();
  if (!s.song) {
    await playSong(song);
    return 0;
  }
  const at = upNextAt(s.queue, s.index);
  const queue: QueueSong[] = [...s.queue.slice(0, at), { ...song, once: true }, ...s.queue.slice(at)];
  if (slots) slots = withQueueInsert(slots, at);
  if (pendingYoutube !== null && pendingYoutube >= at) pendingYoutube += 1;
  set({ queue, listEnded: false });
  ended = false;
  diag('play next', song.title, `after ${upNextCount(queue, s.index) - 1} more`);
  rebuildAhead();
  return at - s.index - 1;
}

/** The song playing (or paused) now, if any. */
export function currentSongId(): string | null {
  return state().song?.id ?? null;
}

/** The songs she asked to hear next, in order (for the full player's "הבא בתור"). */
export function upNext(): QueueSong[] {
  const s = state();
  return s.queue.slice(s.index + 1, upNextAt(s.queue, s.index));
}

/** The native player's source for the song at this queue position. */
function sourceAt(i: number) {
  const stored = state().queue[i].playableUri!;
  loaded.add(stored);
  return { uri: resolveStored(stored).uri };
}

/**
 * Files handed to the native player since it was last cleared. The queue's songs are refreshed
 * from the library (a cut gives the song a new file) while the native list still reads the file
 * it was given: those files must stay until the player lets go of them.
 */
const loaded = new Set<string>();

/** Every file the player may read: the queue's, and those already loaded (the orphan sweep keeps them). */
export const filesInUse = (): string[] => [...state().queue.map((s) => s.playableUri).filter((u): u is string => !!u), ...loaded];

/** Loads these queue positions into the native player, in order, standing on queue position `at`. */
function loadNative(p: AudioPlaylist, positions: number[], at: number) {
  slots = positions;
  expectIndex = positions.indexOf(at);
  p.clear();
  loaded.clear();
  for (const i of positions) p.add(sourceAt(i));
  p.skipTo(expectIndex);
}

/**
 * The queue changed after the current song: the native playlist drops what it had loaded after
 * it and takes what follows now, without touching the song playing.
 */
function rebuildAhead() {
  const p = player;
  if (!p || !slots || standby || isYoutube(state().song)) return;
  const cur = slots.indexOf(state().index);
  if (cur < 0) return;
  for (let k = slots.length - 1; k > cur; k--) p.remove(k);
  const run = runSlots(audioFlags(), state().index);
  const want = appActive ? run : backgroundSlots(run, audioFlags(), state().repeat);
  const tail = want.slice(want.indexOf(state().index) + 1);
  for (const i of tail) p.add(sourceAt(i));
  slots = [...slots.slice(0, cur + 1), ...tail];
  setLoop(p, loopFor(state().repeat));
}

/** Is this song loaded in the player's queue (its file may be read at any moment)? */
export function isQueued(songId: string): boolean {
  return state().queue.some((s) => s.id === songId);
}

/**
 * She deleted a song: out of the queue too. The current one stops; any other is taken out of the
 * native list before its file goes, or the list would reach a missing file later and stop there.
 */
export async function forgetSong(songId: string) {
  if (state().song?.id === songId) return clearIfCurrent(songId);
  const at = state().queue.findIndex((s) => s.id === songId);
  if (at < 0) return;
  if (slots) {
    const next = withoutQueueIndex(slots, at);
    if (next.removeSlot >= 0) player?.remove(next.removeSlot);
    slots = next.slots;
  }
  if (pendingYoutube !== null) pendingYoutube = pendingYoutube === at ? null : pendingYoutube > at ? pendingYoutube - 1 : pendingYoutube;
  const index = state().index;
  set({ queue: state().queue.filter((_, i) => i !== at), index: index > at ? index - 1 : index });
}

/** Stop and forget the current song (e.g. it was deleted). */
async function clearIfCurrent(songId: string) {
  if (state().song?.id !== songId) return;
  youtube?.pause();
  if (player) {
    player.pause();
    player.clearLockScreenControls();
    player.clear();
  }
  loaded.clear();
  slots = null;
  standby = false;
  resumeYoutube = false;
  pendingYoutube = null;
  dropSession();
  set({ song: null, queue: [], index: -1, playing: false, position: 0, duration: 0 });
}

// ---------------------------------------------------------------- the app in the background

/**
 * YouTube's terms forbid playing with the app's window closed or minimized, and iOS stops a
 * page's video there anyway. So leaving the app pauses YouTube; the music goes on with the
 * audio songs (docs/wiki/player.md → "In the background").
 */
async function onBackground() {
  appActive = false;
  const song = state().song;
  if (!song) return;
  if (isYoutube(song)) {
    // iOS may pause the page's video on the way out, before this runs: what it was doing as she left counts.
    resumeYoutube = state().playing || playingAsSheLeft;
    youtube?.pause();
    set({ playing: false });
    diag('background: youtube paused', song.title, resumeYoutube ? 'resumes on return' : 'was paused');
    // The lock screen offers the next audio song, paused: play there and it continues from it.
    const ahead = audioAhead(audioFlags(), state().index, listRepeat());
    if (!ahead.length) return;
    const p = await ensurePlayer();
    if (appActive || !isYoutube(state().song)) return; // she came back meanwhile
    standby = true;
    loadNative(p, ahead, ahead[0]);
    setLoop(p, loopFor(state().repeat));
    showOnLockScreen(p, state().queue[ahead[0]], state().repeat);
    diag('background: next on the lock screen', state().queue[ahead[0]].title);
    return;
  }
  if (!player || !slots?.length || stopsAtYoutube()) return;
  // Every audio song ahead goes into the native list, so the end of a song and the lock
  // screen's "next" carry on past YouTube songs. (She chose to stop at them: the list loaded
  // ends before the next one, which then waits for her — startAt.)
  const more = backgroundSlots(slots, audioFlags(), state().repeat).slice(slots.length);
  for (const i of more) player.add(sourceAt(i));
  slots = [...slots, ...more];
  setLoop(player, loopFor(state().repeat));
}

async function onForeground() {
  appActive = true;
  if (standby) {
    // She didn't take the lock screen's song: back to the YouTube song where it stopped.
    standby = false;
    slots = null;
    if (player) {
      player.pause();
      player.clearLockScreenControls();
      player.clear();
    }
    if (resumeYoutube && isYoutube(state().song)) {
      youtubeView.set({ closed: false });
      set({ playing: true });
      youtube?.play();
    }
    resumeYoutube = false;
  } else if (pendingYoutube !== null) {
    const i = pendingYoutube;
    pendingYoutube = null;
    // Where the music stopped for it (Settings → stop): ready, paused. Else it plays now.
    const stopped = stopsAtYoutube();
    void startAt(i)
      .then(() => {
        if (stopped) youtubeStarting = false;
      })
      .catch((e) => diag('continue failed', e));
  } else if (player && slots?.length && !isYoutube(state().song)) {
    // Past the songs next to the current one comes a YouTube song: it should play again, not be passed over.
    const keep = foregroundSlots(slots, slots.indexOf(state().index), state().queue.length);
    for (let k = slots.length - 1; k >= keep.length; k--) player.remove(k);
    slots = keep;
    setLoop(player, loopFor(state().repeat));
  }
  if (passedInBackground > 0) {
    const n = passedInBackground;
    passedInBackground = 0;
    toast(n === 1
      ? 'שיר יוטיוב אחד דולג כי האפליקציה הייתה ברקע — יוטיוב מתנגן רק כשהאפליקציה פתוחה'
      : `${n} שירי יוטיוב דולגו כי האפליקציה הייתה ברקע — יוטיוב מתנגן רק כשהאפליקציה פתוחה`, 'info');
  }
}

/** She chose (Settings) that music playing in the background stops at a YouTube song. */
const stopsAtYoutube = () => playPrefs.get().youtubeInBackground === 'stop';

/** iOS passes through "inactive" on the way out (and for Control Center, which changes nothing). */
let playingAsSheLeft = false;

AppState.addEventListener('change', (s) => {
  if (s === 'inactive') playingAsSheLeft = isYoutube(state().song) && state().playing;
  else if (s === 'background' && appActive) void onBackground().catch((e) => diag('background failed', e));
  else if (s === 'active' && !appActive) void onForeground().catch((e) => diag('foreground failed', e));
});

/**
 * Where a YouTube player made for the current song picks up: a new song from its start,
 * playing; else where it was, playing only if it was. The view is made again after ✕ closed it,
 * or when the system dropped the page — a paused video used to come back from its start,
 * playing by itself (owner, 0.20.0).
 */
export function youtubeResumePoint(): { start: number; play: boolean } {
  return { start: Math.floor(state().position), play: state().playing || youtubeStarting };
}
