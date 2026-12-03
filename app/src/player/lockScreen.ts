import { AudioLockScreenOptions, AudioPlaylist } from 'expo-audio';
import { Asset } from 'expo-asset';
import { Platform } from 'react-native';
import { getCategory, primaryCategoryId, UNSORTED_ID } from '../core/categories';
import type { RepeatMode } from '../core/queue';
import type { SongWithCategories } from '../core/types';
import { diag } from '../diag/log';
import { Art, artworkUrl, categoryArt, onArtReady } from './artwork';

/** What the lock screen and the notification show while PlayGan plays (player.ts decides when). */

const LOCK_SCREEN: AudioLockScreenOptions = {
  showNextTrack: true,
  showPreviousTrack: true,
  isLiveStream: false, // keeps the seek bar in the notification
};

/** The song the lock screen shows (in standby: the next audio song, not the YouTube one). */
let shown: SongWithCategories | null = null;
/** The player showing it: its picture is replaced once drawn (player/artwork). */
let showing: AudioPlaylist | null = null;
/** The list or category playing (its badge is the picture), or null: each song's own category. */
let source: Art | null = null;
/** The list or category on screen (ui/play → usePlaySource): music started there plays from it. */
let onScreen: Art | null = null;

export function setScreenSource(art: Art | null) {
  onScreen = art;
}

/** Music starts (player.playSong): from `from` when given (a menu's "נגני הכול"), else from the screen. */
export function startedFrom(from?: Art | null) {
  source = from === undefined ? onScreen : from;
}

onArtReady(() => {
  if (showing && shown) showing.updateLockScreenMetadata(lockScreenInfo(shown));
});

export const lockScreenSong = () => shown;

/**
 * Android also gets a repeat button there (our expo-audio patch draws it from `repeatMode` and
 * reports a press as `remoteRepeat`). iOS has no such button since iOS 16 — see player.md.
 */
function lockScreenOptions(repeat: RepeatMode): AudioLockScreenOptions {
  if (Platform.OS !== 'android') return LOCK_SCREEN;
  return { ...LOCK_SCREEN, repeatMode: repeat } as AudioLockScreenOptions;
}

/** Takes the lock screen and notification for this song (and the controls for `repeat`). */
export function showOnLockScreen(p: AudioPlaylist, song: SongWithCategories, repeat: RepeatMode) {
  shown = song;
  showing = p;
  p.setActiveForLockScreen(true, lockScreenInfo(song), lockScreenOptions(repeat));
}

/** Another song, or its new title or category, on the controls already showing. */
export function updateLockScreen(p: AudioPlaylist | null, song: SongWithCategories) {
  shown = song;
  if (p) showing = p;
  p?.updateLockScreenMetadata(lockScreenInfo(song));
}

/**
 * The lock screen and notification: the song, "<category> · PlayGan" under it (or just
 * "PlayGan"), and a picture — the badge of the list or category playing, else of the song's
 * category (0.21.0); the app's own until it is drawn, and for a song without a category — so
 * it is clearly PlayGan playing, not an empty grey square (0.16.0).
 */
function lockScreenInfo(song: SongWithCategories) {
  const catId = primaryCategoryId(song);
  const cat = catId !== UNSORTED_ID ? getCategory(catId) : null;
  const art = source ?? (cat ? categoryArt(cat.id) : null);
  const picture = (art && artworkUrl(art)) ?? appIcon;
  return {
    title: song.title,
    artist: cat ? `${cat.name} · PlayGan` : 'PlayGan',
    albumTitle: 'PlayGan',
    ...(picture ? { artworkUrl: picture } : {}),
  };
}

/** The app's icon as a local file for the lock screen's picture (null until it is ready). */
let appIcon: string | null = null;
Asset.fromModule(require('../../assets/icon.png'))
  .downloadAsync()
  .then((a) => {
    const url = a.localUri ?? a.uri;
    // Native code parses it as a URL. In an Android release build the asset is a resource
    // name ("assets_icon"), which made every song fail to start (CI, 0.16.0 candidate): only a
    // real file/web URL is passed — on Android the notification shows the app icon anyway.
    if (/^(file|https?):\/\//.test(url)) appIcon = url;
    else diag('lock screen artwork skipped', url);
  })
  .catch((e) => diag('lock screen artwork failed', e));
