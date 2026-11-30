import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { cleanName, newPlaylistName, playlistColor, songCount, toggleSongs } from '../../core/playlists';
import { createPlaylist, setPlaylistSongs } from '../../db/repo';
import { useLibrary } from '../../db/useLibrary';
import { diag } from '../../diag/log';
import { ChoiceRow, ConfirmBar } from '../../ui/choice';
import { Button, T } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { toast } from '../../ui/toast';
import { font, radius, space, TOUCH, useTheme } from '../../ui/theme';

/**
 * Which of her lists a song is in — or several songs chosen together (`songs`, ids joined by
 * ","). Each tap adds them to the end of a list, or takes them out when they are all in it
 * already, saved at once (swiping the window away loses nothing); "אישור" closes the window and
 * says what changed. Or start a new list with them.
 */
export default function AddToPlaylist() {
  const { songs: param } = useLocalSearchParams<{ songs: string }>();
  const c = useTheme();
  const lib = useLibrary();
  const songIds = (param ?? '').split(',').filter((id) => lib.byId.has(id));
  const one = songIds.length === 1 ? lib.byId.get(songIds[0]) : null;
  const [name, setName] = useState('');
  const [changed, setChanged] = useState(false);
  const inLists = lib.playlists.filter((p) => songIds.length > 0 && songIds.every((x) => p.songIds.includes(x)));

  const toggle = (listId: string, ids: string[]) =>
    setPlaylistSongs(listId, toggleSongs(ids, songIds))
      .then(() => setChanged(true))
      .catch((e) => {
        diag('playlist toggle failed', e);
        toast('לא הצלחנו לעדכן את הרשימה', 'error');
      });

  const done = () => {
    if (changed) toast(inLists.length ? `נשמר · ${inListsText(inLists.length)}` : 'נשמר · לא ברשימות', 'success');
    router.back();
  };

  const create = async () => {
    const finalName = cleanName(name) || newPlaylistName(lib.playlists.map((p) => p.name));
    try {
      await createPlaylist(finalName, songIds);
      toast(one ? `השיר נוסף לרשימה החדשה "${finalName}"` : `${songIds.length} שירים נוספו לרשימה החדשה "${finalName}"`, 'success');
      router.back();
    } catch (e) {
      diag('playlist create failed', e);
      toast('לא הצלחנו ליצור את הרשימה', 'error');
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }} edges={['bottom']}>
      <ScrollView contentContainerStyle={{ padding: space.l, gap: space.s }} keyboardShouldPersistTaps="handled">
        <T soft numberOfLines={1}>{one ? one.title : `${songIds.length} שירים נבחרו`}</T>

        {lib.playlists.map((p) => {
          const on = inLists.includes(p);
          return (
            <ChoiceRow
              key={p.id}
              checked={on}
              onPress={() => toggle(p.id, p.songIds)}
              lead={
                <View style={[styles.swatch, { backgroundColor: playlistColor(p.id) }]}>
                  <Icon name="list" size={20} color="#fff" />
                </View>
              }
              title={p.name}
              subtitle={songCount(p.songIds.length)}
              mark={<Icon name={on ? 'checkmark-circle' : 'ellipse-outline'} size={30} color={on ? c.primary : c.inkSoft} />}
            />
          );
        })}

        <T weight="bold" size={18} style={{ marginTop: lib.playlists.length ? space.xl : 0 }}>{one ? 'רשימה חדשה עם השיר הזה' : 'רשימה חדשה עם השירים האלה'}</T>
        {/* Uncontrolled, like the new list's name in pick.tsx: fast typing stays in order. */}
        <TextInput
          defaultValue=""
          onChangeText={setName}
          placeholder="שם לרשימה, למשל: מעגל בוקר"
          placeholderTextColor={c.inkSoft}
          maxLength={40}
          returnKeyType="done"
          onSubmitEditing={create}
          accessibilityLabel="שם לרשימה החדשה"
          style={[styles.input, { color: c.ink, borderColor: c.line, backgroundColor: c.surface, fontFamily: font.medium }]}
        />
        <Button label="יצירת רשימה" icon="add" kind="quiet" onPress={create} />
      </ScrollView>

      <ConfirmBar note={inLists.length ? inListsText(inLists.length) : 'הקישי על רשימה כדי להוסיף'} label="אישור" onPress={done} />
    </SafeAreaView>
  );
}

const inListsText = (n: number) => (n === 1 ? 'ברשימה אחת' : `ב־${n} רשימות`);

const styles = StyleSheet.create({
  swatch: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: TOUCH, borderWidth: 1, borderRadius: radius.m, paddingHorizontal: space.m, fontSize: 17 },
});
