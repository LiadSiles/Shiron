import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { statusLabel, T } from '../../../ui/components';
import { CutEditor } from '../../../ui/CutEditor';
import { CategoryPicker, EditableTitle, Lyrics, SongHeader, SongTools, useSong } from '../../../ui/songParts';
import { space, useTheme } from '../../../ui/theme';
import { useAiConnected } from '../../../ui/useAiConnected';

/**
 * Editing a song — one screen, from the player's "עריכה" or a song's ⋮: its name, its categories,
 * its words, its start and end (cut by hand), and last transcribe again and delete (each asked
 * first). Adding to a list, sharing and pinning are on the player and the ⋮ menu.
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
      <SongHeader song={song}>
        <EditableTitle song={song} />
        {status ? <T soft size={14}>{status}</T> : null}
        {song.error ? <T size={14} style={{ color: c.warn }}>{song.error}</T> : null}
      </SongHeader>
      <CategoryPicker song={song} />
      <Lyrics song={song} editable />
      {song.kind === 'audio' && song.audioState === 'done' ? <CutEditor song={song} /> : null}
      <SongTools song={song} onDeleted={() => router.back()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.l, paddingBottom: 60, gap: space.xl },
});
