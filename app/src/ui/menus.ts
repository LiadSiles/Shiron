import { router } from 'expo-router';
import { Alert } from 'react-native';
import { getCategory, primaryCategoryId, UNSORTED_ID } from '../core/categories';
import { canStart } from '../core/ingestRules';
import { playlistColor, songCount } from '../core/playlists';
import type { Playlist, SongWithCategories } from '../core/types';
import { deleteCategory, deletePlaylist, deleteSong, getSong, setPlaylistSongs, updateSong } from '../db/repo';
import { diag } from '../diag/log';
import { deleteStored } from '../ingest/storage';
import { currentSongId, forgetSong, playNext } from '../player/player';
import { SheetAction, showActions } from './ActionSheet';
import type { BulkAction } from './selection';
import { playAll, playOrOpen } from './play';
import { shareSong, shareSongs } from './share';
import { toast } from './toast';
import { openCategory, openCategoryEditor, openPlaylist, openSongDetails, openSongEdit } from './routes';
import { playlistArt } from '../player/artwork';

/**
 * What a long press (or ⋮) offers on each thing in the app (owner, 0.15.0), and the actions on
 * several songs at once (selection mode). One place, so a song offers the same actions on every
 * screen. Only actions that apply are listed — no greyed-out rows.
 */

export interface SongMenuContext {
  /** The list it is played from (tap = play from here). */
  queue: SongWithCategories[];
  /** In one of her lists: "remove from this list" too. */
  playlist?: Playlist;
  /** On a screen that can select several songs: "בחירה" starts it with this song. */
  onSelect?: () => void;
}

/** Pinned songs head the home screen; pinning again unpins. */
export function togglePin(song: SongWithCategories) {
  return updateSong(song.id, { pinnedAt: song.pinnedAt ? null : Date.now() });
}

export function showSongMenu(song: SongWithCategories, ctx: SongMenuContext) {
  const cat = getCategory(primaryCategoryId(song));
  const actions: (SheetAction | false)[] = [
    canStart(song) && { icon: 'play', label: 'נגני', onPress: () => playOrOpen(song, ctx.queue) },
    // Right after the song playing, once (0.16.0). Always offered (0.16.3): hidden while nothing
    // played, the owner couldn't find it; with nothing playing it simply plays.
    canStart(song) && currentSongId() !== song.id && {
      icon: 'play-forward',
      label: 'נגני הבא',
      onPress: () => void queueNext(song),
    },
    { icon: 'create-outline', label: 'עריכה', onPress: () => openSongEdit(song.id) },
    { icon: 'information-circle-outline', label: 'פרטים', onPress: () => openSongDetails(song.id) },
    { icon: 'list', label: 'הוספה לרשימה', onPress: () => addToPlaylist([song.id]) },
    { icon: 'share-outline', label: 'שיתוף', onPress: () => void shareSong(song) },
    {
      icon: song.pinnedAt ? 'pin-outline' : 'pin',
      label: song.pinnedAt ? 'ביטול ההצמדה' : 'הצמדה לראש מסך הבית',
      onPress: () => void togglePin(song),
    },
    !!ctx.onSelect && { icon: 'checkmark-circle-outline', label: 'בחירת כמה שירים', onPress: ctx.onSelect },
    !!ctx.playlist && {
      icon: 'remove-circle-outline',
      label: 'הוצאה מהרשימה',
      danger: true,
      onPress: () => void removeFromPlaylist(ctx.playlist!, [song.id]),
    },
    { icon: 'trash-outline', label: 'מחיקת השיר', danger: true, onPress: () => confirmDeleteSongs([song]) },
  ];
  showActions({
    title: song.title,
    subtitle: song.kind === 'youtube' ? 'יוטיוב' : cat.id === UNSORTED_ID ? undefined : cat.name,
    art: { emoji: cat.icon, color: cat.color },
    actions,
  });
}

/** A category tile — or "כל השירים" / "נוספו לאחרונה", which can't be edited. */
export function showCategoryMenu(
  cat: { id: string; name: string; icon?: string; color: string; editable: boolean },
  songs: SongWithCategories[],
) {
  const playable = songs.filter(canStart);
  const actions: (SheetAction | false)[] = [
    { icon: 'open-outline', label: 'פתיחה', onPress: () => openCategory(cat.id) },
    playable.length > 0 && { icon: 'play', label: 'נגני הכול', onPress: () => void playAll(playable, cat.icon ? { emoji: cat.icon, color: cat.color } : null) },
    songs.length > 0 && { icon: 'share-outline', label: 'שיתוף כל השירים', onPress: () => void shareSongs(cat.name, songs) },
    cat.editable && { icon: 'create-outline', label: 'עריכה: שם, סמל וצבע', onPress: () => openCategoryEditor({ id: cat.id }) },
    cat.editable && { icon: 'trash-outline', label: 'הסרת הקטגוריה', danger: true, onPress: () => confirmDeleteCategory(cat) },
  ];
  showActions({
    title: cat.name,
    subtitle: songCount(songs.length),
    art: { emoji: cat.icon, icon: cat.icon ? undefined : 'musical-notes', color: cat.color },
    actions,
  });
}

export function showPlaylistMenu(list: Playlist, songs: SongWithCategories[]) {
  const playable = songs.filter(canStart);
  const actions: (SheetAction | false)[] = [
    { icon: 'open-outline', label: 'פתיחה', onPress: () => openPlaylist(list.id) },
    playable.length > 0 && { icon: 'play', label: 'נגני את הרשימה', onPress: () => void playAll(playable, playlistArt(list.id)) },
    songs.length > 0 && { icon: 'share-outline', label: 'שיתוף הרשימה', onPress: () => void shareSongs(list.name, songs) },
    { icon: 'add', label: 'הוספת שירים', onPress: () => router.push({ pathname: '/playlist/pick', params: { id: list.id } }) },
    { icon: 'pencil', label: 'שינוי שם', onPress: () => openPlaylist(list.id, true) },
    { icon: 'trash-outline', label: 'מחיקת הרשימה', danger: true, onPress: () => confirmDeletePlaylist(list) },
  ];
  showActions({
    title: list.name,
    subtitle: songCount(songs.length),
    art: { icon: 'list', color: playlistColor(list.id) },
    actions,
  });
}

// ---------------------------------------------------------------- the actions themselves

/** "נגני הבא": after the song playing (and the ones she asked for before), once. */
async function queueNext(song: SongWithCategories) {
  try {
    const playing = !!currentSongId();
    const before = await playNext(song);
    if (!playing) return; // nothing was playing: it plays now, which says enough
    toast(before === 0 ? 'יתנגן אחרי השיר הזה' : `יתנגן אחרי ${before + 1} שירים`, 'success');
  } catch (e) {
    diag('play next failed', song.title, e);
    toast('לא הצלחנו להוסיף את השיר לתור', 'error');
  }
}


/**
 * The selection bar's actions for the songs checked (category and list screens): play them, put
 * them in a list, share them under `name` — then the screen's own last action (delete / take out).
 */
export function songsBulkActions(picked: SongWithCategories[], name: string, last: BulkAction): BulkAction[] {
  return [
    { icon: 'play', label: 'נגני', onPress: () => void playAll(picked.filter(canStart)) },
    { icon: 'list', label: 'לרשימה', onPress: () => addToPlaylist(picked.map((s) => s.id)) },
    { icon: 'share-outline', label: 'שיתוף', onPress: () => void shareSongs(name, picked) },
    last,
  ];
}

/** "Add to list" for one song or several (playlist/add takes them all). */
export function addToPlaylist(songIds: string[]) {
  router.push({ pathname: '/playlist/add', params: { songs: songIds.join(',') } });
}

export async function removeFromPlaylist(list: Playlist, songIds: string[]) {
  try {
    await setPlaylistSongs(list.id, list.songIds.filter((x) => !songIds.includes(x)));
    toast(songIds.length === 1 ? 'השיר הוצא מהרשימה' : `${songIds.length} שירים הוצאו מהרשימה`, 'success');
  } catch (e) {
    diag('playlist remove failed', e);
    toast('לא הצלחנו לעדכן את הרשימה', 'error');
  }
}

/**
 * Deleting songs, after asking once for all of them. Each leaves the player's queue, its files
 * and every list; `onDone` runs after (a screen may go back, selection mode end).
 */
export function confirmDeleteSongs(songs: SongWithCategories[], onDone?: () => void) {
  if (!songs.length) return;
  const one = songs.length === 1;
  Alert.alert(
    one ? 'למחוק את השיר?' : `למחוק ${songs.length} שירים?`,
    one ? `"${songs[0].title}" יימחק מהטלפון ומכל הרשימות.` : 'הם יימחקו מהטלפון ומכל הרשימות.',
    [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחיקה',
        style: 'destructive',
        onPress: async () => {
          let failed = 0;
          for (const s of songs) {
            try {
              await forgetSong(s.id);
              // Its files as they are now: a conversion may have finished since this list was read.
              const now = (await getSong(s.id)) ?? s;
              deleteStored(now.originalUri, now.playableUri, now.fullUri);
              await deleteSong(s.id);
            } catch (e) {
              failed += 1;
              diag('delete failed', s.title, e);
            }
          }
          if (failed) toast(`${failed} שירים לא נמחקו. נסי שוב.`, 'error');
          else if (!one) toast(`${songs.length} שירים נמחקו`, 'success');
          onDone?.();
        },
      },
    ],
  );
}

function confirmDeleteCategory(cat: { id: string; name: string }) {
  Alert.alert(`להסיר את "${cat.name}"?`, 'השירים יישארו בספרייה, ושירים בלי קטגוריה אחרת יעברו ל"לא מסווג".', [
    { text: 'ביטול', style: 'cancel' },
    {
      text: 'הסרה',
      style: 'destructive',
      onPress: async () => {
        await deleteCategory(cat.id);
        toast('הקטגוריה הוסרה', 'success');
      },
    },
  ]);
}

export function confirmDeletePlaylist(list: Playlist, onDone?: () => void) {
  Alert.alert('למחוק את הרשימה?', `"${list.name}" תימחק. השירים עצמם נשארים בספרייה.`, [
    { text: 'ביטול', style: 'cancel' },
    {
      text: 'מחיקה',
      style: 'destructive',
      onPress: async () => {
        await deletePlaylist(list.id);
        toast('הרשימה נמחקה', 'success');
        onDone?.();
      },
    },
  ]);
}
