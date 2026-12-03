import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { SongWithCategories } from '../../core/types';
import { getSong, onLibraryChange } from '../../db/repo';
import { CategoryBadge, statusLabel, T } from '../../ui/components';
import { EditableTitle, SongPanel } from '../../ui/SongPanel';
import { space, useTheme } from '../../ui/theme';
import { useAiConnected } from '../../ui/useAiConnected';

/**
 * A song that isn't the one playing (from its ⋮ menu, or the list of songs being added): its
 * name and state, then the same panel as under the player (ui/SongPanel).
 */
export default function SongScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useTheme();
  const ai = useAiConnected();
  const [song, setSong] = useState<SongWithCategories | null>(null);

  useEffect(() => {
    const load = () => void getSong(id).then(setSong);
    load();
    return onLibraryChange(load);
  }, [id]);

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
      <SongPanel song={song} onDeleted={() => router.back()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.l, paddingBottom: 60, gap: space.xl },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.s },
});
