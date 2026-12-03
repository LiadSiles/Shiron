import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { connectedProviders } from '../api/keys';
import { getCategory, UNSORTED_ID } from '../core/categories';
import { canTranscribe } from '../core/ingestRules';
import { categoryTiles } from '../core/library';
import { sortCategories } from '../core/sorting';
import { durationWords } from '../core/time';
import type { SongWithCategories } from '../core/types';
import { setCategories, updateSong } from '../db/repo';
import { useLibrary } from '../db/useLibrary';
import { retrySong } from '../ingest/processor';
import { resolveStored } from '../ingest/storage';
import { Button, CategoryBadge, T } from './components';
import { Icon } from './Icon';
import { ActionBar, ListGroup, ListItem } from './list';
import { addToPlaylist, confirmDeleteSongs } from './menus';
import { shareSong } from './share';
import { font, radius, space, useTheme } from './theme';
import { toast } from './toast';
import { useStore } from './useStore';
import { viewPrefs } from './viewPrefs';

/**
 * Everything about a song below its title, on its one screen (the player, or its page when it
 * isn't the song playing): add to a list, share, pin; its categories; its words; the technical
 * details; and, last, transcribing again and deleting — each asked first.
 */
export function SongPanel({ song, onDeleted }: { song: SongWithCategories; onDeleted: () => void }) {
  return (
    <View style={styles.panel}>
      <ActionBar
        actions={[
          { icon: 'list', label: 'לרשימה', onPress: () => addToPlaylist([song.id]) },
          { icon: Platform.OS === 'ios' ? 'share-outline' : 'share-social-outline', label: 'שיתוף', onPress: () => void shareSong(song) },
          {
            icon: song.pinnedAt ? 'pin' : 'pin-outline',
            label: song.pinnedAt ? 'מוצמד' : 'הצמדה',
            active: !!song.pinnedAt,
            onPress: () => void updateSong(song.id, { pinnedAt: song.pinnedAt ? null : Date.now() }),
          },
        ]}
      />
      {song.kind === 'youtube' && song.youtubeId ? (
        <Button
          label="פתיחה באפליקציית יוטיוב"
          icon="logo-youtube"
          kind="quiet"
          onPress={() => Linking.openURL(`https://youtu.be/${song.youtubeId}`)}
        />
      ) : null}
      <CategoryPicker song={song} />
      <Lyrics song={song} />
      <TechDetails song={song} />
      <ListGroup>
        {canTranscribe(song) ? (
          <ListItem
            icon="refresh"
            title={song.status === 'pending' ? 'מתמללת…' : 'תמלול מחדש'}
            subtitle="שם ומילים חדשים מההקלטה"
            disabled={song.status === 'pending'}
            onPress={() => void transcribeAgain(song)}
            chevron={false}
          />
        ) : null}
        <ListItem icon="trash-outline" title="מחיקת השיר" onPress={() => confirmDeleteSongs([song], onDeleted)} danger chevron={false} last />
      </ListGroup>
    </View>
  );
}

/**
 * The song's name, with a small pencil: a tap edits it in place. Her name is kept for good
 * (`titleSource: 'user'` — processing never renames it); an emptied name isn't saved.
 */
export function EditableTitle({ song, size = 26, center = false }: { song: SongWithCategories; size?: number; center?: boolean }) {
  const c = useTheme();
  const [editing, setEditing] = useState(false);
  // Uncontrolled: the simulator's keyboard typed Hebrew out of order into a controlled field.
  const typed = useRef(song.title);
  const save = async () => {
    setEditing(false);
    const t = typed.current.trim();
    if (!t || t === song.title) return;
    await updateSong(song.id, { title: t, titleSource: 'user' });
    toast('השם נשמר', 'success');
  };
  if (editing) {
    return (
      <TextInput
        defaultValue={song.title}
        onChangeText={(t) => (typed.current = t)}
        onBlur={save}
        onSubmitEditing={save}
        autoFocus
        returnKeyType="done"
        accessibilityLabel="שם השיר"
        clearButtonMode="while-editing"
        style={[styles.titleInput, { fontSize: size, color: c.ink, borderColor: c.primary, fontFamily: font.bold, textAlign: center ? 'center' : 'right' }]}
      />
    );
  }
  return (
    <Pressable
      onPress={() => {
        typed.current = song.title;
        setEditing(true);
      }}
      accessibilityRole="button"
      accessibilityLabel={`${song.title}. עריכת השם`}
      style={[styles.titleRow, center ? { justifyContent: 'center' } : null]}
    >
      <T weight="bold" size={size} style={{ flexShrink: 1, textAlign: center ? 'center' : undefined }}>{song.title}</T>
      <Icon name="pencil" size={16} color={c.inkSoft} />
    </Pressable>
  );
}

/**
 * Her categories as a drop-down: closed, the ones the song is in; open, every category the
 * library shows (in its order — the empty built-in ones are not offered), checked or not, and
 * "קטגוריה חדשה". A tap on a category adds or removes it at once.
 */
function CategoryPicker({ song }: { song: SongWithCategories }) {
  const c = useTheme();
  const lib = useLibrary();
  const sort = useStore(viewPrefs).categorySort;
  const [open, setOpen] = useState(false);
  const chosen = song.categories.map((x) => x.categoryId).filter((id) => id !== UNSORTED_ID);
  const offered = sortCategories(categoryTiles(lib), sort).filter((t) => t.id !== UNSORTED_ID);
  // A category she just chose is in the library by now; the list loads a moment later.
  const choices = [...offered.map((t) => t.id), ...chosen.filter((id) => !offered.some((t) => t.id === id))];
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    void setCategories(song.id, next.map((cid) => ({ id: cid, confidence: 1, confirmed: true })));
  };
  const summary = chosen.length ? chosen.map((id) => getCategory(id).name).join(', ') : 'בלי קטגוריה';
  return (
    <View style={[styles.dropdown, { borderColor: open ? c.primary : c.line, backgroundColor: c.surface }]}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`קטגוריות: ${summary}`}
        style={styles.dropdownHead}
      >
        <CategoryBadge id={chosen[0] ?? UNSORTED_ID} size={32} />
        <View style={{ flex: 1 }}>
          <T soft size={13}>קטגוריות</T>
          <T weight="medium" numberOfLines={1}>{summary}</T>
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} color={c.inkSoft} />
      </Pressable>
      {open ? (
        <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line }}>
          {choices.map((id) => {
            const on = chosen.includes(id);
            const cat = getCategory(id);
            return (
              <Pressable
                key={id}
                onPress={() => toggle(id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={cat.name}
                style={({ pressed }) => [styles.option, { backgroundColor: on ? cat.color + '1F' : pressed ? c.surfaceAlt : 'transparent' }]}
              >
                <CategoryBadge id={id} size={28} />
                <T size={16} weight={on ? 'medium' : 'regular'} style={{ flex: 1 }}>{cat.name}</T>
                {on ? <Icon name="checkmark" size={20} color={c.primary} /> : null}
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => router.push({ pathname: '/category/edit', params: { song: song.id } })}
            accessibilityRole="button"
            style={({ pressed }) => [styles.option, { backgroundColor: pressed ? c.surfaceAlt : 'transparent' }]}
          >
            <Icon name="add-circle-outline" size={26} color={c.primary} />
            <T size={16} weight="medium" style={{ color: c.primary, flex: 1 }}>קטגוריה חדשה</T>
          </Pressable>
          <Pressable onPress={() => setOpen(false)} accessibilityRole="button" style={[styles.close, { borderColor: c.line }]}>
            <Icon name="chevron-up" size={18} color={c.inkSoft} />
            <T weight="medium" style={{ color: c.inkSoft }}>סגירה</T>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** The words, with a small pencil at the end of the heading (her left) to correct them by hand. */
function Lyrics({ song }: { song: SongWithCategories }) {
  const c = useTheme();
  const [editing, setEditing] = useState(false);
  const typed = useRef(song.lyrics ?? '');
  const save = async () => {
    await updateSong(song.id, { lyrics: typed.current.trim() || null });
    setEditing(false);
  };
  return (
    <View style={{ gap: space.s }}>
      <View style={styles.heading}>
        <T weight="bold" size={18} style={{ flex: 1 }}>מילות השיר</T>
        <Pressable
          onPress={() => {
            if (editing) return void save();
            typed.current = song.lyrics ?? '';
            setEditing(true);
          }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={editing ? 'שמירת המילים' : 'עריכת המילים'}
          style={[styles.pill, { backgroundColor: editing ? c.primary : c.surfaceAlt }]}
        >
          <Icon name={editing ? 'checkmark' : 'create-outline'} size={16} color={editing ? c.primaryInk : c.ink} />
          {editing ? <T weight="medium" size={14} style={{ color: c.primaryInk }}>שמירה</T> : null}
        </Pressable>
      </View>
      {editing ? (
        <TextInput
          defaultValue={song.lyrics ?? ''}
          onChangeText={(t) => (typed.current = t)}
          multiline
          autoFocus
          accessibilityLabel="מילות השיר"
          style={[styles.lyricsInput, { color: c.ink, borderColor: c.line, backgroundColor: c.surface, fontFamily: font.regular }]}
        />
      ) : (
        <T soft={!song.lyrics} style={{ lineHeight: 28, fontSize: song.lyrics ? 18 : 16 }}>
          {song.lyrics ?? (song.status === 'pending' ? 'המילים יופיעו אחרי העיבוד.' : 'אין מילים. אפשר להוסיף ידנית.')}
        </T>
      )}
    </View>
  );
}

/** Collapsed by default: what the app knows about the song and its files — for when something fails. */
function TechDetails({ song }: { song: SongWithCategories }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const fileLine = (label: string, stored: string | null) => {
    if (!stored) return `${label}: —`;
    try {
      const f = resolveStored(stored);
      return `${label}: ${f.name} · ${f.exists ? `${Math.round((f.size ?? 0) / 1024)} KB` : 'חסר!'}`;
    } catch (e) {
      return `${label}: ${stored} (${String(e)})`;
    }
  };
  const rows = [
    song.summary ? `תקציר: ${song.summary}` : null,
    `אורך: ${song.durationSec ? durationWords(song.durationSec) : '—'}`,
    `שמע: ${song.audioState} · AI: ${song.status}`,
    song.error ? `שגיאה: ${song.error}` : null,
    fileLine('לניגון', song.playableUri),
    fileLine('מקור', song.originalUri),
    `קובץ ששותף: ${song.sourceName ?? '—'}`,
    `נוסף: ${new Date(song.createdAt).toLocaleString('he-IL')}`,
    `מזהה: ${song.id}`,
  ].filter((r): r is string => !!r);
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} hitSlop={8} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.heading}>
        <Icon name={open ? 'chevron-down' : 'chevron-back'} size={18} color={c.inkSoft} />
        <T weight="medium" style={{ color: c.inkSoft }}>פרטים טכניים</T>
      </Pressable>
      {open ? (
        <View style={{ marginTop: space.s, gap: 2 }}>
          {rows.map((r) => (
            <T key={r} soft size={13} selectable style={{ writingDirection: 'rtl' }}>{r}</T>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The AI step again: new lyrics, summary and keywords (and a new name and category, unless she
 * set them herself — her choices are kept). Asked first; without a service, offers to connect.
 */
async function transcribeAgain(song: SongWithCategories) {
  const connected = await connectedProviders();
  if (!connected.length) {
    Alert.alert('אין שירות AI מחובר', 'כדי לתמלל צריך לחבר שירות AI חינמי (פעם אחת, כשתי דקות).', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'לחיבור', onPress: () => router.push('/connect') },
    ]);
    return;
  }
  Alert.alert('לתמלל מחדש?', song.lyrics ? 'המילים הנוכחיות יוחלפו בתמלול החדש.' : 'השם והמילים ייכתבו מחדש מההקלטה.', [
    { text: 'לא', style: 'cancel' },
    {
      text: 'כן, לתמלל',
      onPress: () => {
        void retrySong(song.id);
        toast(
          song.kind === 'youtube' && !connected.includes('gemini') ? 'בלי Gemini, שירי יוטיוב מקבלים רק שם מהכותרת, בלי מילים' : 'מתמללת מחדש…',
        );
      },
    },
  ]);
}

const styles = StyleSheet.create({
  panel: { gap: space.l },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  titleInput: { borderBottomWidth: 2, paddingVertical: space.xs, minHeight: 44 },
  dropdown: { borderWidth: 1, borderRadius: radius.m, overflow: 'hidden' },
  dropdownHead: { flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.m, minHeight: 60 },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.m, minHeight: 48 },
  close: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth },
  heading: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, minWidth: 36, justifyContent: 'center', paddingHorizontal: space.s, borderRadius: 18 },
  lyricsInput: { minHeight: 200, borderWidth: 1, borderRadius: radius.m, padding: space.m, fontSize: 16, textAlignVertical: 'top' },
});
