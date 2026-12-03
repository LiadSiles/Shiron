import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { CategoryBadge, statusLabel, T } from '../../ui/components';
import { ActionBar } from '../../ui/list';
import { CategoryPicker, EditableTitle, listAndShare, Lyrics, pinAction, SongTools, useSong } from '../../ui/songParts';
import { space, useTheme } from '../../ui/theme';
import { useAiConnected } from '../../ui/useAiConnected';

/**
 * Editing a song — one screen, from the player's "עריכה" or a song's ⋮: its name, add to a list,
 * share, pin, its categories, its words, and last transcribe again and delete (each asked first).
 */
export default function SongEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const ai = useAiConnected();
  const song = useSong(id);
  if (!song) return null;
  const status = statusLabel(song, ai);
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.hero}>
        <CategoryBadge id={song.categories[0]?.categoryId ?? 'unsorted'} size={64} />
        <View style={{ flex: 1, gap: space.xs }}>
          <EditableTitle song={song} size={22} />
          {status ? <T soft size={14}>{status}</T> : null}
          {song.error ? <T size={14} style={{ color: c.warn }}>{song.error}</T> : null}
        </View>
      </View>
      <ActionBar actions={[...listAndShare(song), pinAction(song)]} />
      <CategoryPicker song={song} />
      <Lyrics song={song} editable />
      <SongTools song={song} onDeleted={() => router.back()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.l, paddingBottom: 60, gap: space.xl },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.s },
});
