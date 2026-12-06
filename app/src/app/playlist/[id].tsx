import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getCategory, primaryCategoryId } from '../../core/categories';
import { textOn } from '../../core/color';
import { canStart } from '../../core/ingestRules';
import { cleanName, moveSong, playlistColor, playlistSongs, songCount } from '../../core/playlists';
import { SONG_SORTS, sortSongs, steadyOrder } from '../../core/sorting';
import type { SongWithCategories } from '../../core/types';
import { renamePlaylist, setPlaylistSongs } from '../../db/repo';
import { useLibrary } from '../../db/useLibrary';
import { Button, CategoryBadge, EmptyState, playAll, SongRow, SongTile, SongTitle, T, usePlaySource } from '../../ui/components';
import { playlistArt } from '../../player/artwork';
import { ConfirmBar } from '../../ui/choice';
import { Icon } from '../../ui/Icon';
import { DragRow, useDragReorder } from '../../ui/useDragReorder';
import { ScreenFoot } from '../../ui/MiniPlayer';
import { confirmDeletePlaylist, removeFromPlaylist, songsBulkActions } from '../../ui/menus';
import { SelectButton, selectionHeader, SelectionBar, useSelection } from '../../ui/selection';
import { shareSongs } from '../../ui/share';
import { ShareButton } from '../../ui/ShareButton';
import { font, radius, space, TOUCH, useTheme } from '../../ui/theme';
import { useStore } from '../../ui/useStore';
import { setViewPref, viewPrefs } from '../../ui/viewPrefs';
import { ViewControls } from '../../ui/ViewControls';
import { AppBackground } from '../../ui/AppBackground';

const COLUMNS = 2;

/**
 * One of her lists. Normally: tap a song to play from there, "נגני הכול" to play it all in her
 * order. A long press on a song (or "סידור") switches to arranging (until "סיום הסידור" at the foot): every song gets a handle ≡
 * to drag it to its place (useDragReorder — React Native's own gestures, no extra library), and
 * ✕ takes it out (the song stays in the library). VoiceOver / TalkBack move it a step with the
 * handle's "up" / "down" actions. She can also see it sorted another way (by name, plays…) and
 * in tiles; "שמירה כסדר הרשימה" makes that order hers.
 */
export default function PlaylistScreen() {
  const { id, rename } = useLocalSearchParams<{ id: string; rename?: string }>();
  const c = useTheme();
  const lib = useLibrary();
  const list = lib.playlists.find((p) => p.id === id);
  const [arranging, setArranging] = useState(false);
  // The song a long press started arranging from, while the finger is still on it: its row stays
  // a song row (taking it away under the touch stuck the screen's touches) until the finger lifts
  // or its first move drags it.
  const [pressed, setPressed] = useState<string | null>(null);
  const [name, setName] = useState(list?.name ?? '');
  // "שינוי שם" from the list's long-press menu opens it with the name being edited.
  const [editingName, setEditingName] = useState(rename === '1');
  const sel = useSelection();
  const prefs = useStore(viewPrefs);
  const { width } = useWindowDimensions();
  // Her order (songs deleted from the library drop out): what arranging shows and moves.
  const ordered = list ? playlistSongs(list.songIds, lib.byId) : [];
  const orderedIds = ordered.map((s) => s.id);
  const move = (from: number, to: number) => list && void setPlaylistSongs(list.id, moveSong(orderedIds, from, to));
  const drag = useDragReorder<SongWithCategories>(ordered.length, orderedIds.join(','), move);
  // Music started here plays from this list: its badge on the lock screen.
  usePlaySource(playlistArt(id));

  // Rows stay where they are while she is here (core/sorting steadyOrder); her own order is live.
  const shown = useRef<{ sort: string; ids: string[] } | null>(null);

  const listName = list?.name;
  useEffect(() => {
    if (listName !== undefined && !editingName) setName(listName);
  }, [listName, editingName]);

  if (!list) {
    return (
      <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
        <Stack.Screen options={{ title: '' }} />
        {lib.loading ? null : <EmptyState icon="list" title="הרשימה לא נמצאה" body="אולי היא נמחקה." />}
      </SafeAreaView>
    );
  }

  const sort = arranging ? 'manual' : prefs.playlistSort;
  const sorted = sortSongs(ordered, sort, lib.plays);
  const songs = sort === 'manual' ? sorted : steadyOrder(sorted, shown.current?.sort === sort ? shown.current.ids : null);
  shown.current = { sort, ids: songs.map((s) => s.id) };
  const playable = songs.filter(canStart);
  const tiles = !arranging && prefs.songLayout === 'tiles';
  const size = Math.floor((width - space.l * 2 - space.m * (COLUMNS - 1)) / COLUMNS);
  const color = playlistColor(list.id);
  const ink = textOn(color);

  const saveName = () => {
    setEditingName(false);
    const clean = cleanName(name);
    if (clean && clean !== list.name) void renamePlaylist(list.id, clean);
    else setName(list.name);
  };

  const remove = (songId: string) => setPlaylistSongs(list.id, orderedIds.filter((x) => x !== songId));
  const keepOrder = async () => {
    await setPlaylistSongs(list.id, songs.map((s) => s.id));
    setViewPref({ playlistSort: 'manual' });
  };

  const confirmDelete = () => confirmDeletePlaylist(list, () => router.back());
  const picked = songs.filter((s) => sel.ids.has(s.id));
  // In a list, a long press arranges it (the song's actions stay on its ⋮): at once in rows,
  // the finger going on to drag the song (0.21.11); in tiles, when it lifts (they become rows).
  const arrange = (song: SongWithCategories) =>
    songs.length < 2
      ? undefined
      : {
          hint: 'לחיצה ארוכה מסדרת את הרשימה',
          run: () => {
            setArranging(true);
            if (tiles) return;
            setPressed(song.id);
            drag.hold(orderedIds.indexOf(song.id));
          },
          end: tiles
            ? undefined
            : () => {
                setPressed(null);
                drag.hold(null);
              },
        };
  const mode = (song: SongWithCategories) =>
    sel.active
      ? { select: { selected: sel.ids.has(song.id), onToggle: () => sel.toggle(song.id) } }
      : { menu: { playlist: list, onSelect: () => sel.start(song.id) }, longPress: arrange(song) };

  const addSongs = () => router.push({ pathname: '/playlist/pick', params: { id: list.id } });

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['bottom']}>
      <AppBackground />
      <Stack.Screen
        options={sel.active ? selectionHeader(sel, songs.map((s) => s.id)) : {
          title: '',
          headerBackVisible: true,
          gestureEnabled: true,
          headerLeft: undefined,
          headerRight: () => (
            <View style={styles.headerRow}>
              {songs.length > 1 && !arranging ? <SelectButton onPress={() => sel.start()} /> : null}
              {songs.length && !arranging ? <ShareButton label="שיתוף הרשימה" onPress={() => shareSongs(list.name, songs)} /> : null}
              {songs.length > 1 && !arranging ? (
                <Pressable onPress={() => setArranging(true)} hitSlop={12} accessibilityRole="button" accessibilityLabel="סידור הרשימה" style={styles.headerBtn}>
                  <Icon name="swap-vertical" size={20} color={c.primary} />
                  <T weight="medium" style={{ color: c.primary }}>סידור</T>
                </Pressable>
              ) : null}
            </View>
          ),
        }}
      />
      <View ref={drag.frameRef} style={{ flex: 1 }}>
      <FlatList
        {...drag.listProps}
        scrollEnabled={!arranging}
        key={tiles ? 'tiles' : 'rows'}
        data={songs}
        numColumns={tiles ? COLUMNS : 1}
        columnWrapperStyle={tiles ? { gap: space.m } : undefined}
        keyExtractor={(s) => s.id}
        contentContainerStyle={{ padding: space.l, paddingBottom: 24, gap: tiles ? space.m : undefined }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ marginBottom: space.l }}>
            <View style={[styles.hero, { backgroundColor: color }]}>
              <Icon name="list" size={28} color={ink} />
              {editingName ? (
                <TextInput
                  value={name}
                  onChangeText={setName}
                  onBlur={saveName} // also on "done": the field blurs on submit
                  autoFocus
                  returnKeyType="done"
                  maxLength={40}
                  accessibilityLabel="שם הרשימה"
                  style={[styles.nameInput, { color: ink, borderColor: ink, fontFamily: font.bold }]}
                />
              ) : (
                <Pressable
                  onPress={() => setEditingName(true)}
                  accessibilityRole="button"
                  accessibilityLabel={list.name}
                  accessibilityHint="שינוי שם הרשימה"
                  style={styles.nameRow}
                >
                  <T weight="bold" size={26} numberOfLines={2} style={{ color: ink, flexShrink: 1 }}>{list.name}</T>
                  <Icon name="pencil" size={18} color={ink} />
                </Pressable>
              )}
              <T style={{ color: ink, opacity: 0.85 }}>{songCount(songs.length)}</T>
            </View>
            <View style={[styles.actions, sel.active ? { display: 'none' } : null]}>
              {playable.length ? (
                <Button label="נגני הכול" icon="play" onPress={() => playAll(playable)} style={{ flex: 1 }} />
              ) : null}
              <Button label="הוספת שירים" icon="add" kind="quiet" onPress={addSongs} style={{ flex: 1 }} />
            </View>
            {arranging ? <T soft size={14} style={{ marginTop: space.m }}>גררי שיר בעזרת ≡ למקום שלו. ✕ מוציא אותו מהרשימה (הוא נשאר בספרייה).</T> : null}
            {!arranging && songs.length > 1 ? (
              <View style={{ marginTop: space.l }}>
                <ViewControls
                  sorts={SONG_SORTS.filter((s) => s.id !== 'smart')}
                  sort={prefs.playlistSort}
                  onSort={(playlistSort) => setViewPref({ playlistSort })}
                  layout={prefs.songLayout}
                  onLayout={(songLayout) => setViewPref({ songLayout })}
                />
                {prefs.playlistSort !== 'manual' && prefs.playlistSort !== 'smart' ? (
                  <Pressable onPress={keepOrder} accessibilityRole="button" style={styles.keep} hitSlop={8}>
                    <Icon name="checkmark-done" size={18} color={c.primary} />
                    <T weight="medium" size={14} style={{ color: c.primary }}>שמירה כסדר הרשימה</T>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item, index }) => {
          if (tiles) return <SongTile song={item} queue={songs} size={size} {...mode(item)} />;
          const d = drag.row(index);
          // One wrapper in and out of arranging: it moves the row, and takes a long press's drag.
          return (
            <Animated.View {...d.hold} style={d.style}>
              {arranging && item.id !== pressed ? (
                <ArrangeRow song={item} drag={d} onStep={(by) => move(index, index + by)} onRemove={() => remove(item.id)} />
              ) : (
                <SongRow song={item} queue={songs} {...mode(item)} />
              )}
            </Animated.View>
          );
        }}
        ListEmptyComponent={
          <EmptyState icon="list" title="הרשימה עוד ריקה" body="בחרי שירים מהספרייה, והם יתנגנו כאן לפי הסדר שלך.">
            <Button label="הוספת שירים" icon="add" onPress={addSongs} />
          </EmptyState>
        }
        ListFooterComponent={
          <Pressable onPress={confirmDelete} accessibilityRole="button" accessibilityLabel="מחיקת הרשימה" style={styles.delete}>
            <Icon name="trash-outline" size={18} color={c.bad} />
            <T weight="medium" style={{ color: c.bad }}>מחיקת הרשימה</T>
          </Pressable>
        }
      />
      </View>
      <ScreenFoot
        instead={
          arranging ? (
            <ConfirmBar note={songCount(songs.length)} label="סיום הסידור" onPress={() => setArranging(false)} />
          ) : sel.active ? (
            <SelectionBar
              count={picked.length}
              actions={songsBulkActions(picked, list.name, {
                icon: 'remove-circle-outline',
                label: 'הוצאה',
                danger: true,
                onPress: () => void removeFromPlaylist(list, picked.map((s) => s.id)).then(sel.end),
              })}
            />
          ) : null
        }
      />
    </SafeAreaView>
  );
}

/**
 * A song while arranging: the handle ≡ at the start (her right) to drag it, ✕ to take it out.
 * The handle also offers "up" / "down" to VoiceOver and TalkBack, which cannot drag.
 */
function ArrangeRow({ song, drag, onStep, onRemove }: {
  song: SongWithCategories;
  drag: DragRow;
  onStep: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const c = useTheme();
  const catId = primaryCategoryId(song);
  return (
    <View
      style={[
        styles.row,
        { backgroundColor: drag.dragging ? c.primarySoft : c.surface, borderColor: drag.dragging ? c.primary : c.line },
        drag.dragging ? styles.lifted : null,
      ]}
    >
      <View
        {...drag.handle}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`גרירת ${song.title}`}
        accessibilityActions={[{ name: 'increment', label: 'להזיז למעלה' }, { name: 'decrement', label: 'להזיז למטה' }]}
        onAccessibilityAction={(e) => onStep(e.nativeEvent.actionName === 'increment' ? -1 : 1)}
        hitSlop={8}
        style={styles.handle}
      >
        <Icon name="reorder-three" size={28} color={drag.dragging ? c.primary : c.inkSoft} />
      </View>
      <CategoryBadge id={catId} size={36} />
      <View style={{ flex: 1 }}>
        <SongTitle song={song} weight="medium" numberOfLines={1} />
        <T soft size={13} numberOfLines={1}>{getCategory(catId).name}</T>
      </View>
      <Pressable
        onPress={onRemove}
        accessibilityRole="button"
        accessibilityLabel={`להוציא את ${song.title} מהרשימה`}
        style={({ pressed }) => [styles.round, { backgroundColor: c.bad + '1F', opacity: pressed ? 0.7 : 1 }]}
      >
        <Icon name="close" size={22} color={c.bad} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  keep: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 40, alignSelf: 'flex-start' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  headerBtn: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: TOUCH, paddingHorizontal: space.s },
  hero: { borderRadius: radius.l, padding: space.l, gap: space.xs },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: TOUCH },
  nameInput: { fontSize: 24, borderBottomWidth: 2, paddingVertical: space.xs, minHeight: TOUCH },
  actions: { flexDirection: 'row', gap: space.m, marginTop: space.l },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    padding: space.s,
    paddingStart: space.m,
    minHeight: 64,
    borderRadius: radius.m,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: space.s,
  },
  round: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  handle: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginStart: -space.s },
  lifted: { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
  delete: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, minHeight: TOUCH, marginTop: space.xxl },
});
