import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { T } from '../../../ui/components';
import { SongFacts, SongHeader, useSong } from '../../../ui/songParts';
import { space } from '../../../ui/theme';

/** A song's details — from the player's "פרטים" or its ⋮: summary, length, files, state. */
export default function SongDetailsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const song = useSong(id);
  if (!song) return null;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <SongHeader song={song}>
        <T weight="bold" size={22}>{song.title}</T>
      </SongHeader>
      <SongFacts song={song} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.l, paddingBottom: 60, gap: space.l },
});
